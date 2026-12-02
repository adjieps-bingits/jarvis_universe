# JARVIS V2.0 — Implementation Status

This document accurately tracks implemented capabilities vs configuration-required integrations vs future scope.

## Implemented (Real Code in Repository)

- **Multi-Tenant Foundation & Auth**:
  - SQLite WAL database (`node:sqlite`) with 35+ relational tables and `BEGIN IMMEDIATE` transactional helpers (`src/server/db/database.ts`).
  - Password hashing (`scrypt`), HMAC-SHA256 session tokens stored in memory on the client (never `localStorage`), scoped SHA-256 `jrv_live_` API keys, company tenant self-registration, Demo Workspace isolation, workspace switcher, RBAC checks, and audit logs.
- **Azure OpenAI & AI Provider Center**:
  - AES-256-GCM server-side encryption of API keys (`src/server/security/crypto.ts`), masked key previews, key rotation.
  - Azure OpenAI adapter (`src/server/providers/azureOpenAI.ts`) supporting Chat Completions API, Responses API, Streaming SSE, Function/Tool Calling, Embeddings API, and 5 real live diagnostics (`connection`, `chat`, `streaming`, `tool_calling`, `embedding`).
  - Optional Gemini adapter (`@google/genai`) and deterministic Simulator adapter (`src/server/providers/router.ts`).
- **Universal Adaptive Agent Runtime (`src/server/runtime/agentRuntime.ts`)**:
  - LLM-first bounded execution loop (max steps & max tool calls), SSE real-time activity timeline, request cancellation via `AbortController`, auto-summarization context compaction, human escalation tool (`escalate_to_human`), and Risk Level 3–4 execution pause & argument-hash-bound approval resume.
- **Universal Knowledge Hub (`src/server/knowledge/`)**:
  - Parsers for PDF (`pdf-parse`), DOCX (`mammoth`), XLSX/XLS (`xlsx` preserving column-header-per-row semantics), CSV, TXT/MD, JSON, HTML, Website URL, and REST API sync.
  - Hybrid Vector Cosine + BM25 Lexical retrieval with tenant + Knowledge Base ACL pre-filtering.
- **Universal API & Tool Builder (`src/server/tools/`)**:
  - Manual HTTP tool CRUD, shell-free cURL tokenizer, OpenAPI 3.x JSON/YAML importer, strict SSRF blocker (`src/server/security/ssrf.ts`), built-in XLSX/CSV artifact generator (`artifacts` table + `/api/artifacts/:id/download`), synthetic fleet sandbox tools, and Live Test Console with mutating confirmation guard.
- **FinOps, Monitoring, Support, Evaluation & Channels**:
  - Normalized token & cost calculator (`src/server/finops/costCalculator.ts`), atomic budget reservation (`src/server/finops/budgetService.ts`), P50/P90/P95/P99 latency metrics, Execution Trace Inspector, Human Support Handoff Console, Simulation/Live Evaluation Center, Improvement Recommendations, signed outbound webhooks, and embeddable `/widget.js`.

## Configuration Required at Runtime

- **Azure OpenAI**: Live Azure GPT-4o / GPT-4.1 / o-series inference and vector embeddings require valid tenant-configured Azure endpoint, deployment name, and API key (entered in **AI Providers** UI) or `GEMINI_API_KEY` for Gemini. Without cloud keys, the deterministic Simulator adapter remains functional for demo/offline evaluation.
- **Production Secrets**: Set `JARVIS_MASTER_ENCRYPTION_KEY` (64 hex chars / 32-byte base64) and `JARVIS_SESSION_SECRET` in production environment variables.

## Known Scope Boundaries

- Database storage uses single-node SQLite (`data/jarvis.db`) in WAL mode; migrating to managed PostgreSQL/pgvector is recommended if horizontally scaling multiple stateless replicas.
- OAuth 2.0 client credentials for third-party API tools require supplying the tenant-specific token endpoint & credentials in the tool configuration.
