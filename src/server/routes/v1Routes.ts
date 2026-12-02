import crypto from 'node:crypto';
import { Router } from 'express';
import { getDb } from '../db/database';
import { cancelConversationExecution, runAgentTurn } from '../runtime/agentRuntime';
import { recordAuditLog, requireAuth, requireScope, sendApiError } from '../security/authMiddleware';
import { dispatchWebhookEvent } from '../webhooks/dispatcher';
import { stableHashObject } from '../security/crypto';

export const v1Routes = Router();

// Health & Readiness
v1Routes.get('/v1/health', (_req, res) => {
  try {
    getDb().prepare('SELECT 1 AS ok').get();
    res.json({
      status: 'healthy',
      service: 'jarvis-platform',
      version: '2.0.0',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(503).json({ status: 'unhealthy', error: String(err) });
  }
});

// List conversations for workspace
v1Routes.get('/v1/conversations', requireAuth, requireScope('conversation:read'), (req, res) => {
  const db = getDb();
  const archived = req.query.archived === '1' ? 1 : 0;
  const search = String(req.query.q || '').trim();

  let sql = `
    SELECT c.*, a.name AS agent_name
    FROM conversations c
    JOIN agents a ON a.id = c.agent_id
    WHERE c.tenant_id = ? AND c.workspace_id = ? AND c.archived = ? AND c.channel != 'evaluation'
  `;
  const args: unknown[] = [req.auth!.tenantId, req.auth!.workspaceId, archived];

  if (search) {
    sql += ` AND c.title LIKE ?`;
    args.push(`%${search}%`);
  }
  sql += ` ORDER BY c.pinned DESC, c.updated_at DESC LIMIT 100`;

  const rows = db.prepare(sql).all(...args);
  res.json({ conversations: rows });
});

// Create Conversation
v1Routes.post('/v1/agents/:agentId/conversations', requireAuth, requireScope('conversation:create'), (req, res) => {
  const db = getDb();
  const agent = db
    .prepare(`SELECT * FROM agents WHERE id = ? AND tenant_id = ? LIMIT 1`)
    .get(req.params.agentId, req.auth!.tenantId) as Record<string, unknown> | undefined;

  if (!agent) {
    sendApiError(res, 404, 'AGENT_NOT_FOUND', 'Agent not found in this tenant.');
    return;
  }

  const id = `conv-${crypto.randomUUID().slice(0, 14)}`;
  const now = new Date().toISOString();
  const channel = String(req.body?.channel || (req.auth!.authType === 'api_key' ? 'api' : 'web'));
  const externalUserId = req.body?.external_user_id ? String(req.body.external_user_id) : null;
  const title = req.body?.title ? String(req.body.title).slice(0, 100) : 'New Conversation';
  const metadata = req.body?.metadata || {};

  db.prepare(
    `INSERT INTO conversations (
      id, tenant_id, workspace_id, agent_id, agent_version_id, user_id, external_user_id,
      channel, title, status, metadata_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
  ).run(
    id,
    req.auth!.tenantId,
    req.auth!.workspaceId,
    String(agent.id),
    agent.active_version_id ? String(agent.active_version_id) : null,
    req.auth!.userId,
    externalUserId,
    channel,
    title,
    JSON.stringify(metadata),
    now,
    now
  );

  void dispatchWebhookEvent(req.auth!.tenantId, 'conversation.created', {
    conversationId: id,
    agentId: String(agent.id),
    channel,
  });

  res.status(201).json({
    id,
    agent_id: String(agent.id),
    channel,
    external_user_id: externalUserId,
    title,
    status: 'active',
    created_at: now,
  });
});

// Get single conversation
v1Routes.get('/v1/conversations/:conversationId', requireAuth, requireScope('conversation:read'), (req, res) => {
  const db = getDb();
  const conv = db
    .prepare(`SELECT * FROM conversations WHERE id = ? AND tenant_id = ? LIMIT 1`)
    .get(req.params.conversationId, req.auth!.tenantId);
  if (!conv) {
    sendApiError(res, 404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');
    return;
  }
  const messages = db
    .prepare(`SELECT * FROM messages WHERE conversation_id = ? AND tenant_id = ? ORDER BY created_at ASC`)
    .all(req.params.conversationId, req.auth!.tenantId);
  res.json({ conversation: conv, messages });
});

v1Routes.get('/v1/conversations/:conversationId/messages', requireAuth, requireScope('conversation:read'), (req, res) => {
  const db = getDb();
  const conv = db
    .prepare(`SELECT id FROM conversations WHERE id = ? AND tenant_id = ? LIMIT 1`)
    .get(req.params.conversationId, req.auth!.tenantId);
  if (!conv) {
    sendApiError(res, 404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');
    return;
  }
  const messages = db
    .prepare(`SELECT * FROM messages WHERE conversation_id = ? AND tenant_id = ? ORDER BY created_at ASC`)
    .all(req.params.conversationId, req.auth!.tenantId);
  const approvals = db
    .prepare(`SELECT * FROM approvals WHERE conversation_id = ? AND tenant_id = ? ORDER BY created_at DESC`)
    .all(req.params.conversationId, req.auth!.tenantId);
  res.json({ messages, approvals });
});

v1Routes.patch('/v1/conversations/:conversationId', requireAuth, requireScope('conversation:read'), (req, res) => {
  const b = req.body || {};
  getDb()
    .prepare(
      `UPDATE conversations SET
         title = COALESCE(?, title),
         pinned = COALESCE(?, pinned),
         archived = COALESCE(?, archived),
         resolution_status = COALESCE(?, resolution_status),
         updated_at = ?
       WHERE id = ? AND tenant_id = ?`
    )
    .run(
      b.title !== undefined ? String(b.title).slice(0, 100) : null,
      b.pinned !== undefined ? (b.pinned ? 1 : 0) : null,
      b.archived !== undefined ? (b.archived ? 1 : 0) : null,
      b.resolutionStatus ?? null,
      new Date().toISOString(),
      req.params.conversationId,
      req.auth!.tenantId
    );
  res.json({ ok: true });
});

v1Routes.delete('/v1/conversations/:conversationId', requireAuth, requireScope('conversation:read'), (req, res) => {
  getDb()
    .prepare(`DELETE FROM conversations WHERE id = ? AND tenant_id = ?`)
    .run(req.params.conversationId, req.auth!.tenantId);
  res.json({ ok: true });
});

// Send Message (supports both SSE stream and synchronous JSON)
v1Routes.post('/v1/conversations/:conversationId/messages', requireAuth, requireScope('message:create'), async (req, res) => {
  const message = String(req.body?.message || '').trim();
  const stream = Boolean(req.body?.stream);
  const attachments = Array.isArray(req.body?.attachments) ? req.body.attachments : [];
  const modelTierOverride = req.body?.modelTier ? String(req.body.modelTier) : undefined;
  const providerIdOverride = req.body?.providerId ? String(req.body.providerId) : undefined;

  if (!message && attachments.length === 0) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Message text or attachment is required.');
    return;
  }

  const db = getDb();
  const conv = db
    .prepare(`SELECT * FROM conversations WHERE id = ? AND tenant_id = ? LIMIT 1`)
    .get(req.params.conversationId, req.auth!.tenantId) as Record<string, unknown> | undefined;

  if (!conv) {
    sendApiError(res, 404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');
    return;
  }

  // If conversation is currently taken over by human support, store user message without calling AI
  if (String(conv.status) === 'human_active') {
    const msgId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO messages (id, conversation_id, tenant_id, role, content, created_at) VALUES (?, ?, ?, 'user', ?, ?)`
    ).run(msgId, req.params.conversationId, req.auth!.tenantId, message, new Date().toISOString());
    res.json({
      status: 'human_active',
      message: 'Message delivered to assigned human support specialist.',
      userMessageId: msgId,
    });
    return;
  }

  if (stream || req.header('accept')?.includes('text/event-stream')) {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const writeSse = (event: unknown) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    };


    await runAgentTurn({
      tenantId: req.auth!.tenantId,
      workspaceId: req.auth!.workspaceId,
      conversationId: req.params.conversationId,
      userId: req.auth!.userId,
      userRole: req.auth!.tenantRole,
      apiKeyId: req.auth!.apiKeyId,
      userMessage: message,
      attachments,
      modelTierOverride,
      providerIdOverride,
      onEvent: writeSse,
    });

    if (!res.writableEnded) {
      res.write('data: [DONE]\n\n');
      res.end();
    }
    return;
  }

  const result = await runAgentTurn({
    tenantId: req.auth!.tenantId,
    workspaceId: req.auth!.workspaceId,
    conversationId: req.params.conversationId,
    userId: req.auth!.userId,
    userRole: req.auth!.tenantRole,
    apiKeyId: req.auth!.apiKeyId,
    userMessage: message,
    attachments,
    modelTierOverride,
    providerIdOverride,
  });

  res.json(result);
});

v1Routes.post('/v1/conversations/:conversationId/cancel', requireAuth, (req, res) => {
  const cancelled = cancelConversationExecution(req.params.conversationId);
  res.json({ cancelled });
});

v1Routes.post('/v1/messages/:messageId/feedback', requireAuth, (req, res) => {
  const rating = String(req.body?.rating || '');
  const note = req.body?.note ? String(req.body.note).slice(0, 500) : null;
  if (!['up', 'down'].includes(rating)) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Rating must be "up" or "down".');
    return;
  }
  getDb()
    .prepare(`UPDATE messages SET feedback_rating = ?, feedback_note = ? WHERE id = ? AND tenant_id = ?`)
    .run(rating, note, req.params.messageId, req.auth!.tenantId);
  res.json({ ok: true });
});

// Approval Endpoints (bound to exact tool & arguments hash!)
v1Routes.post('/v1/executions/:executionId/approve', requireAuth, requireScope('execution:approve'), async (req, res) => {
  const db = getDb();
  const approval = db
    .prepare(`SELECT * FROM approvals WHERE execution_id = ? AND tenant_id = ? AND status = 'pending' LIMIT 1`)
    .get(req.params.executionId, req.auth!.tenantId) as Record<string, unknown> | undefined;

  if (!approval) {
    sendApiError(res, 404, 'APPROVAL_NOT_FOUND', 'Pending approval for this execution not found.');
    return;
  }

  // If user edited arguments, invalidate prior hash and verify/rebind only if confirmed
  const editedArgs = req.body?.editedArguments as Record<string, unknown> | undefined;
  let finalArgsHash = String(approval.arguments_hash);
  if (editedArgs && typeof editedArgs === 'object') {
    const newHash = stableHashObject({ toolId: String(approval.tool_id), args: editedArgs });
    if (newHash !== finalArgsHash && !req.body?.confirmEditedArguments) {
      db.prepare(`UPDATE approvals SET status = 'invalidated' WHERE id = ?`).run(String(approval.id));
      sendApiError(
        res,
        409,
        'APPROVAL_INVALIDATED_ON_EDIT',
        'Arguments were modified; prior approval invalidated. Confirm edited arguments explicitly.'
      );
      return;
    }
    finalArgsHash = newHash;
    db.prepare(`UPDATE approvals SET arguments_json = ?, arguments_hash = ? WHERE id = ?`).run(
      JSON.stringify(editedArgs),
      finalArgsHash,
      String(approval.id)
    );
  }

  const now = new Date().toISOString();
  db.prepare(`UPDATE approvals SET status = 'approved', decided_by = ?, decided_at = ? WHERE id = ?`).run(
    req.auth!.userId,
    now,
    String(approval.id)
  );

  recordAuditLog({
    tenantId: req.auth!.tenantId,
    userId: req.auth!.userId,
    action: 'execution.approved',
    resourceType: 'approval',
    resourceId: String(approval.id),
    details: { executionId: req.params.executionId, toolName: approval.tool_name },
  });

  const resumed = await runAgentTurn({
    tenantId: req.auth!.tenantId,
    workspaceId: req.auth!.workspaceId,
    conversationId: String(approval.conversation_id),
    userId: req.auth!.userId,
    userRole: req.auth!.tenantRole,
    resumeExecutionId: req.params.executionId,
    approvedApproval: {
      approvalId: String(approval.id),
      argumentsHash: finalArgsHash,
      decision: 'approved',
    },
  });

  res.json(resumed);
});

v1Routes.post('/v1/executions/:executionId/reject', requireAuth, requireScope('execution:approve'), async (req, res) => {
  const db = getDb();
  const approval = db
    .prepare(`SELECT * FROM approvals WHERE execution_id = ? AND tenant_id = ? AND status = 'pending' LIMIT 1`)
    .get(req.params.executionId, req.auth!.tenantId) as Record<string, unknown> | undefined;

  if (!approval) {
    sendApiError(res, 404, 'APPROVAL_NOT_FOUND', 'Pending approval not found.');
    return;
  }

  const note = String(req.body?.note || 'Rejected by administrator.');
  db.prepare(`UPDATE approvals SET status = 'rejected', decided_by = ?, decision_note = ?, decided_at = ? WHERE id = ?`).run(
    req.auth!.userId,
    note,
    new Date().toISOString(),
    String(approval.id)
  );

  recordAuditLog({
    tenantId: req.auth!.tenantId,
    userId: req.auth!.userId,
    action: 'execution.rejected',
    resourceType: 'approval',
    resourceId: String(approval.id),
    details: { executionId: req.params.executionId, note },
  });

  const resumed = await runAgentTurn({
    tenantId: req.auth!.tenantId,
    workspaceId: req.auth!.workspaceId,
    conversationId: String(approval.conversation_id),
    userId: req.auth!.userId,
    userRole: req.auth!.tenantRole,
    resumeExecutionId: req.params.executionId,
    approvedApproval: {
      approvalId: String(approval.id),
      argumentsHash: String(approval.arguments_hash),
      decision: 'rejected',
      note,
    },
  });

  res.json(resumed);
});

// Execution Inspector
v1Routes.get('/v1/executions', requireAuth, (req, res) => {
  const rows = getDb()
    .prepare(
      `SELECT e.*, a.name AS agent_name
       FROM executions e
       LEFT JOIN agents a ON a.id = e.agent_id
       WHERE e.tenant_id = ?
       ORDER BY e.started_at DESC LIMIT 60`
    )
    .all(req.auth!.tenantId);
  res.json({ executions: rows });
});

v1Routes.get('/v1/executions/:executionId', requireAuth, (req, res) => {
  const db = getDb();
  const execution = db
    .prepare(`SELECT * FROM executions WHERE id = ? AND tenant_id = ? LIMIT 1`)
    .get(req.params.executionId, req.auth!.tenantId);
  if (!execution) {
    sendApiError(res, 404, 'EXECUTION_NOT_FOUND', 'Execution not found.');
    return;
  }
  const steps = db
    .prepare(`SELECT * FROM execution_steps WHERE execution_id = ? AND tenant_id = ? ORDER BY step_index ASC`)
    .all(req.params.executionId, req.auth!.tenantId);
  const toolCalls = db
    .prepare(`SELECT * FROM tool_executions WHERE execution_id = ? AND tenant_id = ? ORDER BY created_at ASC`)
    .all(req.params.executionId, req.auth!.tenantId);
  const approvals = db
    .prepare(`SELECT * FROM approvals WHERE execution_id = ? AND tenant_id = ?`)
    .all(req.params.executionId, req.auth!.tenantId);

  res.json({ execution, steps, toolCalls, approvals });
});

// Tenant Usage Endpoint
v1Routes.get('/v1/usage', requireAuth, requireScope('usage:read'), (req, res) => {
  const db = getDb();
  const tenantId = req.auth!.tenantId;
  const summary = db
    .prepare(
      `SELECT
         COUNT(*) AS total_events,
         COALESCE(SUM(input_tokens), 0) AS total_input_tokens,
         COALESCE(SUM(output_tokens), 0) AS total_output_tokens,
         COALESCE(SUM(cached_tokens), 0) AS total_cached_tokens,
         COALESCE(SUM(embedding_tokens), 0) AS total_embedding_tokens,
         COALESCE(SUM(model_calls), 0) AS total_model_calls,
         COALESCE(SUM(tool_calls), 0) AS total_tool_calls,
         COALESCE(SUM(COALESCE(estimated_cost_usd, 0)), 0) AS total_estimated_cost_usd
       FROM usage_ledger WHERE tenant_id = ?`
    )
    .get(tenantId);

  const ledger = db
    .prepare(`SELECT * FROM usage_ledger WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 100`)
    .all(tenantId);

  res.json({ tenantId, summary, ledger });
});

// Access-controlled Artifact Download (Generated XLSX/CSV reports)
v1Routes.get('/artifacts/:artifactId/download', requireAuth, (req, res) => {
  const row = getDb()
    .prepare(`SELECT * FROM artifacts WHERE id = ? AND tenant_id = ? LIMIT 1`)
    .get(req.params.artifactId, req.auth!.tenantId) as Record<string, unknown> | undefined;

  if (!row) {
    sendApiError(res, 404, 'ARTIFACT_NOT_FOUND', 'Generated artifact not found in authorized tenant scope.');
    return;
  }

  const buf = Buffer.from(String(row.content_base64), 'base64');
  res.setHeader('Content-Type', String(row.mime_type));
  res.setHeader('Content-Disposition', `attachment; filename="${String(row.filename).replace(/"/g, '')}"`);
  res.send(buf);
});

// Live OpenAPI Specification derived from actual v1 contracts
v1Routes.get('/v1/openapi.json', (req, res) => {
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  res.json({
    openapi: '3.1.0',
    info: {
      title: 'JARVIS Universal Adaptive AI Agent Platform API',
      version: '2.0.0',
      description: 'Versioned, multi-tenant REST and Streaming SSE API for JARVIS agents, executions, approvals, and usage.',
    },
    servers: [{ url: baseUrl }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Scoped JARVIS Server API Key (jrv_live_...) or Session Token',
        },
      },
    },
    security: [{ bearerAuth: [] }],
    paths: {
      '/api/v1/agents/{agent_id}/conversations': {
        post: {
          summary: 'Create a conversation with a specific agent',
          parameters: [{ name: 'agent_id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    channel: { type: 'string', example: 'api' },
                    external_user_id: { type: 'string', example: 'customer-001' },
                    metadata: { type: 'object' },
                  },
                },
              },
            },
          },
          responses: { '201': { description: 'Conversation created' } },
        },
      },
      '/api/v1/conversations/{conversation_id}/messages': {
        get: {
          summary: 'List messages and approvals for a conversation',
          parameters: [{ name: 'conversation_id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Messages list' } },
        },
        post: {
          summary: 'Send a message to an active conversation (JSON or SSE stream)',
          parameters: [{ name: 'conversation_id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['message'],
                  properties: {
                    message: { type: 'string' },
                    stream: { type: 'boolean', default: false },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'Agent response or SSE stream' } },
        },
      },
      '/api/v1/conversations/{conversation_id}': {
        get: {
          summary: 'Retrieve conversation metadata and messages',
          parameters: [{ name: 'conversation_id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Conversation details' } },
        },
      },
      '/api/v1/conversations/{conversation_id}/cancel': {
        post: {
          summary: 'Cancel an active streaming execution',
          parameters: [{ name: 'conversation_id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Cancellation result' } },
        },
      },
      '/api/v1/executions/{execution_id}/approve': {
        post: {
          summary: 'Approve a pending Level 3/4 tool execution and resume agent runtime',
          parameters: [{ name: 'execution_id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Resumed execution result' } },
        },
      },
      '/api/v1/executions/{execution_id}/reject': {
        post: {
          summary: 'Reject a pending tool execution',
          parameters: [{ name: 'execution_id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Rejected execution outcome' } },
        },
      },
      '/api/v1/executions/{execution_id}': {
        get: {
          summary: 'Inspect execution trace, steps, sanitized tool calls, and cost',
          parameters: [{ name: 'execution_id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Execution trace' } },
        },
      },
      '/api/v1/usage': {
        get: {
          summary: 'Retrieve tenant token usage and FinOps ledger',
          responses: { '200': { description: 'Usage summary and ledger' } },
        },
      },
      '/api/v1/health': {
        get: {
          summary: 'Service and database health check',
          responses: { '200': { description: 'Healthy' } },
        },
      },
    },
  });
});
