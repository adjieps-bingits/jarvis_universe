import { getDb } from '../db/database';
import { getAdapter, resolveTenantDefaultProvider } from '../providers/router';
import type { CitationItem, TenantRole } from '../../shared/types';

export interface RetrievalResult {
  citations: CitationItem[];
  retrievalMethod: 'hybrid_vector_keyword' | 'bm25_lexical_hybrid';
  latencyMs: number;
  rewrittenQuery: string;
}

const STOPWORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'in', 'on', 'at', 'to', 'for', 'of', 'and', 'or', 'what', 'how',
  'yang', 'dan', 'di', 'ke', 'dari', 'ini', 'itu', 'ada', 'ga', 'gak', 'tidak', 'sudah', 'belum', 'apa', 'kenapa',
  'gimana', 'tolong', 'dong', 'ya', 'saya', 'aku', 'nya',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

export function buildContextualSearchQuery(userMessage: string, recentMessages: Array<{ role: string; content: string }>): string {
  const recentUserTurns = recentMessages
    .filter((m) => m.role === 'user')
    .slice(-2)
    .map((m) => m.content.trim());
  const combined = [...recentUserTurns, userMessage.trim()].filter(Boolean);
  // Deduplicate identical consecutive parts
  return Array.from(new Set(combined)).join(' · ').slice(0, 600);
}

export async function retrieveKnowledgeForAgent(params: {
  tenantId: string;
  userRole: TenantRole;
  knowledgeBaseIds: string[];
  query: string;
  recentMessages?: Array<{ role: string; content: string }>;
  topK?: number;
}): Promise<RetrievalResult> {
  const start = Date.now();
  const db = getDb();
  const topK = params.topK ?? 5;
  const rewrittenQuery = buildContextualSearchQuery(params.query, params.recentMessages ?? []);

  if (params.knowledgeBaseIds.length === 0) {
    return { citations: [], retrievalMethod: 'bm25_lexical_hybrid', latencyMs: Date.now() - start, rewrittenQuery };
  }

  // Enforce tenant isolation + KB ACL role check BEFORE exposing any chunk
  const placeholders = params.knowledgeBaseIds.map(() => '?').join(',');
  const authorizedKbs = db
    .prepare(
      `SELECT id, access_roles_json FROM knowledge_bases
       WHERE tenant_id = ? AND id IN (${placeholders})`
    )
    .all(params.tenantId, ...params.knowledgeBaseIds) as Array<{ id: string; access_roles_json: string }>;

  const allowedKbIds = authorizedKbs
    .filter((kb) => {
      if (params.userRole === 'tenant_owner' || params.userRole === 'tenant_admin') return true;
      const roles = JSON.parse(kb.access_roles_json || '[]') as string[];
      return roles.length === 0 || roles.includes(params.userRole);
    })
    .map((kb) => kb.id);

  if (allowedKbIds.length === 0) {
    return { citations: [], retrievalMethod: 'bm25_lexical_hybrid', latencyMs: Date.now() - start, rewrittenQuery };
  }

  const kbPlaceholders = allowedKbIds.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT dc.*, ks.title AS source_title, ks.authority_level, ks.version AS source_version
       FROM document_chunks dc
       JOIN knowledge_sources ks ON ks.id = dc.source_id
       WHERE dc.tenant_id = ?
         AND dc.knowledge_base_id IN (${kbPlaceholders})
         AND ks.status = 'published'`
    )
    .all(params.tenantId, ...allowedKbIds) as Array<Record<string, unknown>>;

  if (rows.length === 0) {
    return { citations: [], retrievalMethod: 'bm25_lexical_hybrid', latencyMs: Date.now() - start, rewrittenQuery };
  }

  // Optional vector similarity if chunks have embeddings & provider supports embedding
  let queryEmbedding: number[] | null = null;
  const hasAnyEmbedding = rows.some((r) => Boolean(r.embedding_json));
  if (hasAnyEmbedding) {
    const provider = resolveTenantDefaultProvider(params.tenantId);
    if (provider && provider.providerType === 'azure_openai' && provider.embeddingDeployment) {
      try {
        const embRes = await getAdapter(provider.providerType).embed(provider, [rewrittenQuery]);
        queryEmbedding = embRes.embeddings[0] ?? null;
      } catch {
        queryEmbedding = null;
      }
    }
  }

  const queryTokens = tokenize(rewrittenQuery);
  const currentMessageTokens = tokenize(params.query);
  const totalDocs = rows.length;
  const docFreq = new Map<string, number>();

  const tokenizedDocs = rows.map((r) => {
    const text = `${String(r.section || '')} ${String(r.content || '')}`;
    const tokens = tokenize(text);
    const unique = new Set(tokens);
    for (const t of unique) {
      docFreq.set(t, (docFreq.get(t) ?? 0) + 1);
    }
    return { row: r, tokens, unique };
  });

  const scored = tokenizedDocs.map(({ row, tokens, unique }) => {
    // BM25-style keyword score
    let keywordScore = 0;
    const docLen = Math.max(1, tokens.length);
    for (const qt of queryTokens) {
      const df = docFreq.get(qt) ?? 0;
      if (df === 0) continue;
      const idf = Math.log(1 + (totalDocs - df + 0.5) / (df + 0.5));
      const tf = tokens.filter((t) => t === qt).length;
      const currentBoost = currentMessageTokens.includes(qt) ? 1.5 : 1.0;
      keywordScore += currentBoost * idf * ((tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * (docLen / 120))));
    }

    // Substring / exact phrase bonus (useful for error codes like ERR-POD-01 or plate numbers)
    const contentLower = String(row.content || '').toLowerCase();
    for (const qt of currentMessageTokens) {
      if (qt.length >= 3 && contentLower.includes(qt) && !unique.has(qt)) {
        keywordScore += 0.6;
      }
    }

    let vectorScore = 0;
    if (queryEmbedding && row.embedding_json) {
      try {
        const vec = JSON.parse(String(row.embedding_json)) as number[];
        vectorScore = Math.max(0, cosineSimilarity(queryEmbedding, vec));
      } catch {
        vectorScore = 0;
      }
    }

    const combinedScore = queryEmbedding ? vectorScore * 0.65 + Math.min(1, keywordScore / 6) * 0.35 : keywordScore;
    return { row, score: combinedScore };
  });

  // Sort and filter out zero-relevance noise
  const filtered = scored
    .filter((item) => item.score > 0.15)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  const citations: CitationItem[] = filtered.map(({ row, score }) => ({
    sourceId: String(row.source_id),
    sourceTitle: String(row.source_title),
    chunkId: String(row.id),
    section: String(row.section || ''),
    pageOrRow: String(row.page_or_row || ''),
    snippet: String(row.content || ''),
    score: Math.round(score * 1000) / 1000,
    authority: String(row.authority_level || 'official_policy'),
    version: Number(row.source_version || 1),
  }));

  return {
    citations,
    retrievalMethod: queryEmbedding ? 'hybrid_vector_keyword' : 'bm25_lexical_hybrid',
    latencyMs: Date.now() - start,
    rewrittenQuery,
  };
}
