# JARVIS V2.0 — Universal Adaptive AI Agent Platform

> **One Intelligence. Unlimited Possibilities.**

JARVIS V2.0 is a multi-tenant, enterprise-grade Universal Adaptive AI Agent Platform built with React, TypeScript, Tailwind CSS v4, Express, and SQLite (`node:sqlite`). It lets organizations configure **Azure OpenAI** (or optional Gemini / deterministic Simulator adapters), ingest structured and unstructured enterprise knowledge, connect external REST APIs as governed agent tools, enforce Risk Level 0–4 human approvals, monitor P50/P90/P95/P99 latency and FinOps budgets, and embed agents via REST APIs or a website widget.

## Quick Start

1. **Install dependencies**:
   ```bash
   npm install
   ```
2. **Configure environment** (optional — Azure OpenAI credentials can also be entered in the **AI Providers** UI):
   Copy `.env.example` to `.env` if needed. Set `JARVIS_MASTER_ENCRYPTION_KEY` in production (otherwise a persistent local key is auto-generated in `data/.jarvis-master.key`).
3. **Run in development mode**:
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`. Click **Enter Demo Workspace** (`Nusantara Logistics & Fleet [DEMO]`) or register a clean company tenant via **Register Company**.

## Key Platform Modules

- **AI Playground**: ChatGPT-style interface with collapsible history, search/rename/pin/archive/delete, real SSE activity timeline, Markdown/GFM tables, source citations, interactive Risk Level 3–4 Approval cards, and downloadable XLSX/CSV artifacts.
- **Agent Studio (14 Tabs)**: Industry templates, Natural-Language Agent Generator, instructions, personality, intelligent model routing, connected Knowledge Bases, tools, memory, role permissions, autonomy risk thresholds, escalation, channels, evaluation, usage, and immutable versioning/rollback + Publish Gate.
- **AI Provider Center**: Full Azure OpenAI configuration (Chat Completions + Responses API, Embeddings, Streaming, Tool Calling, Entra ID / Managed Identity auth options), AES-256-GCM server-side encryption, key rotation, masked previews, and 5 real diagnostic tests.
- **Universal Knowledge Hub**: Upload PDF, DOCX, XLSX/XLS (row-preserving header binding), CSV, TXT, MD, JSON, HTML, Website URLs, or REST API JSON syncs with Hybrid Vector + BM25 search and chunk inspection.
- **Universal API & Tool Builder**: Manual HTTP builder, safe shell-free cURL importer, OpenAPI JSON/YAML importer, SSRF protection, built-in deterministic XLSX/CSV report generator, and Live Tool Test Console.
- **FinOps & Monitoring**: Normalized token ledger (no cached/reasoning double-counting), editable pricing catalog, atomic SQLite `BEGIN IMMEDIATE` budgets, gross margin tracking, P50/P90/P95/P99 latency, and full Execution Trace Inspector.
- **Human Support & Evaluations**: Escalation queue with AI-pause takeover and Simulation/Live Evaluation Suites.
- **Public API & Embed Widget**: Versioned `/api/v1/*`, `/api/v1/openapi.json`, SHA-256 hashed `jrv_live_...` keys, signed outbound webhooks, and embeddable `/widget.js`.

## Project Docs

- `IMPLEMENTATION_STATUS.md` — Exact implemented vs configuration-required status
- `docs/ARCHITECTURE.md` — Runtime, multi-tenant isolation, and SSE event pipeline
- `docs/SECURITY.md` — Credential encryption, RBAC, SSRF, and approval hash binding
- `docs/AZURE_OPENAI_SETUP.md` — Configuring Azure OpenAI deployments and diagnostics
- `docs/API_REFERENCE.md` — `/api/v1/*` REST & SSE endpoints
- `docs/USAGE_AND_COST.md` — Token normalization, pricing catalog, and atomic budgets
- `docs/PERFORMANCE_TESTING.md` — Running `scripts/k6/baseline.js`
- `docs/DEPLOYMENT.md` — Production build (`npm run build` + `npm start`)
