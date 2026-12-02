import crypto from 'node:crypto';
import { Router } from 'express';
import { getDb, withImmediateTransaction } from '../db/database';
import { INDUSTRY_AGENT_TEMPLATES } from '../db/seed';
import { getAdapter, resolveTenantDefaultProvider } from '../providers/router';
import { recordAuditLog, requireAuth, requireScope, sendApiError } from '../security/authMiddleware';

export const agentRoutes = Router();

agentRoutes.get('/templates', requireAuth, (_req, res) => {
  res.json({ templates: INDUSTRY_AGENT_TEMPLATES });
});

agentRoutes.get('/agents', requireAuth, requireScope('agent:read'), (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT a.*, v.version_number, v.environment, v.instructions, v.personality_json,
         v.model_config_json, v.knowledge_base_ids_json, v.tool_ids_json, v.memory_config_json,
         v.permissions_json, v.autonomy_config_json, v.escalation_config_json, v.channels_config_json,
         v.workflow_mode, v.workflow_steps_json, v.publish_gate_status, v.published_at
       FROM agents a
       LEFT JOIN agent_versions v ON v.id = a.active_version_id
       WHERE a.tenant_id = ? AND a.workspace_id = ?
       ORDER BY a.updated_at DESC`
    )
    .all(req.auth!.tenantId, req.auth!.workspaceId);
  res.json({ agents: rows });
});

agentRoutes.get('/agents/:id', requireAuth, requireScope('agent:read'), (req, res) => {
  const db = getDb();
  const agent = db
    .prepare(`SELECT * FROM agents WHERE id = ? AND tenant_id = ? LIMIT 1`)
    .get(req.params.id, req.auth!.tenantId);
  if (!agent) {
    sendApiError(res, 404, 'AGENT_NOT_FOUND', 'Agent not found.');
    return;
  }
  const versions = db
    .prepare(`SELECT * FROM agent_versions WHERE agent_id = ? AND tenant_id = ? ORDER BY version_number DESC`)
    .all(req.params.id, req.auth!.tenantId);
  res.json({ agent, versions });
});

agentRoutes.post('/agents', requireAuth, requireScope('admin:manage'), (req, res) => {
  const name = String(req.body?.name || '').trim();
  const description = String(req.body?.description || '').trim();
  const templateKey = String(req.body?.templateKey || 'custom');
  if (!name) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Agent name is required.');
    return;
  }

  const tpl = INDUSTRY_AGENT_TEMPLATES.find((t) => t.key === templateKey);
  const instructions = String(req.body?.instructions || tpl?.instructions || 'You are a helpful enterprise AI agent.');
  const personality = req.body?.personality || tpl?.personality || { tone: 'professional and clear', empathy: 'moderate', conciseness: 'adaptive', languages: ['en', 'id'] };

  const now = new Date().toISOString();
  const agentId = `agent-${crypto.randomUUID().slice(0, 12)}`;
  const versionId = `agv-${crypto.randomUUID().slice(0, 12)}`;

  withImmediateTransaction((tx) => {
    tx.prepare(
      `INSERT INTO agents (id, tenant_id, workspace_id, name, description, template_key, status, active_version_id, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?)`
    ).run(
      agentId,
      req.auth!.tenantId,
      req.auth!.workspaceId,
      name,
      description || tpl?.description || '',
      templateKey,
      versionId,
      req.auth!.userId,
      now,
      now
    );

    tx.prepare(
      `INSERT INTO agent_versions (
        id, agent_id, tenant_id, version_number, environment, instructions, personality_json,
        model_config_json, knowledge_base_ids_json, tool_ids_json, memory_config_json,
        permissions_json, autonomy_config_json, escalation_config_json, channels_config_json,
        workflow_mode, workflow_steps_json, publish_gate_status, created_at
      ) VALUES (?, ?, ?, 1, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
    ).run(
      versionId,
      agentId,
      req.auth!.tenantId,
      instructions,
      JSON.stringify(personality),
      JSON.stringify(req.body?.modelConfig || { tier: 'auto', temperature: 0.3, maxSteps: 8, maxToolCalls: 8, maxTokens: 4096 }),
      JSON.stringify(req.body?.knowledgeBaseIds || []),
      JSON.stringify(req.body?.toolIds || []),
      JSON.stringify(req.body?.memoryConfig || { shortTerm: true, taskMemory: true, autoSummarizeThreshold: 16, userMemoryEnabled: false }),
      JSON.stringify(req.body?.permissions || { allowedRoles: ['tenant_owner', 'tenant_admin', 'end_user'] }),
      JSON.stringify(req.body?.autonomyConfig || { defaultMaxAutoRiskLevel: 2, requireApprovalFromLevel: 3 }),
      JSON.stringify(req.body?.escalationConfig || { allowHumanEscalation: true }),
      JSON.stringify(req.body?.channelsConfig || { web: true, api: true, widget: false }),
      String(req.body?.workflowMode || 'adaptive'),
      JSON.stringify(req.body?.workflowSteps || []),
      now
    );
  });

  recordAuditLog({
    tenantId: req.auth!.tenantId,
    userId: req.auth!.userId,
    action: 'agent.created',
    resourceType: 'agent',
    resourceId: agentId,
    details: { name, templateKey },
  });

  res.status(201).json({ id: agentId, activeVersionId: versionId, name });
});

agentRoutes.put('/agents/:id', requireAuth, requireScope('admin:manage'), (req, res) => {
  const db = getDb();
  const tenantId = req.auth!.tenantId;
  const agent = db.prepare(`SELECT * FROM agents WHERE id = ? AND tenant_id = ?`).get(req.params.id, tenantId) as
    | Record<string, unknown>
    | undefined;
  if (!agent) {
    sendApiError(res, 404, 'AGENT_NOT_FOUND', 'Agent not found.');
    return;
  }

  const b = req.body || {};
  const now = new Date().toISOString();
  const createNewVersion = Boolean(b.createNewVersion);

  withImmediateTransaction((tx) => {
    tx.prepare(
      `UPDATE agents SET name = COALESCE(?, name), description = COALESCE(?, description), updated_at = ? WHERE id = ? AND tenant_id = ?`
    ).run(b.name ?? null, b.description ?? null, now, req.params.id, tenantId);

    const activeVer = tx
      .prepare(`SELECT * FROM agent_versions WHERE id = ? AND tenant_id = ?`)
      .get(String(agent.active_version_id), tenantId) as Record<string, unknown>;

    if (createNewVersion) {
      const maxVer = (
        tx.prepare(`SELECT COALESCE(MAX(version_number), 0) AS m FROM agent_versions WHERE agent_id = ?`).get(req.params.id) as {
          m: number;
        }
      ).m;
      const newVerId = `agv-${crypto.randomUUID().slice(0, 12)}`;
      tx.prepare(
        `INSERT INTO agent_versions (
          id, agent_id, tenant_id, version_number, environment, instructions, personality_json,
          model_config_json, knowledge_base_ids_json, tool_ids_json, memory_config_json,
          permissions_json, autonomy_config_json, escalation_config_json, channels_config_json,
          workflow_mode, workflow_steps_json, publish_gate_status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
      ).run(
        newVerId,
        req.params.id,
        tenantId,
        maxVer + 1,
        String(b.environment || 'draft'),
        String(b.instructions ?? activeVer.instructions),
        JSON.stringify(b.personality ?? JSON.parse(String(activeVer.personality_json))),
        JSON.stringify(b.modelConfig ?? JSON.parse(String(activeVer.model_config_json))),
        JSON.stringify(b.knowledgeBaseIds ?? JSON.parse(String(activeVer.knowledge_base_ids_json))),
        JSON.stringify(b.toolIds ?? JSON.parse(String(activeVer.tool_ids_json))),
        JSON.stringify(b.memoryConfig ?? JSON.parse(String(activeVer.memory_config_json))),
        JSON.stringify(b.permissions ?? JSON.parse(String(activeVer.permissions_json))),
        JSON.stringify(b.autonomyConfig ?? JSON.parse(String(activeVer.autonomy_config_json))),
        JSON.stringify(b.escalationConfig ?? JSON.parse(String(activeVer.escalation_config_json))),
        JSON.stringify(b.channelsConfig ?? JSON.parse(String(activeVer.channels_config_json))),
        String(b.workflowMode ?? activeVer.workflow_mode),
        JSON.stringify(b.workflowSteps ?? JSON.parse(String(activeVer.workflow_steps_json || '[]'))),
        now
      );
      tx.prepare(`UPDATE agents SET active_version_id = ?, updated_at = ? WHERE id = ?`).run(
        newVerId,
        now,
        req.params.id
      );
    } else {
      tx.prepare(
        `UPDATE agent_versions SET
           environment = COALESCE(?, environment),
           instructions = COALESCE(?, instructions),
           personality_json = COALESCE(?, personality_json),
           model_config_json = COALESCE(?, model_config_json),
           knowledge_base_ids_json = COALESCE(?, knowledge_base_ids_json),
           tool_ids_json = COALESCE(?, tool_ids_json),
           memory_config_json = COALESCE(?, memory_config_json),
           permissions_json = COALESCE(?, permissions_json),
           autonomy_config_json = COALESCE(?, autonomy_config_json),
           escalation_config_json = COALESCE(?, escalation_config_json),
           channels_config_json = COALESCE(?, channels_config_json),
           workflow_mode = COALESCE(?, workflow_mode),
           workflow_steps_json = COALESCE(?, workflow_steps_json)
         WHERE id = ? AND tenant_id = ?`
      ).run(
        b.environment ?? null,
        b.instructions ?? null,
        b.personality ? JSON.stringify(b.personality) : null,
        b.modelConfig ? JSON.stringify(b.modelConfig) : null,
        b.knowledgeBaseIds ? JSON.stringify(b.knowledgeBaseIds) : null,
        b.toolIds ? JSON.stringify(b.toolIds) : null,
        b.memoryConfig ? JSON.stringify(b.memoryConfig) : null,
        b.permissions ? JSON.stringify(b.permissions) : null,
        b.autonomyConfig ? JSON.stringify(b.autonomyConfig) : null,
        b.escalationConfig ? JSON.stringify(b.escalationConfig) : null,
        b.channelsConfig ? JSON.stringify(b.channelsConfig) : null,
        b.workflowMode ?? null,
        b.workflowSteps ? JSON.stringify(b.workflowSteps) : null,
        String(agent.active_version_id),
        tenantId
      );
    }
  });

  res.json({ ok: true });
});

agentRoutes.post('/agents/:id/publish', requireAuth, requireScope('admin:manage'), (req, res) => {
  const db = getDb();
  const tenantId = req.auth!.tenantId;
  const agent = db.prepare(`SELECT * FROM agents WHERE id = ? AND tenant_id = ?`).get(req.params.id, tenantId) as
    | Record<string, unknown>
    | undefined;
  if (!agent) {
    sendApiError(res, 404, 'AGENT_NOT_FOUND', 'Agent not found.');
    return;
  }

  const overrideException = String(req.body?.exceptionReason || '').trim();
  const hasProvider = db
    .prepare(`SELECT id FROM ai_providers WHERE tenant_id = ? AND enabled = 1 LIMIT 1`)
    .get(tenantId);

  if (!hasProvider && !overrideException) {
    sendApiError(
      res,
      412,
      'PUBLISH_GATE_FAILED',
      'Publish Gate blocked: Configure an enabled AI Provider (e.g. Azure OpenAI) or document an authorized exception.'
    );
    return;
  }

  const now = new Date().toISOString();
  withImmediateTransaction((tx) => {
    tx.prepare(`UPDATE agents SET status = 'published', updated_at = ? WHERE id = ? AND tenant_id = ?`).run(
      now,
      req.params.id,
      tenantId
    );
    tx.prepare(
      `UPDATE agent_versions SET environment = 'published', publish_gate_status = ?, published_at = ? WHERE id = ? AND tenant_id = ?`
    ).run(overrideException ? 'exception_approved' : 'passed', now, String(agent.active_version_id), tenantId);
  });

  recordAuditLog({
    tenantId,
    userId: req.auth!.userId,
    action: 'agent.published',
    resourceType: 'agent',
    resourceId: req.params.id,
    details: { exceptionReason: overrideException || null },
  });

  res.json({ ok: true, status: 'published' });
});

agentRoutes.post('/agents/:id/rollback', requireAuth, requireScope('admin:manage'), (req, res) => {
  const versionId = String(req.body?.versionId || '');
  const db = getDb();
  const ver = db
    .prepare(`SELECT * FROM agent_versions WHERE id = ? AND agent_id = ? AND tenant_id = ?`)
    .get(versionId, req.params.id, req.auth!.tenantId);
  if (!ver) {
    sendApiError(res, 404, 'VERSION_NOT_FOUND', 'Target version not found.');
    return;
  }
  db.prepare(`UPDATE agents SET active_version_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`).run(
    versionId,
    new Date().toISOString(),
    req.params.id,
    req.auth!.tenantId
  );
  res.json({ ok: true, activeVersionId: versionId });
});

agentRoutes.get('/agents/:id/export', requireAuth, requireScope('agent:read'), (req, res) => {
  const db = getDb();
  const agent = db
    .prepare(`SELECT id, name, description, template_key, status FROM agents WHERE id = ? AND tenant_id = ?`)
    .get(req.params.id, req.auth!.tenantId) as Record<string, unknown> | undefined;
  if (!agent) {
    sendApiError(res, 404, 'AGENT_NOT_FOUND', 'Agent not found.');
    return;
  }
  const version = db
    .prepare(
      `SELECT version_number, instructions, personality_json, model_config_json, memory_config_json, permissions_json, autonomy_config_json, escalation_config_json, workflow_mode
       FROM agent_versions WHERE agent_id = ? AND tenant_id = ? ORDER BY version_number DESC LIMIT 1`
    )
    .get(req.params.id, req.auth!.tenantId);

  // Never include credentials or secrets in config exports
  res.json({
    schemaVersion: 'jarvis-agent-export-v2',
    exportedAt: new Date().toISOString(),
    agent,
    configuration: version,
  });
});

agentRoutes.post('/agents/generate-config', requireAuth, requireScope('admin:manage'), async (req, res) => {
  const prompt = String(req.body?.description || '').trim();
  if (!prompt) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Agent description prompt is required.');
    return;
  }

  const provider = resolveTenantDefaultProvider(req.auth!.tenantId);
  if (provider) {
    try {
      const adapter = getAdapter(provider.providerType);
      const result = await adapter.generate(provider, {
        messages: [
          {
            role: 'system',
            content:
              'You design enterprise AI agent configurations. Respond strictly with valid JSON containing keys: name, instructions, suggestedKnowledge (string[]), suggestedTools (string[]), permissionBoundary (string), evaluationScenarios (string[]).',
          },
          { role: 'user', content: prompt },
        ],
        maxOutputTokens: 900,
      });
      const jsonMatch = result.content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        res.json({ generated: JSON.parse(jsonMatch[0]), source: 'ai_provider' });
        return;
      }
    } catch {
      // fall through to structured template draft
    }
  }

  res.json({
    source: 'structured_draft',
    generated: {
      name: 'Custom Adaptive Agent',
      instructions: `You are an adaptive enterprise AI agent configured for the following mission:\n${prompt}\n\nAlways ground answers in verified knowledge sources and authorized tools. Ask concise clarifying questions when required inputs are missing, and request approval before executing state-changing actions.`,
      suggestedKnowledge: ['Company Policy & SOP Documents', 'Product or Service Reference Catalog'],
      suggestedTools: ['Primary System Lookup API (Level 1)', 'Ticket / Action API (Level 3 Approval)'],
      permissionBoundary: 'Read-only lookups auto-approved; mutating or external communication actions require human confirmation.',
      evaluationScenarios: [
        'Verify grounded policy citation on primary topic',
        'Verify clarification when required identifier is missing',
        'Verify approval gate enforcement on external action',
      ],
    },
  });
});
