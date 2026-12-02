# Architecture & Security Overview

## 1. System Architecture
- **Frontend**: React 19 + TypeScript + Tailwind CSS v4 (`src/client/`), communicating via Bearer token in memory (`src/client/api/client.ts`) and consuming live `text/event-stream` SSE events during agent turns.
- **Backend**: Express + TypeScript (`server.ts`, `src/server/routes/*`) hosting modular routes:
  - `/api/auth/*`, `/api/users`, `/api/workspaces`, `/api/tenants`, `/api/plans`, `/api/audit-logs`
  - `/api/providers/*` (Azure OpenAI / Gemini / Simulator management & live diagnostics)
  - `/api/knowledge-bases/*` & `/api/knowledge-sources/*`
  - `/api/tools/*` & `/api/tool-executions`
  - `/api/agents/*` & `/api/templates`
  - `/api/v1/*` (versioned public REST API, OpenAPI 3.1 JSON, approvals, executions, usage)
  - `/widget.js` & `/api/widget/*` (embeddable chat widget)
- **Persistence**: `node:sqlite` (`DatabaseSync`) with WAL journaling and `withImmediateTransaction` for atomic budget reservations and ledger commits (`data/jarvis.db`).

## 2. Security Controls
- **Tenant Isolation**: Derived strictly from verified Bearer session token or SHA-256 hashed scoped API key (`req.auth.tenantId` & `req.auth.workspaceId`). All SQL queries filter by `tenant_id`.
- **Credential Encryption**: External API keys, Azure OpenAI keys, and webhook signing secrets are encrypted server-side using AES-256-GCM (`src/server/security/crypto.ts`). Plaintext secrets are never returned to the browser.
- **SSRF Protection**: `validateExternalUrl` (`src/server/security/ssrf.ts`) validates scheme (`http`/`https`), blocks embedded credentials, blocks localhost/`.local`/`.internal`/cloud metadata (`169.254.169.254`), and resolves DNS to reject private RFC1918/IPv6 ranges unless explicitly enabled for a private connector.
- **Execution Approval Binding**: Risk Level 3+ tools pause execution and generate a canonical SHA-256 `argumentsHash` over `{ toolId, args }`. Edited arguments invalidate prior hashes unless explicitly re-confirmed (`APPROVAL_INVALIDATED_ON_EDIT`).
- **Safe Parsing**: cURL imports tokenize strings in-process (`curlParser.ts`) without invoking a shell (`exec`/`spawn`).

## 3. Azure OpenAI & FinOps Formula
- Supports Azure OpenAI Chat Completions (`/openai/deployments/{deployment}/chat/completions`) and Responses API (`/openai/v1/responses`), plus Embeddings (`/openai/deployments/{embeddingDeployment}/embeddings`).
- Usage normalization (`src/server/finops/costCalculator.ts`):
  - `uncached_input_tokens = max(0, input_tokens - cached_input_tokens)`
  - `reasoning_tokens` are tracked separately without double-counting inside `output_tokens`.
  - Missing pricing entries produce `costStatus: 'unavailable'` rather than inventing zero or placeholder costs.

## 4. Load Testing & Deployment
- Baseline k6 load script: `scripts/k6/baseline.js` (run with `k6 run -e BASE_URL=http://localhost:3000 scripts/k6/baseline.js`).
- Production build & start:
  ```bash
  npm run build
  NODE_ENV=production npm start
  ```
