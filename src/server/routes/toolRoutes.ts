import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/database';
import { encryptSecret, maskSecret } from '../security/crypto';
import { parseCurlCommand } from '../tools/curlParser';
import { parseOpenApiSpec } from '../tools/openapiImporter';
import { executeToolSafely, mapToolRow } from '../tools/toolExecutor';
import { recordAuditLog, requireAuth, requireScope, sendApiError } from '../security/authMiddleware';

export const toolRoutes = Router();

const toolInputSchema = z.object({
  name: z.string().min(2).max(100),
  operationId: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[a-zA-Z0-9_]+$/),
  description: z.string().min(4).max(500),
  category: z.string().default('general'),
  toolType: z.enum(['http', 'builtin_report', 'demo_sandbox']).default('http'),
  mode: z.enum(['live_tool', 'knowledge_sync']).default('live_tool'),
  httpMethod: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET'),
  baseUrl: z.string().default(''),
  endpointPath: z.string().default('/'),
  pathParams: z.array(z.any()).default([]),
  queryParams: z.array(z.any()).default([]),
  headers: z.record(z.string(), z.string()).default({}),
  authType: z.enum(['none', 'api_key_header', 'api_key_query', 'bearer', 'basic', 'oauth2']).default('none'),
  authSecret: z.string().optional(),
  authConfig: z.record(z.string(), z.unknown()).default({}),
  requestFormat: z.enum(['json', 'form_urlencoded', 'multipart', 'xml']).default('json'),
  requestBodyTemplate: z.string().default(''),
  inputSchema: z.record(z.string(), z.unknown()).default({ type: 'object', properties: {}, required: [] }),
  timeoutMs: z.number().int().min(1000).max(60000).default(15000),
  retryCount: z.number().int().min(0).max(3).default(1),
  riskLevel: z.number().int().min(0).max(4).default(1),
  requiresApproval: z.boolean().default(false),
  allowedRoles: z.array(z.string()).default(['tenant_owner', 'tenant_admin', 'agent_builder', 'end_user']),
  allowPrivateNetwork: z.boolean().default(false),
  enabled: z.boolean().default(true),
});

toolRoutes.get('/tools', requireAuth, (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT t.*, c.masked_preview AS masked_secret
       FROM tools t
       LEFT JOIN encrypted_credentials c ON c.id = t.credential_id
       WHERE t.tenant_id = ? AND t.workspace_id = ?
       ORDER BY t.created_at DESC`
    )
    .all(req.auth!.tenantId, req.auth!.workspaceId);
  res.json({ tools: rows });
});

toolRoutes.post('/tools', requireAuth, requireScope('admin:manage'), (req, res) => {
  const parsed = toolInputSchema.safeParse(req.body);
  if (!parsed.success) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Invalid tool configuration.', false, parsed.error.flatten());
    return;
  }
  const d = parsed.data;
  const db = getDb();
  const tenantId = req.auth!.tenantId;
  const now = new Date().toISOString();
  const toolId = `tool-${crypto.randomUUID().slice(0, 12)}`;

  let credentialId: string | null = null;
  if (d.authSecret && d.authSecret.trim()) {
    const enc = encryptSecret(d.authSecret.trim());
    credentialId = `cred-${crypto.randomUUID().slice(0, 12)}`;
    db.prepare(
      `INSERT INTO encrypted_credentials (id, tenant_id, name, kind, ciphertext, iv, auth_tag, key_version, masked_preview, created_at, updated_at)
       VALUES (?, ?, ?, 'tool_auth', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      credentialId,
      tenantId,
      `${d.name} Auth`,
      enc.ciphertext,
      enc.iv,
      enc.authTag,
      enc.keyVersion,
      maskSecret(d.authSecret.trim()),
      now,
      now
    );
  }

  db.prepare(
    `INSERT INTO tools (
      id, tenant_id, workspace_id, name, operation_id, description, category, tool_type, mode,
      http_method, base_url, endpoint_path, path_params_json, query_params_json, headers_json,
      auth_type, credential_id, auth_config_json, request_format, request_body_template,
      input_schema_json, timeout_ms, retry_count, risk_level, requires_approval, allowed_roles_json,
      allow_private_network, enabled, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    toolId,
    tenantId,
    req.auth!.workspaceId,
    d.name,
    d.operationId,
    d.description,
    d.category,
    d.toolType,
    d.mode,
    d.httpMethod,
    d.baseUrl.trim(),
    d.endpointPath.trim(),
    JSON.stringify(d.pathParams),
    JSON.stringify(d.queryParams),
    JSON.stringify(d.headers),
    d.authType,
    credentialId,
    JSON.stringify(d.authConfig),
    d.requestFormat,
    d.requestBodyTemplate,
    JSON.stringify(d.inputSchema),
    d.timeoutMs,
    d.retryCount,
    d.riskLevel,
    d.requiresApproval || d.riskLevel >= 3 ? 1 : 0,
    JSON.stringify(d.allowedRoles),
    d.allowPrivateNetwork ? 1 : 0,
    d.enabled ? 1 : 0,
    now,
    now
  );

  recordAuditLog({
    tenantId,
    userId: req.auth!.userId,
    action: 'tool.created',
    resourceType: 'tool',
    resourceId: toolId,
    details: { name: d.name, operationId: d.operationId, riskLevel: d.riskLevel },
  });
  res.status(201).json({ id: toolId, name: d.name, operationId: d.operationId });
});

toolRoutes.put('/tools/:id', requireAuth, requireScope('admin:manage'), (req, res) => {
  const db = getDb();
  const tenantId = req.auth!.tenantId;
  const existing = db.prepare(`SELECT * FROM tools WHERE id = ? AND tenant_id = ?`).get(req.params.id, tenantId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    sendApiError(res, 404, 'TOOL_NOT_FOUND', 'Tool not found.');
    return;
  }

  const parsed = toolInputSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Invalid tool update.', false, parsed.error.flatten());
    return;
  }
  const d = parsed.data;
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE tools SET
       name = COALESCE(?, name),
       description = COALESCE(?, description),
       http_method = COALESCE(?, http_method),
       base_url = COALESCE(?, base_url),
       endpoint_path = COALESCE(?, endpoint_path),
       query_params_json = COALESCE(?, query_params_json),
       headers_json = COALESCE(?, headers_json),
       input_schema_json = COALESCE(?, input_schema_json),
       risk_level = COALESCE(?, risk_level),
       requires_approval = COALESCE(?, requires_approval),
       enabled = COALESCE(?, enabled),
       version = version + 1,
       updated_at = ?
     WHERE id = ? AND tenant_id = ?`
  ).run(
    d.name ?? null,
    d.description ?? null,
    d.httpMethod ?? null,
    d.baseUrl ?? null,
    d.endpointPath ?? null,
    d.queryParams ? JSON.stringify(d.queryParams) : null,
    d.headers ? JSON.stringify(d.headers) : null,
    d.inputSchema ? JSON.stringify(d.inputSchema) : null,
    d.riskLevel ?? null,
    d.requiresApproval !== undefined ? (d.requiresApproval ? 1 : 0) : null,
    d.enabled !== undefined ? (d.enabled ? 1 : 0) : null,
    now,
    req.params.id,
    tenantId
  );

  res.json({ ok: true });
});

toolRoutes.delete('/tools/:id', requireAuth, requireScope('admin:manage'), (req, res) => {
  getDb()
    .prepare(`DELETE FROM tools WHERE id = ? AND tenant_id = ?`)
    .run(req.params.id, req.auth!.tenantId);
  res.json({ ok: true });
});

toolRoutes.post('/tools/parse-curl', requireAuth, requireScope('admin:manage'), (req, res) => {
  try {
    const raw = String(req.body?.curlCommand || '');
    const parsed = parseCurlCommand(raw);
    res.json({ parsed });
  } catch (err) {
    sendApiError(res, 400, 'CURL_PARSE_ERROR', err instanceof Error ? err.message : 'Invalid cURL command.');
  }
});

toolRoutes.post('/tools/parse-openapi', requireAuth, requireScope('admin:manage'), (req, res) => {
  try {
    const specText = String(req.body?.specText || '');
    const parsed = parseOpenApiSpec(specText);
    res.json(parsed);
  } catch (err) {
    sendApiError(res, 400, 'OPENAPI_PARSE_ERROR', err instanceof Error ? err.message : 'Invalid OpenAPI spec.');
  }
});

toolRoutes.post('/tools/import-openapi', requireAuth, requireScope('admin:manage'), (req, res) => {
  const operations = Array.isArray(req.body?.operations) ? req.body.operations : [];
  if (operations.length === 0) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Select at least one operation to import.');
    return;
  }
  const db = getDb();
  const now = new Date().toISOString();
  const createdIds: string[] = [];

  for (const op of operations.slice(0, 25)) {
    const toolId = `tool-${crypto.randomUUID().slice(0, 12)}`;
    const riskLevel = Number(op.recommendedRiskLevel ?? (op.httpMethod === 'GET' ? 1 : 3));
    const requiresApproval = op.requiresApproval !== undefined ? Boolean(op.requiresApproval) : riskLevel >= 3;
    db.prepare(
      `INSERT INTO tools (
        id, tenant_id, workspace_id, name, operation_id, description, category, tool_type, mode,
        http_method, base_url, endpoint_path, path_params_json, query_params_json, input_schema_json,
        risk_level, requires_approval, enabled, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'openapi_import', 'http', 'live_tool', ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(
      toolId,
      req.auth!.tenantId,
      req.auth!.workspaceId,
      String(op.name || op.operationId),
      String(op.operationId).replace(/[^a-zA-Z0-9_]/g, '_'),
      String(op.description || ''),
      String(op.httpMethod || 'GET'),
      String(op.baseUrl || ''),
      String(op.endpointPath || '/'),
      JSON.stringify(op.pathParams || []),
      JSON.stringify(op.queryParams || []),
      JSON.stringify(op.inputSchema || { type: 'object', properties: {} }),
      riskLevel,
      requiresApproval ? 1 : 0,
      now,
      now
    );
    createdIds.push(toolId);
  }

  res.status(201).json({ createdCount: createdIds.length, createdIds });
});

toolRoutes.post('/tools/:id/test', requireAuth, requireScope('admin:manage'), async (req, res) => {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM tools WHERE id = ? AND tenant_id = ? LIMIT 1`)
    .get(req.params.id, req.auth!.tenantId) as Record<string, unknown> | undefined;

  if (!row) {
    sendApiError(res, 404, 'TOOL_NOT_FOUND', 'Tool not found.');
    return;
  }

  const tool = mapToolRow(row);
  const args = (req.body?.arguments || {}) as Record<string, unknown>;
  const confirmMutating = Boolean(req.body?.confirmMutating);

  if ((tool.httpMethod !== 'GET' || tool.riskLevel >= 3) && !confirmMutating && tool.toolType === 'http') {
    sendApiError(
      res,
      409,
      'MUTATING_TEST_CONFIRMATION_REQUIRED',
      `Tool "${tool.name}" (${tool.httpMethod}, Risk Level ${tool.riskLevel}) may modify external data. Pass confirmMutating=true to test live execution.`
    );
    return;
  }

  const outcome = await executeToolSafely(tool, args, {
    tenantId: req.auth!.tenantId,
    workspaceId: req.auth!.workspaceId,
    userId: req.auth!.userId,
    userRole: req.auth!.tenantRole,
    conversationId: 'tool-test-console',
    executionId: `test-${crypto.randomUUID().slice(0, 8)}`,
    approvedArgumentsHash: undefined,
    simulationMode: false,
  });

  // Bypass approval pause only if admin explicitly confirmed mutating test above
  if (outcome.status === 'approval_required' && confirmMutating && outcome.approvalProposal) {
    const approvedOutcome = await executeToolSafely(tool, args, {
      tenantId: req.auth!.tenantId,
      workspaceId: req.auth!.workspaceId,
      userId: req.auth!.userId,
      userRole: req.auth!.tenantRole,
      conversationId: 'tool-test-console',
      executionId: `test-${crypto.randomUUID().slice(0, 8)}`,
      approvedArgumentsHash: outcome.approvalProposal.argumentsHash,
    });
    res.json({
      outcome: approvedOutcome,
      maskedHeaders: Object.fromEntries(
        Object.entries(tool.headers).map(([k, v]) => [
          k,
          k.toLowerCase().includes('auth') || k.toLowerCase().includes('key') ? '••••••••' : v,
        ])
      ),
    });
    return;
  }

  res.json({
    outcome,
    maskedHeaders: Object.fromEntries(
      Object.entries(tool.headers).map(([k, v]) => [
        k,
        k.toLowerCase().includes('auth') || k.toLowerCase().includes('key') ? '••••••••' : v,
      ])
    ),
  });
});

toolRoutes.get('/tool-executions', requireAuth, (req, res) => {
  const rows = getDb()
    .prepare(`SELECT * FROM tool_executions WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 100`)
    .all(req.auth!.tenantId);
  res.json({ executions: rows });
});
