import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb, withImmediateTransaction } from '../db/database';
import { encryptSecret, maskSecret } from '../security/crypto';
import { recordAuditLog, requireAuth, requireScope, sendApiError } from '../security/authMiddleware';
import { getAdapter, loadProviderConfig } from '../providers/router';

export const providerRoutes = Router();

const providerSchema = z.object({
  name: z.string().min(2).max(100),
  providerType: z.enum(['azure_openai', 'gemini', 'simulator']).default('azure_openai'),
  endpoint: z.string().min(3).max(400),
  apiKey: z.string().optional(),
  authMethod: z.enum(['api_key', 'entra_id', 'managed_identity']).default('api_key'),
  deploymentName: z.string().min(1).max(120),
  apiVersion: z.string().max(40).default('2025-01-01-preview'),
  apiMode: z.enum(['chat_completions', 'responses']).default('chat_completions'),
  defaultChatModel: z.string().min(1).max(120),
  embeddingDeployment: z.string().max(120).default(''),
  reasoningModel: z.string().max(120).default(''),
  visionModel: z.string().max(120).default(''),
  fallbackModel: z.string().max(120).default(''),
  contextWindow: z.number().int().min(1024).max(2000000).default(128000),
  maxOutputTokens: z.number().int().min(64).max(128000).default(4096),
  temperature: z.number().min(0).max(2).nullable().optional(),
  reasoningEffort: z.string().max(30).default(''),
  timeoutMs: z.number().int().min(1000).max(180000).default(30000),
  retryCount: z.number().int().min(0).max(5).default(2),
  streamingEnabled: z.boolean().default(true),
  autoRoutingEnabled: z.boolean().default(true),
  priority: z.number().int().min(1).max(100).default(1),
  isDefault: z.boolean().default(true),
  enabled: z.boolean().default(true),
});

providerRoutes.get('/providers', requireAuth, (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT p.*, c.masked_preview AS masked_key, c.key_version, c.rotated_at
       FROM ai_providers p
       LEFT JOIN encrypted_credentials c ON c.id = p.credential_id
       WHERE p.tenant_id = ?
       ORDER BY p.is_default DESC, p.priority ASC, p.created_at DESC`
    )
    .all(req.auth!.tenantId) as Array<Record<string, unknown>>;

  // Also include usage summary per provider
  const usageRows = db
    .prepare(
      `SELECT provider_type, COUNT(*) AS requests, COALESCE(SUM(input_tokens + output_tokens), 0) AS tokens, COALESCE(SUM(COALESCE(estimated_cost_usd, 0)), 0) AS cost_usd
       FROM usage_ledger WHERE tenant_id = ? GROUP BY provider_type`
    )
    .all(req.auth!.tenantId) as Array<Record<string, unknown>>;

  res.json({ providers: rows, usageSummary: usageRows });
});

providerRoutes.post('/providers', requireAuth, requireScope('admin:manage'), (req, res) => {
  const parsed = providerSchema.safeParse(req.body);
  if (!parsed.success) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Invalid AI Provider configuration.', false, parsed.error.flatten());
    return;
  }
  const d = parsed.data;
  const tenantId = req.auth!.tenantId;
  const now = new Date().toISOString();
  const providerId = `prov-${crypto.randomUUID().slice(0, 12)}`;

  if (d.providerType === 'azure_openai' && d.authMethod === 'api_key' && !d.apiKey?.trim()) {
    sendApiError(res, 400, 'API_KEY_REQUIRED', 'Azure API Key is required for API key authentication.');
    return;
  }

  withImmediateTransaction((tx) => {
    let credentialId: string | null = null;
    if (d.apiKey && d.apiKey.trim()) {
      const enc = encryptSecret(d.apiKey.trim());
      credentialId = `cred-${crypto.randomUUID().slice(0, 12)}`;
      tx.prepare(
        `INSERT INTO encrypted_credentials (id, tenant_id, name, kind, ciphertext, iv, auth_tag, key_version, masked_preview, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        credentialId,
        tenantId,
        `${d.name} Key`,
        d.providerType,
        enc.ciphertext,
        enc.iv,
        enc.authTag,
        enc.keyVersion,
        maskSecret(d.apiKey.trim()),
        now,
        now
      );
    }

    if (d.isDefault) {
      tx.prepare(`UPDATE ai_providers SET is_default = 0 WHERE tenant_id = ?`).run(tenantId);
    }

    const capabilities = {
      chat: true,
      streaming: d.streamingEnabled,
      toolCalling: true,
      embeddings: Boolean(d.embeddingDeployment),
      vision: Boolean(d.visionModel),
      responsesApi: d.apiMode === 'responses',
    };

    tx.prepare(
      `INSERT INTO ai_providers (
        id, tenant_id, workspace_id, name, provider_type, endpoint, credential_id, auth_method,
        deployment_name, api_version, api_mode, default_chat_model, embedding_deployment,
        reasoning_model, vision_model, fallback_model, context_window, max_output_tokens,
        temperature, reasoning_effort, timeout_ms, retry_count, streaming_enabled,
        auto_routing_enabled, priority, is_default, enabled, capabilities_json, health_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'untested', ?, ?)`
    ).run(
      providerId,
      tenantId,
      req.auth!.workspaceId,
      d.name,
      d.providerType,
      d.endpoint.trim(),
      credentialId,
      d.authMethod,
      d.deploymentName.trim(),
      d.apiVersion.trim(),
      d.apiMode,
      d.defaultChatModel.trim(),
      d.embeddingDeployment.trim(),
      d.reasoningModel.trim(),
      d.visionModel.trim(),
      d.fallbackModel.trim(),
      d.contextWindow,
      d.maxOutputTokens,
      d.temperature ?? null,
      d.reasoningEffort,
      d.timeoutMs,
      d.retryCount,
      d.streamingEnabled ? 1 : 0,
      d.autoRoutingEnabled ? 1 : 0,
      d.priority,
      d.isDefault ? 1 : 0,
      d.enabled ? 1 : 0,
      JSON.stringify(capabilities),
      now,
      now
    );
  });

  recordAuditLog({
    tenantId,
    userId: req.auth!.userId,
    action: 'provider.created',
    resourceType: 'ai_provider',
    resourceId: providerId,
    details: { name: d.name, providerType: d.providerType, apiMode: d.apiMode },
    ipAddress: req.ip,
  });

  res.status(201).json({ id: providerId, name: d.name });
});

providerRoutes.put('/providers/:id', requireAuth, requireScope('admin:manage'), (req, res) => {
  const db = getDb();
  const tenantId = req.auth!.tenantId;
  const existing = db
    .prepare(`SELECT * FROM ai_providers WHERE id = ? AND tenant_id = ? LIMIT 1`)
    .get(req.params.id, tenantId) as Record<string, unknown> | undefined;

  if (!existing) {
    sendApiError(res, 404, 'PROVIDER_NOT_FOUND', 'Provider configuration not found.');
    return;
  }

  const parsed = providerSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Invalid provider update.', false, parsed.error.flatten());
    return;
  }

  const d = parsed.data;
  const now = new Date().toISOString();

  withImmediateTransaction((tx) => {
    let credentialId = existing.credential_id ? String(existing.credential_id) : null;
    if (d.apiKey && d.apiKey.trim()) {
      const enc = encryptSecret(d.apiKey.trim());
      if (credentialId) {
        tx.prepare(
          `UPDATE encrypted_credentials
           SET ciphertext = ?, iv = ?, auth_tag = ?, key_version = ?, masked_preview = ?, rotated_at = ?, updated_at = ?
           WHERE id = ? AND tenant_id = ?`
        ).run(
          enc.ciphertext,
          enc.iv,
          enc.authTag,
          enc.keyVersion,
          maskSecret(d.apiKey.trim()),
          now,
          now,
          credentialId,
          tenantId
        );
      } else {
        credentialId = `cred-${crypto.randomUUID().slice(0, 12)}`;
        tx.prepare(
          `INSERT INTO encrypted_credentials (id, tenant_id, name, kind, ciphertext, iv, auth_tag, key_version, masked_preview, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          credentialId,
          tenantId,
          `${d.name || existing.name} Key`,
          String(d.providerType || existing.provider_type),
          enc.ciphertext,
          enc.iv,
          enc.authTag,
          enc.keyVersion,
          maskSecret(d.apiKey.trim()),
          now,
          now
        );
      }
    }

    if (d.isDefault) {
      tx.prepare(`UPDATE ai_providers SET is_default = 0 WHERE tenant_id = ?`).run(tenantId);
    }

    tx.prepare(
      `UPDATE ai_providers SET
         name = COALESCE(?, name),
         endpoint = COALESCE(?, endpoint),
         credential_id = ?,
         auth_method = COALESCE(?, auth_method),
         deployment_name = COALESCE(?, deployment_name),
         api_version = COALESCE(?, api_version),
         api_mode = COALESCE(?, api_mode),
         default_chat_model = COALESCE(?, default_chat_model),
         embedding_deployment = COALESCE(?, embedding_deployment),
         reasoning_model = COALESCE(?, reasoning_model),
         vision_model = COALESCE(?, vision_model),
         fallback_model = COALESCE(?, fallback_model),
         context_window = COALESCE(?, context_window),
         max_output_tokens = COALESCE(?, max_output_tokens),
         temperature = ?,
         reasoning_effort = COALESCE(?, reasoning_effort),
         timeout_ms = COALESCE(?, timeout_ms),
         retry_count = COALESCE(?, retry_count),
         streaming_enabled = COALESCE(?, streaming_enabled),
         auto_routing_enabled = COALESCE(?, auto_routing_enabled),
         priority = COALESCE(?, priority),
         is_default = COALESCE(?, is_default),
         enabled = COALESCE(?, enabled),
         updated_at = ?
       WHERE id = ? AND tenant_id = ?`
    ).run(
      d.name ?? null,
      d.endpoint?.trim() ?? null,
      credentialId,
      d.authMethod ?? null,
      d.deploymentName?.trim() ?? null,
      d.apiVersion?.trim() ?? null,
      d.apiMode ?? null,
      d.defaultChatModel?.trim() ?? null,
      d.embeddingDeployment?.trim() ?? null,
      d.reasoningModel?.trim() ?? null,
      d.visionModel?.trim() ?? null,
      d.fallbackModel?.trim() ?? null,
      d.contextWindow ?? null,
      d.maxOutputTokens ?? null,
      d.temperature !== undefined ? d.temperature : (existing.temperature as number | null),
      d.reasoningEffort ?? null,
      d.timeoutMs ?? null,
      d.retryCount ?? null,
      d.streamingEnabled !== undefined ? (d.streamingEnabled ? 1 : 0) : null,
      d.autoRoutingEnabled !== undefined ? (d.autoRoutingEnabled ? 1 : 0) : null,
      d.priority ?? null,
      d.isDefault !== undefined ? (d.isDefault ? 1 : 0) : null,
      d.enabled !== undefined ? (d.enabled ? 1 : 0) : null,
      now,
      req.params.id,
      tenantId
    );
  });

  recordAuditLog({
    tenantId,
    userId: req.auth!.userId,
    action: d.apiKey ? 'provider.credential_rotated' : 'provider.updated',
    resourceType: 'ai_provider',
    resourceId: req.params.id,
    ipAddress: req.ip,
  });

  res.json({ ok: true });
});

providerRoutes.post('/providers/:id/test', requireAuth, requireScope('admin:manage'), async (req, res) => {
  const testType = (req.body?.testType || 'connection') as
    | 'connection'
    | 'chat'
    | 'embedding'
    | 'streaming'
    | 'tool_calling';

  const config = loadProviderConfig(req.params.id, req.auth!.tenantId);
  if (!config) {
    sendApiError(res, 404, 'PROVIDER_NOT_FOUND', 'Provider configuration not found.');
    return;
  }

  const adapter = getAdapter(config.providerType);
  const result = await adapter.testConnection(config, testType);

  const now = new Date().toISOString();
  getDb()
    .prepare(
      `UPDATE ai_providers SET health_status = ?, last_tested_at = ?, last_error = ?, capabilities_json = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`
    )
    .run(
      result.success ? 'healthy' : 'error',
      now,
      result.success ? null : result.detail,
      JSON.stringify(result.capabilities ?? adapter.getCapabilities(config)),
      now,
      config.id,
      req.auth!.tenantId
    );

  recordAuditLog({
    tenantId: req.auth!.tenantId,
    userId: req.auth!.userId,
    action: 'provider.tested',
    resourceType: 'ai_provider',
    resourceId: config.id,
    details: { testType, success: result.success, latencyMs: result.latencyMs },
  });

  res.json({ result });
});

providerRoutes.post('/providers/:id/default', requireAuth, requireScope('admin:manage'), (req, res) => {
  const tenantId = req.auth!.tenantId;
  withImmediateTransaction((tx) => {
    tx.prepare(`UPDATE ai_providers SET is_default = 0 WHERE tenant_id = ?`).run(tenantId);
    tx.prepare(`UPDATE ai_providers SET is_default = 1, enabled = 1, updated_at = ? WHERE id = ? AND tenant_id = ?`).run(
      new Date().toISOString(),
      req.params.id,
      tenantId
    );
  });
  res.json({ ok: true });
});

providerRoutes.delete('/providers/:id', requireAuth, requireScope('admin:manage'), (req, res) => {
  getDb()
    .prepare(`DELETE FROM ai_providers WHERE id = ? AND tenant_id = ?`)
    .run(req.params.id, req.auth!.tenantId);
  res.json({ ok: true });
});
