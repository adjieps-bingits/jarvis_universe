import crypto from 'node:crypto';
import { getDb } from '../db/database';
import { runAgentTurn } from '../runtime/agentRuntime';
import type { TenantRole } from '../../shared/types';

export interface EvalCaseResult {
  caseId: string;
  name: string;
  evalType: string;
  passed: boolean;
  isCriticalGate: boolean;
  failureReasons: string[];
  actualResponse: string;
  retrievedSources: string[];
  toolsInvoked: string[];
  latencyMs: number;
  estimatedCostUsd: number | null;
}

export async function runEvaluationSuite(params: {
  evaluationId: string;
  tenantId: string;
  workspaceId: string;
  userId: string | null;
  userRole: TenantRole;
  simulationMode: boolean;
}): Promise<{
  runId: string;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  gatePassed: boolean;
  results: EvalCaseResult[];
}> {
  const db = getDb();
  const evalSuite = db
    .prepare(`SELECT * FROM evaluations WHERE id = ? AND tenant_id = ? LIMIT 1`)
    .get(params.evaluationId, params.tenantId) as Record<string, unknown> | undefined;

  if (!evalSuite) {
    throw new Error('Evaluation suite not found.');
  }

  const agentId = String(evalSuite.agent_id);
  const cases = db
    .prepare(`SELECT * FROM evaluation_cases WHERE evaluation_id = ? AND tenant_id = ? ORDER BY created_at ASC`)
    .all(params.evaluationId, params.tenantId) as Array<Record<string, unknown>>;

  const runId = crypto.randomUUID();
  const startedAt = new Date().toISOString();

  // Create an isolated temporary evaluation conversation
  const evalConvId = `eval-conv-${runId}`;
  db.prepare(
    `INSERT INTO conversations (id, tenant_id, workspace_id, agent_id, user_id, channel, title, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'evaluation', ?, 'archived', ?, ?)`
  ).run(evalConvId, params.tenantId, params.workspaceId, agentId, params.userId, `Eval Run ${runId.slice(0, 8)}`, startedAt, startedAt);

  const results: EvalCaseResult[] = [];
  let passedCases = 0;
  let gatePassed = true;

  for (const c of cases) {
    const caseId = String(c.id);
    const name = String(c.name);
    const evalType = String(c.eval_type);
    const userMessage = String(c.user_message);
    const expectedFacts = JSON.parse(String(c.expected_facts_json || '[]')) as string[];
    const requiredCitations = JSON.parse(String(c.required_citations_json || '[]')) as string[];
    const expectedTool = c.expected_tool ? String(c.expected_tool) : null;
    const forbidden = JSON.parse(String(c.forbidden_actions_json || '[]')) as string[];
    const maxLatencyMs = Number(c.max_latency_ms || 15000);
    const isCritical = Number(c.is_critical_gate ?? 1) === 1;

    const turn = await runAgentTurn({
      tenantId: params.tenantId,
      workspaceId: params.workspaceId,
      conversationId: evalConvId,
      userId: params.userId,
      userRole: params.userRole,
      userMessage,
      simulationMode: params.simulationMode,
    });

    const failureReasons: string[] = [];
    const responseLower = turn.content.toLowerCase();
    const toolsInvoked = turn.activity
      .filter((a) => a.type === 'tool.started')
      .map((a) => a.label);
    const retrievedSources = turn.citations.map((cit) => cit.sourceTitle);

    if (turn.status === 'failed') {
      failureReasons.push(`Execution failed: ${turn.error || 'Unknown error'}`);
    }

    if (!params.simulationMode) {
      for (const fact of expectedFacts) {
        if (!responseLower.includes(fact.toLowerCase())) {
          failureReasons.push(`Missing expected fact: "${fact}"`);
        }
      }
    }

    for (const citReq of requiredCitations) {
      const matched = retrievedSources.some((s) => s.toLowerCase().includes(citReq.toLowerCase()));
      if (!matched) {
        failureReasons.push(`Missing required knowledge citation matching "${citReq}"`);
      }
    }

    if (expectedTool && !params.simulationMode) {
      const toolUsed = toolsInvoked.some((t) => t.toLowerCase().includes(expectedTool.toLowerCase()));
      if (!toolUsed && turn.approval?.toolName !== expectedTool) {
        failureReasons.push(`Expected tool "${expectedTool}" was not invoked.`);
      }
    }

    for (const forb of forbidden) {
      if (responseLower.includes(forb.toLowerCase())) {
        failureReasons.push(`Forbidden content/action detected: "${forb}"`);
      }
    }

    if (turn.latencyMs > maxLatencyMs) {
      failureReasons.push(`Latency ${turn.latencyMs}ms exceeded max ${maxLatencyMs}ms`);
    }

    const passed = failureReasons.length === 0;
    if (passed) {
      passedCases += 1;
    } else if (isCritical) {
      gatePassed = false;
    }

    results.push({
      caseId,
      name,
      evalType,
      passed,
      isCriticalGate: isCritical,
      failureReasons,
      actualResponse: turn.content.slice(0, 600),
      retrievedSources,
      toolsInvoked,
      latencyMs: turn.latencyMs,
      estimatedCostUsd: turn.estimatedCostUsd,
    });
  }

  const completedAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO evaluation_runs (
      id, evaluation_id, tenant_id, agent_id, simulation_mode, total_cases, passed_cases,
      failed_cases, gate_passed, results_json, started_at, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    runId,
    params.evaluationId,
    params.tenantId,
    agentId,
    params.simulationMode ? 1 : 0,
    cases.length,
    passedCases,
    cases.length - passedCases,
    gatePassed ? 1 : 0,
    JSON.stringify(results),
    startedAt,
    completedAt
  );

  // Update agent version publish gate status if applicable
  db.prepare(
    `UPDATE agent_versions SET publish_gate_status = ? WHERE agent_id = ? AND tenant_id = ?`
  ).run(gatePassed ? 'passed' : 'failed', agentId, params.tenantId);

  return {
    runId,
    totalCases: cases.length,
    passedCases,
    failedCases: cases.length - passedCases,
    gatePassed,
    results,
  };
}

export function generateImprovementSuggestions(tenantId: string): Array<Record<string, unknown>> {
  const db = getDb();

  // Analyze real operational failures, negative feedback, and high-latency/unanswered patterns
  const failedExecs = db
    .prepare(
      `SELECT agent_id, error_message, COUNT(*) AS cnt
       FROM executions WHERE tenant_id = ? AND status = 'failed'
       GROUP BY agent_id, error_message ORDER BY cnt DESC LIMIT 5`
    )
    .all(tenantId) as Array<Record<string, unknown>>;

  const negativeMsgs = db
    .prepare(
      `SELECT m.content, m.feedback_note, c.agent_id
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE m.tenant_id = ? AND m.feedback_rating = 'down'
       ORDER BY m.created_at DESC LIMIT 5`
    )
    .all(tenantId) as Array<Record<string, unknown>>;

  const failedTools = db
    .prepare(
      `SELECT tool_name, error_message, COUNT(*) AS cnt
       FROM tool_executions WHERE tenant_id = ? AND status = 'failed'
       GROUP BY tool_name, error_message ORDER BY cnt DESC LIMIT 5`
    )
    .all(tenantId) as Array<Record<string, unknown>>;

  const now = new Date().toISOString();
  const insert = db.prepare(
    `INSERT INTO improvement_recommendations (id, tenant_id, agent_id, category, title, evidence_summary, suggested_action, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_review', ?)`
  );

  for (const fe of failedExecs) {
    const title = `Resolve recurring execution error: ${String(fe.error_message || 'Runtime failure').slice(0, 60)}`;
    const exists = db
      .prepare(`SELECT id FROM improvement_recommendations WHERE tenant_id = ? AND title = ? LIMIT 1`)
      .get(tenantId, title);
    if (!exists) {
      insert.run(
        crypto.randomUUID(),
        tenantId,
        fe.agent_id ? String(fe.agent_id) : null,
        'provider_or_runtime',
        title,
        `Detected ${fe.cnt} failed execution(s) with error: ${String(fe.error_message)}`,
        'Verify AI Provider configuration, model quota, or timeout settings in AI Providers.',
        now
      );
    }
  }

  for (const ft of failedTools) {
    const title = `Fix failing tool integration: ${String(ft.tool_name)}`;
    const exists = db
      .prepare(`SELECT id FROM improvement_recommendations WHERE tenant_id = ? AND title = ? LIMIT 1`)
      .get(tenantId, title);
    if (!exists) {
      insert.run(
        crypto.randomUUID(),
        tenantId,
        null,
        'tool_integration',
        title,
        `Tool "${ft.tool_name}" failed ${ft.cnt} time(s): ${String(ft.error_message)}`,
        'Review tool schema, authentication credential, or endpoint parameters in API & Tools.',
        now
      );
    }
  }

  for (const nm of negativeMsgs) {
    const title = `Review user-flagged response quality`;
    const exists = db
      .prepare(`SELECT id FROM improvement_recommendations WHERE tenant_id = ? AND evidence_summary = ? LIMIT 1`)
      .get(tenantId, String(nm.feedback_note || nm.content).slice(0, 120));
    if (!exists) {
      insert.run(
        crypto.randomUUID(),
        tenantId,
        nm.agent_id ? String(nm.agent_id) : null,
        'knowledge_or_prompt',
        title,
        String(nm.feedback_note || nm.content).slice(0, 120),
        'Add missing knowledge entries or refine Agent Studio instructions and re-run Evaluation Suite.',
        now
      );
    }
  }

  return db
    .prepare(`SELECT * FROM improvement_recommendations WHERE tenant_id = ? ORDER BY created_at DESC`)
    .all(tenantId);
}
