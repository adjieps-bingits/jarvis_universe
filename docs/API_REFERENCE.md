# API Reference (`/api/v1/*`) & Operational Guides

## Public Versioned REST API (`/api/v1`)
Authenticate using a scoped Server API Key (`Authorization: Bearer jrv_live_...` or `X-API-Key: jrv_live_...`) or user session token. Live machine-readable OpenAPI 3.1 JSON is served dynamically at `/api/v1/openapi.json`.

| Endpoint | Method | Scope | Purpose |
| --- | --- | --- | --- |
| `/api/v1/health` | GET | Public | Database & service readiness check |
| `/api/v1/openapi.json` | GET | Public | Live OpenAPI 3.1 contract |
| `/api/v1/agents/:agentId/conversations` | POST | `conversation:create` | Start a new agent conversation |
| `/api/v1/conversations/:conversationId` | GET | `conversation:read` | Fetch conversation metadata & messages |
| `/api/v1/conversations/:conversationId/messages` | POST | `message:create` | Send message (`stream: true` for SSE or `false` for JSON) |
| `/api/v1/conversations/:conversationId/cancel` | POST | Auth | Cancel an active streaming execution |
| `/api/v1/executions/:executionId/approve` | POST | `execution:approve` | Approve pending Risk Level 3/4 tool action & resume |
| `/api/v1/executions/:executionId/reject` | POST | `execution:approve` | Reject pending tool action & resume agent response |
| `/api/v1/executions/:executionId` | GET | Auth | Inspect execution steps, tool calls, and cost |
| `/api/v1/usage` | GET | `usage:read` | Tenant token usage summary & append-only ledger |

## Streaming SSE Events
Events emitted during `stream: true`:
`request.started`, `agent.status`, `context.loaded`, `knowledge.search.started`, `knowledge.search.completed`, `tool.started`, `tool.completed`, `tool.failed`, `approval.required`, `approval.completed`, `response.delta`, `response.completed`, `response.failed`, `usage.completed`, `request.cancelled`.

## Azure OpenAI Configuration Checklist
1. Open **AI Providers** and click **Configure Provider**.
2. Select **Azure OpenAI**, enter your Resource Endpoint (`https://<resource>.openai.azure.com`), Chat Deployment name, Optional Embedding Deployment (`text-embedding-3-small`), and API Key.
3. Click **Save Provider** — key is encrypted with AES-256-GCM on the server.
4. Click **Test Chat**, **Test Stream**, **Test Tools**, and **Test Embed** to verify real upstream Azure OpenAI responses.
