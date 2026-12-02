import crypto from 'node:crypto';
import { Router } from 'express';
import { getDb, withImmediateTransaction } from '../db/database';
import {
  chunkProseDocument,
  fetchAndParseUrl,
  parseUploadedBuffer,
} from '../knowledge/parsers';
import { retrieveKnowledgeForAgent } from '../knowledge/retrieval';
import { getAdapter, resolveTenantDefaultProvider } from '../providers/router';
import { validateExternalUrl } from '../security/ssrf';
import { recordAuditLog, requireAuth, requireScope, sendApiError } from '../security/authMiddleware';

export const knowledgeRoutes = Router();

knowledgeRoutes.get('/knowledge-bases', requireAuth, requireScope('knowledge:read'), (req, res) => {
  const db = getDb();
  const kbs = db
    .prepare(
      `SELECT kb.*,
         (SELECT COUNT(*) FROM knowledge_sources ks WHERE ks.knowledge_base_id = kb.id) AS source_count,
         (SELECT COUNT(*) FROM document_chunks dc WHERE dc.knowledge_base_id = kb.id) AS chunk_count
       FROM knowledge_bases kb
       WHERE kb.tenant_id = ? AND kb.workspace_id = ?
       ORDER BY kb.created_at DESC`
    )
    .all(req.auth!.tenantId, req.auth!.workspaceId);
  res.json({ knowledgeBases: kbs });
});

knowledgeRoutes.post('/knowledge-bases', requireAuth, requireScope('knowledge:write'), (req, res) => {
  const name = String(req.body?.name || '').trim();
  const description = String(req.body?.description || '').trim();
  const accessRoles = Array.isArray(req.body?.accessRoles)
    ? req.body.accessRoles
    : ['tenant_owner', 'tenant_admin', 'agent_builder', 'end_user'];
  if (!name) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Knowledge base name is required.');
    return;
  }
  const id = `kb-${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO knowledge_bases (id, tenant_id, workspace_id, name, description, access_roles_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(id, req.auth!.tenantId, req.auth!.workspaceId, name, description, JSON.stringify(accessRoles), now, now);

  recordAuditLog({
    tenantId: req.auth!.tenantId,
    userId: req.auth!.userId,
    action: 'knowledge_base.created',
    resourceType: 'knowledge_base',
    resourceId: id,
    details: { name },
  });
  res.status(201).json({ id, name, description });
});

knowledgeRoutes.delete('/knowledge-bases/:id', requireAuth, requireScope('knowledge:write'), (req, res) => {
  getDb()
    .prepare(`DELETE FROM knowledge_bases WHERE id = ? AND tenant_id = ?`)
    .run(req.params.id, req.auth!.tenantId);
  res.json({ ok: true });
});

knowledgeRoutes.get('/knowledge-bases/:id/sources', requireAuth, requireScope('knowledge:read'), (req, res) => {
  const db = getDb();
  const sources = db
    .prepare(
      `SELECT * FROM knowledge_sources WHERE knowledge_base_id = ? AND tenant_id = ? ORDER BY updated_at DESC`
    )
    .all(req.params.id, req.auth!.tenantId);
  const jobs = db
    .prepare(
      `SELECT * FROM ingestion_jobs WHERE knowledge_base_id = ? AND tenant_id = ? ORDER BY created_at DESC LIMIT 25`
    )
    .all(req.params.id, req.auth!.tenantId);
  res.json({ sources, jobs });
});

async function indexParsedSource(params: {
  tenantId: string;
  knowledgeBaseId: string;
  title: string;
  sourceType: string;
  authorityLevel: string;
  sourceUrl?: string;
  rawPreview: string;
  chunks: Array<{ chunkIndex: number; section: string; pageOrRow: string; content: string; metadata: Record<string, unknown> }>;
}): Promise<{ sourceId: string; chunkCount: number; embeddedCount: number }> {
  const db = getDb();
  const now = new Date().toISOString();
  const sourceId = `ks-${crypto.randomUUID().slice(0, 12)}`;
  const jobId = `job-${crypto.randomUUID().slice(0, 12)}`;

  // Try generating embeddings if an Azure OpenAI embedding deployment is configured
  let embeddings: number[][] | null = null;
  const provider = resolveTenantDefaultProvider(params.tenantId);
  if (provider && provider.providerType === 'azure_openai' && provider.embeddingDeployment && params.chunks.length > 0) {
    try {
      const adapter = getAdapter(provider.providerType);
      const batchTexts = params.chunks.slice(0, 64).map((c) => `${c.section}\n${c.content}`.slice(0, 4000));
      const embRes = await adapter.embed(provider, batchTexts);
      embeddings = embRes.embeddings;
    } catch {
      embeddings = null;
    }
  }

  const embeddedCount = embeddings ? Math.min(embeddings.length, params.chunks.length) : 0;

  withImmediateTransaction((tx) => {
    tx.prepare(
      `INSERT INTO knowledge_sources (
        id, tenant_id, knowledge_base_id, title, source_type, authority_level, version, status,
        source_url, raw_preview, chunk_count, embedded_count, last_synced_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1, 'published', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      sourceId,
      params.tenantId,
      params.knowledgeBaseId,
      params.title,
      params.sourceType,
      params.authorityLevel,
      params.sourceUrl ?? null,
      params.rawPreview,
      params.chunks.length,
      embeddedCount,
      now,
      now,
      now
    );

    const chunkStmt = tx.prepare(
      `INSERT INTO document_chunks (
        id, tenant_id, knowledge_base_id, source_id, version, chunk_index, section,
        page_or_row, content, metadata_json, embedding_json, token_count, created_at
      ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    params.chunks.forEach((ch, idx) => {
      const embJson = embeddings && embeddings[idx] ? JSON.stringify(embeddings[idx]) : null;
      chunkStmt.run(
        `chk-${crypto.randomUUID().slice(0, 12)}`,
        params.tenantId,
        params.knowledgeBaseId,
        sourceId,
        ch.chunkIndex,
        ch.section,
        ch.pageOrRow,
        ch.content,
        JSON.stringify(ch.metadata),
        embJson,
        Math.ceil(ch.content.length / 4),
        now
      );
    });

    tx.prepare(
      `INSERT INTO ingestion_jobs (id, tenant_id, knowledge_base_id, source_id, status, stage, records_processed, created_at, completed_at)
       VALUES (?, ?, ?, ?, 'completed', 'indexed', ?, ?, ?)`
    ).run(jobId, params.tenantId, params.knowledgeBaseId, sourceId, params.chunks.length, now, now);
  });

  return { sourceId, chunkCount: params.chunks.length, embeddedCount };
}

knowledgeRoutes.post('/knowledge-bases/:id/upload', requireAuth, requireScope('knowledge:write'), async (req, res) => {
  const kb = getDb()
    .prepare(`SELECT id FROM knowledge_bases WHERE id = ? AND tenant_id = ?`)
    .get(req.params.id, req.auth!.tenantId);
  if (!kb) {
    sendApiError(res, 404, 'KB_NOT_FOUND', 'Knowledge base not found.');
    return;
  }

  const filename = String(req.body?.filename || 'manual-entry.txt');
  const mimeType = String(req.body?.mimeType || 'text/plain');
  const authorityLevel = String(req.body?.authorityLevel || 'official_policy');
  const contentBase64 = req.body?.contentBase64 ? String(req.body.contentBase64) : null;
  const plainText = req.body?.textContent ? String(req.body.textContent) : null;

  try {
    let parsed;
    if (contentBase64) {
      const buffer = Buffer.from(contentBase64, 'base64');
      if (buffer.length > 15 * 1024 * 1024) {
        sendApiError(res, 413, 'FILE_TOO_LARGE', 'Maximum supported file size is 15MB.');
        return;
      }
      parsed = await parseUploadedBuffer({ filename, mimeType, buffer });
    } else if (plainText) {
      parsed = chunkProseDocument(filename, plainText);
    } else {
      sendApiError(res, 400, 'VALIDATION_ERROR', 'Provide either contentBase64 or textContent.');
      return;
    }

    const result = await indexParsedSource({
      tenantId: req.auth!.tenantId,
      knowledgeBaseId: req.params.id,
      title: parsed.title,
      sourceType: filename.split('.').pop()?.toLowerCase() || 'text',
      authorityLevel,
      rawPreview: parsed.rawPreview,
      chunks: parsed.chunks,
    });

    recordAuditLog({
      tenantId: req.auth!.tenantId,
      userId: req.auth!.userId,
      action: 'knowledge.uploaded',
      resourceType: 'knowledge_source',
      resourceId: result.sourceId,
      details: { filename, chunks: result.chunkCount },
    });

    res.status(201).json(result);
  } catch (err) {
    sendApiError(res, 400, 'PARSE_ERROR', err instanceof Error ? err.message : 'Failed to parse document.');
  }
});

knowledgeRoutes.post('/knowledge-bases/:id/url', requireAuth, requireScope('knowledge:write'), async (req, res) => {
  const url = String(req.body?.url || '').trim();
  const authorityLevel = String(req.body?.authorityLevel || 'website_doc');
  if (!url) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'URL is required.');
    return;
  }
  try {
    const parsed = await fetchAndParseUrl(url);
    const result = await indexParsedSource({
      tenantId: req.auth!.tenantId,
      knowledgeBaseId: req.params.id,
      title: parsed.title,
      sourceType: 'website_url',
      authorityLevel,
      sourceUrl: url,
      rawPreview: parsed.rawPreview,
      chunks: parsed.chunks,
    });
    res.status(201).json(result);
  } catch (err) {
    sendApiError(res, 400, 'URL_SYNC_ERROR', err instanceof Error ? err.message : 'Failed to fetch URL.');
  }
});

knowledgeRoutes.post('/knowledge-bases/:id/api-sync', requireAuth, requireScope('knowledge:write'), async (req, res) => {
  const url = String(req.body?.url || '').trim();
  const title = String(req.body?.title || 'REST API Knowledge Sync').trim();
  const check = await validateExternalUrl(url);
  if (!check.valid || !check.parsedUrl) {
    sendApiError(res, 400, 'SSRF_BLOCKED', check.error || 'Invalid API URL.');
    return;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const resp = await fetch(check.parsedUrl.toString(), { signal: controller.signal });
    clearTimeout(timer);
    if (!resp.ok) {
      sendApiError(res, 502, 'API_SYNC_FAILED', `Upstream API returned HTTP ${resp.status}.`);
      return;
    }
    const text = await resp.text();
    const parsed = await parseUploadedBuffer({
      filename: `${title}.json`,
      mimeType: 'application/json',
      buffer: Buffer.from(text, 'utf8'),
    });
    const result = await indexParsedSource({
      tenantId: req.auth!.tenantId,
      knowledgeBaseId: req.params.id,
      title,
      sourceType: 'rest_api_sync',
      authorityLevel: 'api_snapshot',
      sourceUrl: url,
      rawPreview: parsed.rawPreview,
      chunks: parsed.chunks,
    });
    res.status(201).json(result);
  } catch (err) {
    sendApiError(res, 500, 'API_SYNC_ERROR', err instanceof Error ? err.message : 'API sync failed.');
  }
});

knowledgeRoutes.get('/knowledge-sources/:sourceId/chunks', requireAuth, requireScope('knowledge:read'), (req, res) => {
  const db = getDb();
  const source = db
    .prepare(`SELECT * FROM knowledge_sources WHERE id = ? AND tenant_id = ? LIMIT 1`)
    .get(req.params.sourceId, req.auth!.tenantId);
  if (!source) {
    sendApiError(res, 404, 'SOURCE_NOT_FOUND', 'Knowledge source not found.');
    return;
  }
  const chunks = db
    .prepare(
      `SELECT id, chunk_index, section, page_or_row, content, token_count, CASE WHEN embedding_json IS NOT NULL THEN 1 ELSE 0 END AS has_embedding
       FROM document_chunks WHERE source_id = ? AND tenant_id = ? ORDER BY chunk_index ASC LIMIT 200`
    )
    .all(req.params.sourceId, req.auth!.tenantId);
  res.json({ source, chunks });
});

knowledgeRoutes.post('/knowledge-sources/:sourceId/status', requireAuth, requireScope('knowledge:write'), (req, res) => {
  const status = String(req.body?.status || 'published');
  if (!['draft', 'published', 'archived'].includes(status)) {
    sendApiError(res, 400, 'INVALID_STATUS', 'Status must be draft, published, or archived.');
    return;
  }
  getDb()
    .prepare(`UPDATE knowledge_sources SET status = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`)
    .run(status, new Date().toISOString(), req.params.sourceId, req.auth!.tenantId);
  res.json({ ok: true, status });
});

knowledgeRoutes.post('/knowledge-sources/:sourceId/reindex', requireAuth, requireScope('knowledge:write'), async (req, res) => {
  const db = getDb();
  const tenantId = req.auth!.tenantId;
  const source = db
    .prepare(`SELECT * FROM knowledge_sources WHERE id = ? AND tenant_id = ? LIMIT 1`)
    .get(req.params.sourceId, tenantId) as Record<string, unknown> | undefined;
  if (!source) {
    sendApiError(res, 404, 'SOURCE_NOT_FOUND', 'Knowledge source not found.');
    return;
  }

  const chunks = db
    .prepare(`SELECT id, section, content FROM document_chunks WHERE source_id = ? AND tenant_id = ? ORDER BY chunk_index ASC`)
    .all(req.params.sourceId, tenantId) as Array<{ id: string; section: string; content: string }>;

  const provider = resolveTenantDefaultProvider(tenantId);
  if (!provider || provider.providerType !== 'azure_openai' || !provider.embeddingDeployment) {
    res.json({
      ok: true,
      embeddedCount: 0,
      message: 'Lexical BM25 index verified. Configure an Azure OpenAI Embedding Deployment in AI Providers for vector embeddings.',
    });
    return;
  }

  try {
    const adapter = getAdapter(provider.providerType);
    const texts = chunks.slice(0, 64).map((c) => `${c.section}\n${c.content}`.slice(0, 4000));
    const embRes = await adapter.embed(provider, texts);
    const stmt = db.prepare(`UPDATE document_chunks SET embedding_json = ? WHERE id = ? AND tenant_id = ?`);
    embRes.embeddings.forEach((vec, idx) => {
      if (chunks[idx]) stmt.run(JSON.stringify(vec), chunks[idx].id, tenantId);
    });
    db.prepare(`UPDATE knowledge_sources SET embedded_count = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`).run(
      embRes.embeddings.length,
      new Date().toISOString(),
      req.params.sourceId,
      tenantId
    );
    res.json({ ok: true, embeddedCount: embRes.embeddings.length });
  } catch (err) {
    sendApiError(res, 502, 'EMBEDDING_FAILED', err instanceof Error ? err.message : 'Embedding request failed.');
  }
});

knowledgeRoutes.post('/knowledge-bases/:id/search', requireAuth, requireScope('knowledge:read'), async (req, res) => {
  const query = String(req.body?.query || '').trim();
  if (!query) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Search query is required.');
    return;
  }
  const result = await retrieveKnowledgeForAgent({
    tenantId: req.auth!.tenantId,
    userRole: req.auth!.tenantRole,
    knowledgeBaseIds: [req.params.id],
    query,
    topK: 8,
  });
  res.json(result);
});
