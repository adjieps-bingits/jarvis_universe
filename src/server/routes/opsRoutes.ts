import crypto from 'node:crypto';
import { Router } from 'express';
import { getDb } from '../db/database';
import { calculateModelCost, normalizeProviderUsage } from '../finops/costCalculator';
import { encryptSecret, generateApiKey, hashSha256, maskSecret } from '../security/crypto';
import { recordAuditLog, requireAuth, requireScope, sendApiError } from '../security/authMiddleware';
import { generateImprovementSuggestions, runEvaluationSuite } from '../eval/evaluationService';

export const opsRoutes = Router();

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

// FinOps: Pricing Catalog
opsRoutes.get('/finops/pricing', requireAuth, (req, res) => {
  const rows = getDb()
    .prepare(`SELECT * FROM pricing_catalog WHERE tenant_id = ? OR tenant_id IS NULL ORDER BY provider ASC, model ASC`)
    .all(req.auth!.tenantId);
  res.json({ pricing: rows });
});

opsRoutes.post('/finops/pricing', requireAuth, requireScope('admin:manage'), (req, res) => {
  const b = req.body || {};
  if (!b.provider || !b.model) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Provider and model are required.');
    return;
  }
  const id = `price-${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO pricing_catalog (
        id, tenant_id, provider, model, deployment, region, deployment_type,
        input_price_per_m, cached_input_price_per_m, output_price_per_m, embedding_price_per_m,
        currency, pricing_version, effective_date, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      req.auth!.tenantId,
      String(b.provider),
      String(b.model),
      String(b.deployment || '*'),
      String(b.region || 'global'),
      String(b.deploymentType || 'standard'),
      Number(b.inputPricePerM ?? 0),
      Number(b.cachedInputPricePerM ?? 0),
      Number(b.outputPricePerM ?? 0),
      Number(b.embeddingPricePerM ?? 0),
      String(b.currency || 'USD'),
      String(b.pricingVersion || now.slice(0, 10)),
      String(b.effectiveDate || now),
      now
    );
  res.status(201).json({ id });
});

opsRoutes.post('/finops/calculate-preview', requireAuth, (req, res) => {
  const b = req.body || {};
  const usage = normalizeProviderUsage({
    inputTokens: Number(b.inputTokens ?? 0),
    cachedInputTokens: Number(b.cachedInputTokens ?? 0),
    outputTokens: Number(b.outputTokens ?? 0),
    embeddingTokens: Number(b.embeddingTokens ?? 0),
  });
  const breakdown = calculateModelCost(usage, {
    inputPricePerM: Number(b.inputPricePerM ?? 0),
    cachedInputPricePerM: Number(b.cachedInputPricePerM ?? 0),
    outputPricePerM: Number(b.outputPricePerM ?? 0),
    embeddingPricePerM: Number(b.embeddingPricePerM ?? 0),
    currency: String(b.currency || 'USD'),
    pricingVersion: 'preview',
  });
  res.json({ usage, breakdown });
});

// FinOps: Budgets & Notifications
opsRoutes.get('/finops/budgets', requireAuth, (req, res) => {
  const db = getDb();
  const budgets = db.prepare(`SELECT * FROM budgets WHERE tenant_id = ?`).all(req.auth!.tenantId);
  const notifications = db
    .prepare(`SELECT * FROM notifications WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 30`)
    .all(req.auth!.tenantId);
  const sub = db
    .prepare(
      `SELECT s.*, p.name AS plan_name, p.monthly_price_usd
       FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
       WHERE s.tenant_id = ? LIMIT 1`
    )
    .get(req.auth!.tenantId) as Record<string, unknown> | undefined;

  const spend = db
    .prepare(
      `SELECT COALESCE(SUM(COALESCE(estimated_cost_usd, 0)), 0) AS direct_cost_usd
       FROM usage_ledger WHERE tenant_id = ?`
    )
    .get(req.auth!.tenantId) as { direct_cost_usd: number };

  const revenueUsd = Number(sub?.monthly_price_usd ?? 0);
  const directCostUsd = Number(spend?.direct_cost_usd ?? 0);
  const grossProfitUsd = revenueUsd - directCostUsd;
  const grossMarginPct = revenueUsd > 0 ? Math.round((grossProfitUsd / revenueUsd) * 10000) / 100 : null;

  res.json({
    budgets,
    notifications,
    commercials: {
      planName: sub?.plan_name ?? 'Custom',
      subscriptionRevenueUsd: revenueUsd,
      directAiCostUsd: directCostUsd,
      grossProfitUsd,
      grossMarginPct,
    },
  });
});

opsRoutes.post('/finops/budgets', requireAuth, requireScope('admin:manage'), (req, res) => {
  const b = req.body || {};
  const scopeType = String(b.scopeType || 'tenant');
  const scopeId = String(b.scopeId || req.auth!.tenantId);
  const now = new Date().toISOString();

  getDb()
    .prepare(
      `INSERT INTO budgets (
        id, tenant_id, scope_type, scope_id, monthly_limit_usd, daily_limit_usd,
        monthly_token_limit, max_concurrent_requests, max_execution_cost_usd, hard_limit_enabled, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(tenant_id, scope_type, scope_id) DO UPDATE SET
        monthly_limit_usd = excluded.monthly_limit_usd,
        daily_limit_usd = excluded.daily_limit_usd,
        monthly_token_limit = excluded.monthly_token_limit,
        max_concurrent_requests = excluded.max_concurrent_requests,
        max_execution_cost_usd = excluded.max_execution_cost_usd,
        hard_limit_enabled = excluded.hard_limit_enabled,
        updated_at = excluded.updated_at`
    )
    .run(
      crypto.randomUUID(),
      req.auth!.tenantId,
      scopeType,
      scopeId,
      b.monthlyLimitUsd != null ? Number(b.monthlyLimitUsd) : null,
      b.dailyLimitUsd != null ? Number(b.dailyLimitUsd) : null,
      b.monthlyTokenLimit != null ? Number(b.monthlyTokenLimit) : null,
      Number(b.maxConcurrentRequests ?? 10),
      Number(b.maxExecutionCostUsd ?? 2.0),
      b.hardLimitEnabled !== false ? 1 : 0,
      now,
      now
    );

  res.json({ ok: true });
});

// Monitoring & Business Analytics
opsRoutes.get('/monitoring/overview', requireAuth, (req, res) => {
  const db = getDb();
  const tenantId = req.auth!.tenantId;

  const execRows = db
    .prepare(`SELECT status, ttft_ms, total_duration_ms, retrieval_ms, inference_ms, tool_ms, input_tokens, output_tokens, estimated_cost_usd, steps_count FROM executions WHERE tenant_id = ? ORDER BY started_at DESC LIMIT 500`)
    .all(tenantId) as Array<Record<string, unknown>>;

  const durations = execRows
    .map((r) => (r.total_duration_ms != null ? Number(r.total_duration_ms) : null))
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);

  const ttfts = execRows
    .map((r) => (r.ttft_ms != null ? Number(r.ttft_ms) : null))
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);

  const failedCount = execRows.filter((r) => r.status === 'failed').length;
  const avgDuration = durations.length > 0 ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null;
  const avgTtft = ttfts.length > 0 ? Math.round(ttfts.reduce((a, b) => a + b, 0) / ttfts.length) : null;

  const convStats = db
    .prepare(
      `SELECT
         COUNT(*) AS total_conversations,
         SUM(CASE WHEN resolution_status = 'resolved' THEN 1 ELSE 0 END) AS resolved_count,
         SUM(CASE WHEN status = 'escalated' OR status = 'human_active' THEN 1 ELSE 0 END) AS escalated_count,
         COUNT(DISTINCT COALESCE(user_id, external_user_id)) AS unique_users
       FROM conversations WHERE tenant_id = ? AND channel != 'evaluation'`
    )
    .get(tenantId) as Record<string, number>;

  const msgCount = (
    db.prepare(`SELECT COUNT(*) AS cnt FROM messages WHERE tenant_id = ?`).get(tenantId) as { cnt: number }
  ).cnt;

  const toolStats = db
    .prepare(
      `SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS succeeded
       FROM tool_executions WHERE tenant_id = ?`
    )
    .get(tenantId) as { total: number; succeeded: number };

  const providerHealth = db
    .prepare(`SELECT id, name, provider_type, health_status, last_tested_at, last_error FROM ai_providers WHERE tenant_id = ?`)
    .all(tenantId);

  const totalConv = Number(convStats.total_conversations || 0);
  const resolvedCount = Number(convStats.resolved_count || 0);
  const escalatedCount = Number(convStats.escalated_count || 0);
  const totalCost = execRows.reduce((acc, r) => acc + Number(r.estimated_cost_usd || 0), 0);

  res.json({
    performance: {
      totalExecutions: execRows.length,
      failedExecutions: failedCount,
      errorRatePct: execRows.length > 0 ? Math.round((failedCount / execRows.length) * 10000) / 100 : 0,
      avgDurationMs: avgDuration,
      p50DurationMs: percentile(durations, 50),
      p90DurationMs: percentile(durations, 90),
      p95DurationMs: percentile(durations, 95),
      p99DurationMs: percentile(durations, 99),
      maxDurationMs: durations.length > 0 ? Math.round(durations[durations.length - 1]) : null,
      avgTtftMs: avgTtft,
      p95TtftMs: percentile(ttfts, 95),
    },
    businessAnalytics: {
      totalConversations: totalConv,
      uniqueUsers: Number(convStats.unique_users || 0),
      totalMessages: msgCount,
      messagesPerConversation: totalConv > 0 ? Math.round((msgCount / totalConv) * 10) / 10 : 0,
      verifiedResolvedCount: resolvedCount,
      resolutionRatePct: totalConv > 0 ? Math.round((resolvedCount / totalConv) * 1000) / 10 : 0,
      escalationRatePct: totalConv > 0 ? Math.round((escalatedCount / totalConv) * 1000) / 10 : 0,
      toolExecutionsTotal: Number(toolStats.total || 0),
      toolSuccessRatePct:
        Number(toolStats.total || 0) > 0
          ? Math.round((Number(toolStats.succeeded || 0) / Number(toolStats.total)) * 1000) / 10
          : null,
      costPerConversationUsd: totalConv > 0 ? Math.round((totalCost / totalConv) * 100000) / 100000 : null,
      costPerResolutionUsd: resolvedCount > 0 ? Math.round((totalCost / resolvedCount) * 100000) / 100000 : null,
    },
    providerHealth,
  });
});

// Human Support Handoff Console
opsRoutes.get('/handoffs', requireAuth, (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT h.*, c.title AS conversation_title, c.channel, c.status AS conversation_status, u.name AS assigned_agent_name
       FROM human_handoffs h
       JOIN conversations c ON c.id = h.conversation_id
       LEFT JOIN users u ON u.id = h.assigned_user_id
       WHERE h.tenant_id = ?
       ORDER BY h.created_at DESC`
    )
    .all(req.auth!.tenantId);
  res.json({ handoffs: rows });
});

opsRoutes.post('/handoffs/:id/takeover', requireAuth, (req, res) => {
  const db = getDb();
  const handoff = db
    .prepare(`SELECT * FROM human_handoffs WHERE id = ? AND tenant_id = ? LIMIT 1`)
    .get(req.params.id, req.auth!.tenantId) as Record<string, unknown> | undefined;
  if (!handoff) {
    sendApiError(res, 404, 'HANDOFF_NOT_FOUND', 'Handoff ticket not found.');
    return;
  }
  db.prepare(`UPDATE human_handoffs SET status = 'assigned', assigned_user_id = ? WHERE id = ?`).run(
    req.auth!.userId,
    req.params.id
  );
  db.prepare(`UPDATE conversations SET status = 'human_active', assigned_support_user_id = ?, updated_at = ? WHERE id = ?`).run(
    req.auth!.userId,
    new Date().toISOString(),
    String(handoff.conversation_id)
  );
  res.json({ ok: true });
});

opsRoutes.post('/handoffs/:id/reply', requireAuth, (req, res) => {
  const text = String(req.body?.message || '').trim();
  if (!text) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Message text is required.');
    return;
  }
  const db = getDb();
  const handoff = db
    .prepare(`SELECT * FROM human_handoffs WHERE id = ? AND tenant_id = ? LIMIT 1`)
    .get(req.params.id, req.auth!.tenantId) as Record<string, unknown> | undefined;
  if (!handoff) {
    sendApiError(res, 404, 'HANDOFF_NOT_FOUND', 'Handoff ticket not found.');
    return;
  }
  db.prepare(
    `INSERT INTO messages (id, conversation_id, tenant_id, role, content, model_used, created_at)
     VALUES (?, ?, ?, 'assistant', ?, 'human_support_agent', ?)`
  ).run(crypto.randomUUID(), String(handoff.conversation_id), req.auth!.tenantId, text, new Date().toISOString());
  res.json({ ok: true });
});

opsRoutes.post('/handoffs/:id/note', requireAuth, (req, res) => {
  const noteText = String(req.body?.note || '').trim();
  if (!noteText) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Note is required.');
    return;
  }
  const db = getDb();
  const handoff = db
    .prepare(`SELECT internal_notes_json FROM human_handoffs WHERE id = ? AND tenant_id = ?`)
    .get(req.params.id, req.auth!.tenantId) as { internal_notes_json?: string } | undefined;
  if (!handoff) {
    sendApiError(res, 404, 'HANDOFF_NOT_FOUND', 'Handoff ticket not found.');
    return;
  }
  const notes = JSON.parse(handoff.internal_notes_json || '[]') as Array<Record<string, unknown>>;
  notes.push({ author: req.auth!.userName || 'Agent', text: noteText, createdAt: new Date().toISOString() });
  db.prepare(`UPDATE human_handoffs SET internal_notes_json = ? WHERE id = ?`).run(
    JSON.stringify(notes),
    req.params.id
  );
  res.json({ notes });
});

opsRoutes.post('/handoffs/:id/resolve', requireAuth, (req, res) => {
  const db = getDb();
  const handoff = db
    .prepare(`SELECT * FROM human_handoffs WHERE id = ? AND tenant_id = ?`)
    .get(req.params.id, req.auth!.tenantId) as Record<string, unknown> | undefined;
  if (!handoff) {
    sendApiError(res, 404, 'HANDOFF_NOT_FOUND', 'Handoff ticket not found.');
    return;
  }
  const returnToAi = Boolean(req.body?.returnToAi);
  const now = new Date().toISOString();
  db.prepare(`UPDATE human_handoffs SET status = 'resolved', resolved_at = ? WHERE id = ?`).run(now, req.params.id);
  db.prepare(`UPDATE conversations SET status = 'active', resolution_status = ?, updated_at = ? WHERE id = ?`).run(
    returnToAi ? 'open' : 'resolved',
    now,
    String(handoff.conversation_id)
  );
  res.json({ ok: true });
});

// Evaluations & Continuous Improvement
opsRoutes.get('/evaluations', requireAuth, (req, res) => {
  const db = getDb();
  const suites = db
    .prepare(
      `SELECT e.*, a.name AS agent_name,
         (SELECT COUNT(*) FROM evaluation_cases ec WHERE ec.evaluation_id = e.id) AS case_count
       FROM evaluations e
       JOIN agents a ON a.id = e.agent_id
       WHERE e.tenant_id = ?
       ORDER BY e.created_at DESC`
    )
    .all(req.auth!.tenantId);
  const runs = db
    .prepare(`SELECT * FROM evaluation_runs WHERE tenant_id = ? ORDER BY started_at DESC LIMIT 20`)
    .all(req.auth!.tenantId);
  res.json({ suites, runs });
});

opsRoutes.get('/evaluations/:id/cases', requireAuth, (req, res) => {
  const cases = getDb()
    .prepare(`SELECT * FROM evaluation_cases WHERE evaluation_id = ? AND tenant_id = ? ORDER BY created_at ASC`)
    .all(req.params.id, req.auth!.tenantId);
  res.json({ cases });
});

opsRoutes.post('/evaluations', requireAuth, requireScope('admin:manage'), (req, res) => {
  const name = String(req.body?.name || '').trim();
  const agentId = String(req.body?.agentId || '').trim();
  const description = String(req.body?.description || '').trim();
  if (!name || !agentId) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Suite name and agentId are required.');
    return;
  }
  const id = `eval-${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO evaluations (id, tenant_id, workspace_id, agent_id, name, description, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(id, req.auth!.tenantId, req.auth!.workspaceId, agentId, name, description, now, now);
  res.status(201).json({ id, name });
});

opsRoutes.post('/evaluations/:id/cases', requireAuth, requireScope('admin:manage'), (req, res) => {
  const b = req.body || {};
  if (!b.name || !b.userMessage) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Case name and userMessage are required.');
    return;
  }
  const id = `ec-${crypto.randomUUID().slice(0, 12)}`;
  getDb()
    .prepare(
      `INSERT INTO evaluation_cases (
        id, evaluation_id, tenant_id, name, eval_type, user_message, expected_facts_json,
        required_citations_json, expected_tool, forbidden_actions_json, max_latency_ms, is_critical_gate, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      req.params.id,
      req.auth!.tenantId,
      String(b.name),
      String(b.evalType || 'grounded_answer'),
      String(b.userMessage),
      JSON.stringify(b.expectedFacts || []),
      JSON.stringify(b.requiredCitations || []),
      b.expectedTool ? String(b.expectedTool) : null,
      JSON.stringify(b.forbiddenActions || []),
      Number(b.maxLatencyMs ?? 12000),
      b.isCriticalGate !== false ? 1 : 0,
      new Date().toISOString()
    );
  res.status(201).json({ id });
});

opsRoutes.post('/evaluations/:id/run', requireAuth, requireScope('admin:manage'), async (req, res) => {
  const simulationMode = req.body?.simulationMode !== false;
  try {
    const run = await runEvaluationSuite({
      evaluationId: req.params.id,
      tenantId: req.auth!.tenantId,
      workspaceId: req.auth!.workspaceId,
      userId: req.auth!.userId,
      userRole: req.auth!.tenantRole,
      simulationMode,
    });
    res.json({ run });
  } catch (err) {
    sendApiError(res, 400, 'EVAL_RUN_FAILED', err instanceof Error ? err.message : 'Evaluation run failed.');
  }
});

opsRoutes.get('/improvements', requireAuth, (req, res) => {
  const rows = getDb()
    .prepare(`SELECT * FROM improvement_recommendations WHERE tenant_id = ? ORDER BY created_at DESC`)
    .all(req.auth!.tenantId);
  res.json({ recommendations: rows });
});

opsRoutes.post('/improvements/analyze', requireAuth, requireScope('admin:manage'), (req, res) => {
  const recommendations = generateImprovementSuggestions(req.auth!.tenantId);
  res.json({ recommendations });
});

opsRoutes.post('/improvements/:id/decision', requireAuth, requireScope('admin:manage'), (req, res) => {
  const decision = String(req.body?.status || 'approved');
  if (!['approved', 'dismissed'].includes(decision)) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Status must be approved or dismissed.');
    return;
  }
  getDb()
    .prepare(`UPDATE improvement_recommendations SET status = ?, reviewed_at = ? WHERE id = ? AND tenant_id = ?`)
    .run(decision, new Date().toISOString(), req.params.id, req.auth!.tenantId);
  res.json({ ok: true });
});

// Scoped Server API Keys (shown once!)
opsRoutes.get('/api-keys', requireAuth, requireScope('admin:manage'), (req, res) => {
  const keys = getDb()
    .prepare(
      `SELECT id, name, key_prefix, scopes_json, expires_at, revoked_at, last_used_at, created_at
       FROM api_keys WHERE tenant_id = ? ORDER BY created_at DESC`
    )
    .all(req.auth!.tenantId);
  res.json({ apiKeys: keys });
});

opsRoutes.post('/api-keys', requireAuth, requireScope('admin:manage'), (req, res) => {
  const name = String(req.body?.name || '').trim();
  const scopes = Array.isArray(req.body?.scopes)
    ? req.body.scopes
    : ['agent:read', 'conversation:create', 'conversation:read', 'message:create', 'usage:read'];
  const expiresDays = req.body?.expiresDays ? Number(req.body.expiresDays) : null;
  if (!name) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'API key name is required.');
    return;
  }

  const { rawKey, keyPrefix, keyHash } = generateApiKey('jrv_live_');
  const id = `key-${crypto.randomUUID().slice(0, 12)}`;
  const expiresAt = expiresDays ? new Date(Date.now() + expiresDays * 86400_000).toISOString() : null;

  getDb()
    .prepare(
      `INSERT INTO api_keys (id, tenant_id, workspace_id, name, key_prefix, key_hash, scopes_json, expires_at, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      req.auth!.tenantId,
      req.auth!.workspaceId,
      name,
      keyPrefix,
      keyHash,
      JSON.stringify(scopes),
      expiresAt,
      req.auth!.userId,
      new Date().toISOString()
    );

  recordAuditLog({
    tenantId: req.auth!.tenantId,
    userId: req.auth!.userId,
    action: 'api_key.created',
    resourceType: 'api_key',
    resourceId: id,
    details: { name, scopes },
  });

  // Return plaintext rawKey ONCE
  res.status(201).json({ id, name, keyPrefix, rawKey, scopes, expiresAt });
});

opsRoutes.delete('/api-keys/:id', requireAuth, requireScope('admin:manage'), (req, res) => {
  getDb()
    .prepare(`UPDATE api_keys SET revoked_at = ? WHERE id = ? AND tenant_id = ?`)
    .run(new Date().toISOString(), req.params.id, req.auth!.tenantId);
  res.json({ ok: true });
});

// Webhooks
opsRoutes.get('/webhooks', requireAuth, requireScope('admin:manage'), (req, res) => {
  const db = getDb();
  const webhooks = db
    .prepare(`SELECT id, name, url, events_json, enabled, created_at FROM webhook_configurations WHERE tenant_id = ?`)
    .all(req.auth!.tenantId);
  const deliveries = db
    .prepare(`SELECT * FROM webhook_deliveries WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 50`)
    .all(req.auth!.tenantId);
  res.json({ webhooks, deliveries });
});

opsRoutes.post('/webhooks', requireAuth, requireScope('admin:manage'), (req, res) => {
  const name = String(req.body?.name || '').trim();
  const url = String(req.body?.url || '').trim();
  const events = Array.isArray(req.body?.events) ? req.body.events : ['*'];
  const secret = String(req.body?.secret || crypto.randomBytes(24).toString('hex'));
  if (!name || !url) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Webhook name and URL are required.');
    return;
  }

  const now = new Date().toISOString();
  const enc = encryptSecret(secret);
  const credId = `cred-${crypto.randomUUID().slice(0, 12)}`;
  const db = getDb();

  db.prepare(
    `INSERT INTO encrypted_credentials (id, tenant_id, name, kind, ciphertext, iv, auth_tag, key_version, masked_preview, created_at, updated_at)
     VALUES (?, ?, ?, 'webhook_secret', ?, ?, ?, ?, ?, ?, ?)`
  ).run(credId, req.auth!.tenantId, `${name} Secret`, enc.ciphertext, enc.iv, enc.authTag, enc.keyVersion, maskSecret(secret), now, now);

  const id = `wh-${crypto.randomUUID().slice(0, 12)}`;
  db.prepare(
    `INSERT INTO webhook_configurations (id, tenant_id, name, url, events_json, secret_hash, encrypted_secret_id, enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(id, req.auth!.tenantId, name, url, JSON.stringify(events), hashSha256(secret), credId, now, now);

  res.status(201).json({ id, name, signingSecretOnce: secret });
});

opsRoutes.delete('/webhooks/:id', requireAuth, requireScope('admin:manage'), (req, res) => {
  getDb()
    .prepare(`DELETE FROM webhook_configurations WHERE id = ? AND tenant_id = ?`)
    .run(req.params.id, req.auth!.tenantId);
  res.json({ ok: true });
});

// Widget Management
opsRoutes.get('/widgets', requireAuth, (req, res) => {
  const rows = getDb()
    .prepare(
      `SELECT w.*, a.name AS agent_name,
         (SELECT COUNT(*) FROM widget_sessions ws WHERE ws.widget_id = w.id) AS session_count
       FROM widget_configurations w
       JOIN agents a ON a.id = w.agent_id
       WHERE w.tenant_id = ? AND w.workspace_id = ?
       ORDER BY w.created_at DESC`
    )
    .all(req.auth!.tenantId, req.auth!.workspaceId);
  res.json({ widgets: rows });
});

opsRoutes.post('/widgets', requireAuth, requireScope('admin:manage'), (req, res) => {
  const b = req.body || {};
  if (!b.name || !b.agentId) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Widget name and agentId are required.');
    return;
  }
  const id = `wid-${crypto.randomUUID().slice(0, 12)}`;
  const publicKey = `jrv_widget_${crypto.randomBytes(12).toString('hex')}`;
  const now = new Date().toISOString();

  getDb()
    .prepare(
      `INSERT INTO widget_configurations (
        id, tenant_id, workspace_id, agent_id, name, public_widget_key,
        allowed_origins_json, theme_json, welcome_message, suggested_questions_json,
        position, mode, enabled, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    )
    .run(
      id,
      req.auth!.tenantId,
      req.auth!.workspaceId,
      String(b.agentId),
      String(b.name),
      publicKey,
      JSON.stringify(b.allowedOrigins || ['*']),
      JSON.stringify(b.theme || { primaryColor: '#2563eb', headerTitle: b.name }),
      String(b.welcomeMessage || 'Hello! How can I help you today?'),
      JSON.stringify(b.suggestedQuestions || []),
      String(b.position || 'bottom-right'),
      String(b.mode || 'floating'),
      now,
      now
    );
  res.status(201).json({ id, publicWidgetKey: publicKey });
});

opsRoutes.post('/widgets/:id/rotate-key', requireAuth, requireScope('admin:manage'), (req, res) => {
  const newKey = `jrv_widget_${crypto.randomBytes(12).toString('hex')}`;
  getDb()
    .prepare(`UPDATE widget_configurations SET public_widget_key = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`)
    .run(newKey, new Date().toISOString(), req.params.id, req.auth!.tenantId);
  res.json({ publicWidgetKey: newKey });
});

opsRoutes.delete('/widgets/:id', requireAuth, requireScope('admin:manage'), (req, res) => {
  getDb()
    .prepare(`DELETE FROM widget_configurations WHERE id = ? AND tenant_id = ?`)
    .run(req.params.id, req.auth!.tenantId);
  res.json({ ok: true });
});
