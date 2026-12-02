import crypto from 'node:crypto';
import { getDb, withImmediateTransaction } from '../db/database';
import { calculateModelCost, type PricingRule } from './costCalculator';
import type { CostBreakdown, NormalizedUsage } from '../../shared/types';

export interface BudgetCheckResult {
  allowed: boolean;
  reservationId?: string;
  budgetId?: string;
  reason?: string;
  remainingMonthlyUsd?: number | null;
}

export function findPricingRule(
  tenantId: string,
  provider: string,
  model: string,
  deployment?: string
): PricingRule | null {
  const db = getDb();
  const now = new Date().toISOString();
  const rows = db
    .prepare(
      `SELECT * FROM pricing_catalog
       WHERE (tenant_id = ? OR tenant_id IS NULL)
         AND (provider = ? OR provider = '*')
         AND (model = ? OR model = '*')
         AND effective_date <= ?
         AND (expiration_date IS NULL OR expiration_date > ?)
       ORDER BY
         CASE WHEN tenant_id = ? THEN 0 ELSE 1 END,
         CASE WHEN deployment = ? THEN 0 WHEN deployment = '*' THEN 1 ELSE 2 END,
         CASE WHEN model = ? THEN 0 ELSE 1 END,
         effective_date DESC
       LIMIT 1`
    )
    .all(tenantId, provider, model, now, now, tenantId, deployment ?? '*', model) as Array<
    Record<string, unknown>
  >;

  if (rows.length === 0) return null;
  const r = rows[0];
  return {
    inputPricePerM: Number(r.input_price_per_m),
    cachedInputPricePerM: Number(r.cached_input_price_per_m),
    outputPricePerM: Number(r.output_price_per_m),
    embeddingPricePerM: Number(r.embedding_price_per_m),
    currency: String(r.currency || 'USD'),
    pricingVersion: String(r.pricing_version || 'v1'),
  };
}

export function reserveExecutionBudget(params: {
  tenantId: string;
  workspaceId: string;
  agentId: string;
  executionId: string;
  estimatedMaxUsd: number;
}): BudgetCheckResult {
  const now = new Date().toISOString();
  const monthStart = now.slice(0, 7) + '-01T00:00:00.000Z';
  const dayStart = now.slice(0, 10) + 'T00:00:00.000Z';

  return withImmediateTransaction((db) => {
    const budgetRow = db
      .prepare(
        `SELECT * FROM budgets
         WHERE tenant_id = ? AND (
           (scope_type = 'agent' AND scope_id = ?) OR
           (scope_type = 'workspace' AND scope_id = ?) OR
           (scope_type = 'tenant' AND scope_id = ?)
         )
         ORDER BY CASE scope_type WHEN 'agent' THEN 0 WHEN 'workspace' THEN 1 ELSE 2 END
         LIMIT 1`
      )
      .get(params.tenantId, params.agentId, params.workspaceId, params.tenantId) as
      | Record<string, unknown>
      | undefined;

    if (!budgetRow) {
      return { allowed: true, remainingMonthlyUsd: null };
    }

    const budgetId = String(budgetRow.id);
    const hardLimit = Number(budgetRow.hard_limit_enabled) === 1;
    const monthlyLimit = budgetRow.monthly_limit_usd != null ? Number(budgetRow.monthly_limit_usd) : null;
    const dailyLimit = budgetRow.daily_limit_usd != null ? Number(budgetRow.daily_limit_usd) : null;
    const monthlyTokenLimit =
      budgetRow.monthly_token_limit != null ? Number(budgetRow.monthly_token_limit) : null;
    const maxExecCost = Number(budgetRow.max_execution_cost_usd ?? 1.0);
    const maxConcurrent = Number(budgetRow.max_concurrent_requests ?? 10);

    // Check concurrent active reservations
    const activeRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(reserved_usd), 0) AS reserved_sum
         FROM budget_reservations
         WHERE tenant_id = ? AND status = 'reserved'`
      )
      .get(params.tenantId) as { cnt: number; reserved_sum: number };

    if (hardLimit && Number(activeRow.cnt) >= maxConcurrent) {
      return {
        allowed: false,
        budgetId,
        reason: `Maximum concurrent requests (${maxConcurrent}) reached for this tenant.`,
      };
    }

    const spendRow = db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN created_at >= ? THEN COALESCE(estimated_cost_usd, 0) ELSE 0 END), 0) AS monthly_usd,
           COALESCE(SUM(CASE WHEN created_at >= ? THEN COALESCE(estimated_cost_usd, 0) ELSE 0 END), 0) AS daily_usd,
           COALESCE(SUM(CASE WHEN created_at >= ? THEN input_tokens + output_tokens + embedding_tokens ELSE 0 END), 0) AS monthly_tokens
         FROM usage_ledger
         WHERE tenant_id = ?`
      )
      .get(monthStart, dayStart, monthStart, params.tenantId) as {
      monthly_usd: number;
      daily_usd: number;
      monthly_tokens: number;
    };

    const reservedUsd = Number(activeRow.reserved_sum || 0);
    const reserveAmount = Math.min(Math.max(0.001, params.estimatedMaxUsd), maxExecCost);

    if (hardLimit && monthlyLimit !== null && spendRow.monthly_usd + reservedUsd + reserveAmount > monthlyLimit) {
      createBudgetNotification(
        db,
        params.tenantId,
        'budget.exhausted',
        'critical',
        'Monthly Budget Limit Reached',
        `Tenant monthly budget of $${monthlyLimit.toFixed(2)} has been reached. New billable AI requests are paused.`
      );
      return {
        allowed: false,
        budgetId,
        remainingMonthlyUsd: Math.max(0, monthlyLimit - spendRow.monthly_usd - reservedUsd),
        reason: `Monthly budget cap ($${monthlyLimit.toFixed(2)}) reached.`,
      };
    }

    if (hardLimit && dailyLimit !== null && spendRow.daily_usd + reservedUsd + reserveAmount > dailyLimit) {
      return {
        allowed: false,
        budgetId,
        reason: `Daily budget cap ($${dailyLimit.toFixed(2)}) reached.`,
      };
    }

    if (hardLimit && monthlyTokenLimit !== null && spendRow.monthly_tokens >= monthlyTokenLimit) {
      return {
        allowed: false,
        budgetId,
        reason: `Monthly token quota (${monthlyTokenLimit.toLocaleString()}) reached.`,
      };
    }

    const reservationId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO budget_reservations (id, tenant_id, budget_id, execution_id, reserved_usd, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'reserved', ?)`
    ).run(reservationId, params.tenantId, budgetId, params.executionId, reserveAmount, now);

    return {
      allowed: true,
      reservationId,
      budgetId,
      remainingMonthlyUsd:
        monthlyLimit !== null ? Math.max(0, monthlyLimit - spendRow.monthly_usd - reservedUsd - reserveAmount) : null,
    };
  });
}

export function reconcileUsageAndBudget(params: {
  idempotencyKey: string;
  tenantId: string;
  workspaceId: string;
  agentId?: string;
  userId?: string;
  apiKeyId?: string;
  conversationId?: string;
  executionId?: string;
  providerRequestId?: string;
  providerType: string;
  model: string;
  deployment: string;
  usage: NormalizedUsage;
  status: 'completed' | 'failed' | 'cancelled' | 'pending_reconciliation';
}): CostBreakdown {
  const pricing = findPricingRule(params.tenantId, params.providerType, params.model, params.deployment);
  const cost = calculateModelCost(params.usage, pricing);
  const now = new Date().toISOString();

  withImmediateTransaction((db) => {
    const existing = db
      .prepare('SELECT id FROM usage_ledger WHERE idempotency_key = ?')
      .get(params.idempotencyKey);

    if (!existing) {
      db.prepare(
        `INSERT INTO usage_ledger (
          id, idempotency_key, tenant_id, workspace_id, agent_id, user_id, api_key_id,
          conversation_id, execution_id, provider_request_id, provider_type, model, deployment,
          input_tokens, output_tokens, cached_tokens, reasoning_tokens, embedding_tokens,
          model_calls, tool_calls, estimated_cost_usd, billing_currency, pricing_version,
          status, estimation_method, reconciliation_status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        params.idempotencyKey,
        params.tenantId,
        params.workspaceId,
        params.agentId ?? null,
        params.userId ?? null,
        params.apiKeyId ?? null,
        params.conversationId ?? null,
        params.executionId ?? null,
        params.providerRequestId ?? null,
        params.providerType,
        params.model,
        params.deployment,
        params.usage.inputTokens,
        params.usage.outputTokens,
        params.usage.cachedInputTokens,
        params.usage.reasoningTokens,
        params.usage.embeddingTokens,
        params.usage.modelCalls,
        params.usage.toolCalls,
        cost.totalEstimatedCost,
        cost.currency,
        cost.pricingVersion,
        params.status,
        params.usage.estimationMethod,
        cost.costStatus === 'calculated' ? 'reconciled' : 'pending_reconciliation',
        now
      );
    }

    if (params.executionId) {
      db.prepare(
        `UPDATE budget_reservations
         SET actual_usd = ?, status = 'reconciled', reconciled_at = ?
         WHERE execution_id = ? AND status = 'reserved'`
      ).run(cost.totalEstimatedCost ?? 0, now, params.executionId);
    }

    // Check soft alert thresholds
    const budget = db
      .prepare(`SELECT * FROM budgets WHERE tenant_id = ? AND scope_type = 'tenant' LIMIT 1`)
      .get(params.tenantId) as Record<string, unknown> | undefined;

    if (budget && budget.monthly_limit_usd != null) {
      const monthlyLimit = Number(budget.monthly_limit_usd);
      if (monthlyLimit > 0) {
        const monthStart = now.slice(0, 7) + '-01T00:00:00.000Z';
        const row = db
          .prepare(
            `SELECT COALESCE(SUM(COALESCE(estimated_cost_usd, 0)), 0) AS total
             FROM usage_ledger WHERE tenant_id = ? AND created_at >= ?`
          )
          .get(params.tenantId, monthStart) as { total: number };
        const pct = (Number(row.total) / monthlyLimit) * 100;
        const thresholds = JSON.parse(String(budget.alert_thresholds_json || '[50,75,90,100]')) as number[];
        for (const t of thresholds.sort((a, b) => b - a)) {
          if (pct >= t) {
            createBudgetNotification(
              db,
              params.tenantId,
              `usage.threshold.${t}`,
              t >= 90 ? 'warning' : 'info',
              `Budget Threshold ${t}% Reached`,
              `Monthly spend has reached ${pct.toFixed(1)}% ($${Number(row.total).toFixed(4)} of $${monthlyLimit.toFixed(2)}).`
            );
            break;
          }
        }
      }
    }
  });

  return cost;
}

export function releaseReservation(executionId: string): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE budget_reservations SET status = 'released', actual_usd = 0, reconciled_at = ? WHERE execution_id = ? AND status = 'reserved'`
  ).run(now, executionId);
}

function createBudgetNotification(
  db: ReturnType<typeof getDb>,
  tenantId: string,
  type: string,
  severity: string,
  title: string,
  message: string
): void {
  const dayPrefix = new Date().toISOString().slice(0, 10);
  const exists = db
    .prepare(`SELECT id FROM notifications WHERE tenant_id = ? AND type = ? AND created_at >= ? LIMIT 1`)
    .get(tenantId, type, `${dayPrefix}T00:00:00.000Z`);
  if (!exists) {
    db.prepare(
      `INSERT INTO notifications (id, tenant_id, type, severity, title, message, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), tenantId, type, severity, title, message, new Date().toISOString());
  }
}
