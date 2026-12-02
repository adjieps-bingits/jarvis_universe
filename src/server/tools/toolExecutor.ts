import crypto from 'node:crypto';
import * as XLSX from 'xlsx';
import { getDb } from '../db/database';
import { decryptSecret, redactSensitiveText, stableHashObject } from '../security/crypto';
import { validateExternalUrl } from '../security/ssrf';
import { recordAuditLog } from '../security/authMiddleware';
import type { ArtifactItem, RiskLevel, TenantRole } from '../../shared/types';

export interface ToolRecord {
  id: string;
  tenantId: string;
  workspaceId: string;
  name: string;
  operationId: string;
  description: string;
  category: string;
  toolType: string;
  mode: string;
  httpMethod: string;
  baseUrl: string;
  endpointPath: string;
  pathParams: Array<{ name: string; required?: boolean }>;
  queryParams: Array<{ name: string; source: string; value?: string; required?: boolean }>;
  headers: Record<string, string>;
  authType: string;
  credentialId: string | null;
  authConfig: Record<string, unknown>;
  requestFormat: string;
  requestBodyTemplate: string;
  inputSchema: Record<string, unknown>;
  timeoutMs: number;
  retryCount: number;
  riskLevel: RiskLevel;
  requiresApproval: boolean;
  allowedRoles: string[];
  allowPrivateNetwork: boolean;
  isDemoSandbox: boolean;
  enabled: boolean;
}

export function loadToolsForIds(tenantId: string, toolIds: string[]): ToolRecord[] {
  if (toolIds.length === 0) return [];
  const db = getDb();
  const placeholders = toolIds.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT * FROM tools WHERE tenant_id = ? AND id IN (${placeholders}) AND enabled = 1`
    )
    .all(tenantId, ...toolIds) as Array<Record<string, unknown>>;
  return rows.map(mapToolRow);
}

export function mapToolRow(row: Record<string, unknown>): ToolRecord {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    workspaceId: String(row.workspace_id),
    name: String(row.name),
    operationId: String(row.operation_id),
    description: String(row.description),
    category: String(row.category || 'general'),
    toolType: String(row.tool_type || 'http'),
    mode: String(row.mode || 'live_tool'),
    httpMethod: String(row.http_method || 'GET'),
    baseUrl: String(row.base_url || ''),
    endpointPath: String(row.endpoint_path || ''),
    pathParams: JSON.parse(String(row.path_params_json || '[]')),
    queryParams: JSON.parse(String(row.query_params_json || '[]')),
    headers: JSON.parse(String(row.headers_json || '{}')),
    authType: String(row.auth_type || 'none'),
    credentialId: row.credential_id ? String(row.credential_id) : null,
    authConfig: JSON.parse(String(row.auth_config_json || '{}')),
    requestFormat: String(row.request_format || 'json'),
    requestBodyTemplate: String(row.request_body_template || ''),
    inputSchema: JSON.parse(String(row.input_schema_json || '{"type":"object","properties":{}}')),
    timeoutMs: Number(row.timeout_ms || 15000),
    retryCount: Number(row.retry_count || 1),
    riskLevel: Number(row.risk_level ?? 1) as RiskLevel,
    requiresApproval: Number(row.requires_approval ?? 0) === 1,
    allowedRoles: JSON.parse(String(row.allowed_roles_json || '[]')),
    allowPrivateNetwork: Number(row.allow_private_network ?? 0) === 1,
    isDemoSandbox: Number(row.is_demo_sandbox ?? 0) === 1,
    enabled: Number(row.enabled ?? 1) === 1,
  };
}

export interface ToolExecuteContext {
  tenantId: string;
  workspaceId: string;
  userId: string | null;
  userRole: TenantRole;
  conversationId: string;
  executionId: string;
  simulationMode?: boolean;
  approvedArgumentsHash?: string;
}

export interface ToolExecuteOutcome {
  status: 'completed' | 'failed' | 'approval_required' | 'denied';
  result?: unknown;
  error?: string;
  latencyMs: number;
  httpStatus?: number;
  artifact?: ArtifactItem;
  approvalProposal?: {
    toolId: string;
    toolName: string;
    riskLevel: RiskLevel;
    proposedAction: string;
    destination: string;
    affectedRecords: string;
    expectedImpact: string;
    arguments: Record<string, unknown>;
    argumentsHash: string;
  };
}

// Synthetic Fleet Records strictly for Demo Tenant Sandbox
const DEMO_SANDBOX_VEHICLES = [
  {
    plate_number: 'B 1234 XYZ',
    model: 'Hino Dutro 130 HD',
    status: 'ACTIVE_ON_ROUTE',
    driver: 'Budi Santoso (Synthetic)',
    current_city: 'Bandung',
    odometer_km: 48720,
    last_service_date: '2026-07-15',
    next_maintenance_date: '2026-12-06',
    days_until_maintenance: 5,
    fuel_efficiency_km_l: 6.4,
    notes: 'Scheduled 50,000 km preventive maintenance next week.',
  },
  {
    plate_number: 'B 9082 KLM',
    model: 'Mitsubishi Fuso Canter FE 74',
    status: 'MAINTENANCE_DUE',
    driver: 'Andi Wijaya (Synthetic)',
    current_city: 'Bekasi Hub',
    odometer_km: 79910,
    last_service_date: '2026-06-02',
    next_maintenance_date: '2026-12-04',
    days_until_maintenance: 3,
    fuel_efficiency_km_l: 6.1,
    notes: 'Brake pad & oil service due within 3 days.',
  },
  {
    plate_number: 'D 4410 ABC',
    model: 'Isuzu Elf NMR 71',
    status: 'AVAILABLE_AT_DEPOT',
    driver: 'Unassigned',
    current_city: 'Bandung Depot',
    odometer_km: 31200,
    last_service_date: '2026-10-20',
    next_maintenance_date: '2027-04-20',
    days_until_maintenance: 140,
    fuel_efficiency_km_l: 7.2,
    notes: 'Ready for dispatch.',
  },
  {
    plate_number: 'B 7721 QRS',
    model: 'Hino Ranger FM 260',
    status: 'ACTIVE_ON_ROUTE',
    driver: 'Dedi Kurniawan (Synthetic)',
    current_city: 'Semarang',
    odometer_km: 112450,
    last_service_date: '2026-06-18',
    next_maintenance_date: '2026-12-08',
    days_until_maintenance: 7,
    fuel_efficiency_km_l: 4.8,
    notes: 'Due for 115,000 km inspection next week.',
  },
];

export async function executeToolSafely(
  tool: ToolRecord,
  rawArgs: Record<string, unknown>,
  ctx: ToolExecuteContext
): Promise<ToolExecuteOutcome> {
  const start = Date.now();
  const db = getDb();

  // 1. Tenant isolation check
  if (tool.tenantId !== ctx.tenantId) {
    return {
      status: 'denied',
      error: 'Cross-tenant tool execution blocked by security boundary.',
      latencyMs: Date.now() - start,
    };
  }

  // 2. Backend RBAC role check (never let LLM override permissions)
  if (
    tool.allowedRoles.length > 0 &&
    ctx.userRole !== 'tenant_owner' &&
    ctx.userRole !== 'tenant_admin' &&
    !tool.allowedRoles.includes(ctx.userRole)
  ) {
    recordAuditLog({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      action: 'tool.execution.denied',
      resourceType: 'tool',
      resourceId: tool.id,
      details: { role: ctx.userRole, operationId: tool.operationId },
    });
    return {
      status: 'denied',
      error: `Role "${ctx.userRole}" is not authorized to execute tool "${tool.name}".`,
      latencyMs: Date.now() - start,
    };
  }

  // 3. Validate required arguments from JSON Schema
  const schemaReq = Array.isArray(tool.inputSchema?.required) ? (tool.inputSchema.required as string[]) : [];
  for (const field of schemaReq) {
    if (rawArgs[field] === undefined || rawArgs[field] === null || rawArgs[field] === '') {
      return {
        status: 'failed',
        error: `Missing required tool argument "${field}" for ${tool.name}.`,
        latencyMs: Date.now() - start,
      };
    }
  }

  // 4. Approval Gate check (Level 3+ or explicit requiresApproval)
  const needsApproval = tool.requiresApproval || tool.riskLevel >= 3;
  const argsHash = stableHashObject({ toolId: tool.id, args: rawArgs });
  if (needsApproval && !ctx.simulationMode && ctx.approvedArgumentsHash !== argsHash) {
    return {
      status: 'approval_required',
      latencyMs: Date.now() - start,
      approvalProposal: {
        toolId: tool.id,
        toolName: tool.name,
        riskLevel: tool.riskLevel,
        proposedAction: `${tool.httpMethod} ${tool.name} (${tool.operationId})`,
        destination: tool.baseUrl ? `${tool.baseUrl}${tool.endpointPath}` : tool.operationId,
        affectedRecords: JSON.stringify(rawArgs).slice(0, 240),
        expectedImpact:
          tool.riskLevel >= 4
            ? 'High-impact or destructive operation requiring mandatory human authorization.'
            : 'External communication or state-changing action requiring confirmation.',
        arguments: rawArgs,
        argumentsHash: argsHash,
      },
    };
  }

  // 5. Simulation Mode guard (Evaluations never trigger live mutating or external side-effects)
  if (ctx.simulationMode) {
    const simResult = simulateToolResponse(tool, rawArgs);
    logToolExecution(db, {
      tenantId: ctx.tenantId,
      executionId: ctx.executionId,
      toolId: tool.id,
      toolName: tool.name,
      isSimulated: true,
      status: 'completed',
      httpStatus: 200,
      latencyMs: Date.now() - start,
      request: rawArgs,
      response: simResult,
    });
    return {
      status: 'completed',
      result: simResult,
      latencyMs: Date.now() - start,
      httpStatus: 200,
    };
  }

  // 6. Built-in Spreadsheet Report Generator
  if (tool.toolType === 'builtin_report') {
    const outcome = generateReportArtifact(tool, rawArgs, ctx, start);
    logToolExecution(db, {
      tenantId: ctx.tenantId,
      executionId: ctx.executionId,
      toolId: tool.id,
      toolName: tool.name,
      isSimulated: false,
      status: outcome.status,
      latencyMs: outcome.latencyMs,
      request: rawArgs,
      response: outcome.result,
      error: outcome.error,
    });
    return outcome;
  }

  // 7. Clearly labeled Demo Sandbox Tools
  if (tool.toolType === 'demo_sandbox') {
    const res = executeDemoSandboxTool(tool, rawArgs);
    logToolExecution(db, {
      tenantId: ctx.tenantId,
      executionId: ctx.executionId,
      toolId: tool.id,
      toolName: tool.name,
      isSimulated: true,
      status: 'completed',
      httpStatus: 200,
      latencyMs: Date.now() - start,
      request: rawArgs,
      response: res,
    });
    return { status: 'completed', result: res, latencyMs: Date.now() - start, httpStatus: 200 };
  }

  // 8. Real HTTP Execution with SSRF check, secret injection, timeout, retry, redaction
  return executeRealHttpTool(tool, rawArgs, ctx, start);
}

function generateReportArtifact(
  tool: ToolRecord,
  args: Record<string, unknown>,
  ctx: ToolExecuteContext,
  start: number
): ToolExecuteOutcome {
  const title = String(args.title || 'jarvis_report')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .toLowerCase();
  const format = String(args.format || 'xlsx').toLowerCase() === 'csv' ? 'csv' : 'xlsx';
  const rows = Array.isArray(args.rows) ? (args.rows as Array<Record<string, unknown>>) : [];

  if (rows.length === 0) {
    return {
      status: 'failed',
      error: 'Report rows array is empty. Provide structured records to generate a spreadsheet.',
      latencyMs: Date.now() - start,
    };
  }

  // Deterministic numeric aggregation
  const numericTotals: Record<string, number> = {};
  for (const row of rows) {
    for (const [k, v] of Object.entries(row)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        numericTotals[k] = (numericTotals[k] ?? 0) + v;
      }
    }
  }

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Report');

  if (Object.keys(numericTotals).length > 0) {
    const summaryRows = Object.entries(numericTotals).map(([metric, total]) => ({
      Metric: metric,
      Row_Count: rows.length,
      Total: Math.round(total * 1000) / 1000,
      Average: Math.round((total / rows.length) * 1000) / 1000,
    }));
    const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Deterministic_Summary');
  }

  let buffer: Buffer;
  let mimeType: string;
  let filename: string;
  if (format === 'csv') {
    const csv = XLSX.utils.sheet_to_csv(ws);
    buffer = Buffer.from(csv, 'utf8');
    mimeType = 'text/csv';
    filename = `${title}.csv`;
  } else {
    const out = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    buffer = Buffer.from(out);
    mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    filename = `${title}.xlsx`;
  }

  const artifactId = crypto.randomUUID();
  const now = new Date().toISOString();
  const db = getDb();
  db.prepare(
    `INSERT INTO artifacts (id, tenant_id, conversation_id, filename, mime_type, size_bytes, content_base64, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    artifactId,
    ctx.tenantId,
    ctx.conversationId,
    filename,
    mimeType,
    buffer.length,
    buffer.toString('base64'),
    now
  );

  const artifact: ArtifactItem = {
    id: artifactId,
    tenantId: ctx.tenantId,
    conversationId: ctx.conversationId,
    filename,
    mimeType,
    sizeBytes: buffer.length,
    downloadUrl: `/api/artifacts/${artifactId}/download`,
    createdAt: now,
  };

  return {
    status: 'completed',
    artifact,
    result: {
      artifact_generated: true,
      filename,
      row_count: rows.length,
      deterministic_totals: numericTotals,
      download_url: artifact.downloadUrl,
    },
    latencyMs: Date.now() - start,
  };
}

function executeDemoSandboxTool(tool: ToolRecord, args: Record<string, unknown>): Record<string, unknown> {
  if (tool.operationId === 'demo_lookup_vehicles') {
    const plate = String(args.plate_number || '').trim().toLowerCase();
    const dueDays = typeof args.maintenance_due_within_days === 'number' ? args.maintenance_due_within_days : null;
    let matches = [...DEMO_SANDBOX_VEHICLES];
    if (plate) {
      matches = matches.filter((v) => v.plate_number.toLowerCase().includes(plate));
    }
    if (dueDays !== null) {
      matches = matches.filter((v) => v.days_until_maintenance <= dueDays);
    }
    return {
      source_mode: 'SYNTHETIC_DEMO_SANDBOX',
      queried_at: new Date().toISOString(),
      count: matches.length,
      vehicles: matches,
    };
  }

  if (tool.operationId === 'demo_send_email') {
    return {
      source_mode: 'SYNTHETIC_DEMO_SANDBOX',
      dispatched: true,
      message_id: `demo-msg-${crypto.randomUUID().slice(0, 8)}`,
      to: args.to,
      subject: args.subject,
      attachment: args.attachment_filename || null,
      sent_at: new Date().toISOString(),
      note: 'Recorded in synthetic demo sandbox after explicit human approval.',
    };
  }

  return { source_mode: 'SYNTHETIC_DEMO_SANDBOX', echo: args };
}

function simulateToolResponse(tool: ToolRecord, args: Record<string, unknown>): Record<string, unknown> {
  if (tool.toolType === 'demo_sandbox') {
    return { ...executeDemoSandboxTool(tool, args), simulation_mode: true };
  }
  return {
    simulation_mode: true,
    tool: tool.operationId,
    received_arguments: args,
    note: 'Simulated response in Evaluation Sandbox; external API was not mutated.',
  };
}

async function executeRealHttpTool(
  tool: ToolRecord,
  args: Record<string, unknown>,
  ctx: ToolExecuteContext,
  start: number
): Promise<ToolExecuteOutcome> {
  const db = getDb();

  // Resolve path params
  let resolvedPath = tool.endpointPath || '/';
  for (const [k, v] of Object.entries(args)) {
    resolvedPath = resolvedPath.replace(`{${k}}`, encodeURIComponent(String(v)));
    resolvedPath = resolvedPath.replace(`:${k}`, encodeURIComponent(String(v)));
  }

  const base = tool.baseUrl.replace(/\/+$/, '');
  const fullUrl = new URL(`${base}${resolvedPath.startsWith('/') ? '' : '/'}${resolvedPath}`);

  // Resolve query params
  for (const qp of tool.queryParams) {
    if (qp.source === 'static' && qp.value !== undefined) {
      fullUrl.searchParams.set(qp.name, qp.value);
    } else if (qp.source === 'argument' && args[qp.name] !== undefined) {
      fullUrl.searchParams.set(qp.name, String(args[qp.name]));
    } else if (qp.source === 'context_user' && ctx.userId) {
      fullUrl.searchParams.set(qp.name, ctx.userId);
    } else if (qp.source === 'context_tenant') {
      fullUrl.searchParams.set(qp.name, ctx.tenantId);
    } else if (qp.source === 'context_now') {
      fullUrl.searchParams.set(qp.name, new Date().toISOString());
    }
  }

  // Also pass unmatched GET args if queryParams wasn't explicitly enumerated
  if (tool.httpMethod === 'GET' && tool.queryParams.length === 0) {
    for (const [k, v] of Object.entries(args)) {
      if (v !== undefined && v !== null) fullUrl.searchParams.set(k, String(v));
    }
  }

  // Decrypt tool credential server-side if attached
  let secretValue = '';
  if (tool.credentialId) {
    const credRow = db
      .prepare(`SELECT * FROM encrypted_credentials WHERE id = ? AND tenant_id = ? LIMIT 1`)
      .get(tool.credentialId, ctx.tenantId) as Record<string, unknown> | undefined;
    if (credRow) {
      secretValue = decryptSecret({
        ciphertext: String(credRow.ciphertext),
        iv: String(credRow.iv),
        authTag: String(credRow.auth_tag),
        keyVersion: Number(credRow.key_version || 1),
      });
    }
  }

  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain;q=0.9',
    ...tool.headers,
  };
  for (const [hk, hv] of Object.entries(headers)) {
    if (hv.includes('{{credential}}') && secretValue) {
      headers[hk] = hv.replace('{{credential}}', secretValue);
    }
  }
  if (secretValue) {
    if (tool.authType === 'bearer') {
      headers['Authorization'] = `Bearer ${secretValue}`;
    } else if (tool.authType === 'basic') {
      headers['Authorization'] = secretValue.startsWith('Basic ')
        ? secretValue
        : `Basic ${Buffer.from(secretValue).toString('base64')}`;
    } else if (tool.authType === 'api_key_header') {
      const headerName = String(tool.authConfig.headerName || 'X-API-Key');
      headers[headerName] = secretValue;
    } else if (tool.authType === 'api_key_query') {
      const paramName = String(tool.authConfig.queryParamName || 'api_key');
      fullUrl.searchParams.set(paramName, secretValue);
    }
  }

  // SSRF validation before outbound request
  const ssrfCheck = await validateExternalUrl(fullUrl.toString(), {
    allowPrivateConnector: tool.allowPrivateNetwork,
  });
  if (!ssrfCheck.valid) {
    logToolExecution(db, {
      tenantId: ctx.tenantId,
      executionId: ctx.executionId,
      toolId: tool.id,
      toolName: tool.name,
      isSimulated: false,
      status: 'failed',
      latencyMs: Date.now() - start,
      request: args,
      error: ssrfCheck.error,
    });
    return {
      status: 'failed',
      error: ssrfCheck.error,
      latencyMs: Date.now() - start,
    };
  }

  let bodyStr: string | undefined;
  if (tool.httpMethod !== 'GET' && tool.httpMethod !== 'DELETE') {
    if (tool.requestFormat === 'form_urlencoded') {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      const usp = new URLSearchParams();
      for (const [k, v] of Object.entries(args)) {
        usp.set(k, String(v ?? ''));
      }
      bodyStr = usp.toString();
    } else {
      headers['Content-Type'] = 'application/json';
      bodyStr = JSON.stringify(args);
    }
  }

  const maxAttempts = tool.httpMethod === 'GET' ? Math.max(1, Math.min(3, tool.retryCount + 1)) : 1;
  let lastError = '';
  let lastHttpStatus: number | undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), tool.timeoutMs || 15000);
    try {
      const response = await fetch(fullUrl.toString(), {
        method: tool.httpMethod,
        headers,
        body: bodyStr,
        redirect: 'manual',
        signal: controller.signal,
      });

      lastHttpStatus = response.status;
      if (response.status >= 300 && response.status < 400) {
        throw new Error(`HTTP redirect (${response.status}) blocked by SSRF policy.`);
      }

      const text = await response.text();
      if (text.length > 1_500_000) {
        throw new Error('Tool response exceeded 1.5MB safety limit.');
      }

      let parsedBody: unknown = text;
      try {
        parsedBody = JSON.parse(text);
      } catch {
        // keep text
      }

      if (!response.ok) {
        lastError = `HTTP ${response.status}: ${redactSensitiveText(text.slice(0, 300))}`;
        if (response.status >= 500 && attempt < maxAttempts) {
          continue;
        }
        logToolExecution(db, {
          tenantId: ctx.tenantId,
          executionId: ctx.executionId,
          toolId: tool.id,
          toolName: tool.name,
          isSimulated: false,
          status: 'failed',
          httpStatus: response.status,
          latencyMs: Date.now() - start,
          request: args,
          response: parsedBody,
          error: lastError,
        });
        return {
          status: 'failed',
          error: lastError,
          httpStatus: response.status,
          latencyMs: Date.now() - start,
        };
      }

      logToolExecution(db, {
        tenantId: ctx.tenantId,
        executionId: ctx.executionId,
        toolId: tool.id,
        toolName: tool.name,
        isSimulated: false,
        status: 'completed',
        httpStatus: response.status,
        latencyMs: Date.now() - start,
        request: args,
        response: parsedBody,
      });

      return {
        status: 'completed',
        result: parsedBody,
        httpStatus: response.status,
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      lastError = redactSensitiveText(err instanceof Error ? err.message : String(err));
      if (attempt < maxAttempts) continue;
    } finally {
      clearTimeout(timer);
    }
  }

  logToolExecution(db, {
    tenantId: ctx.tenantId,
    executionId: ctx.executionId,
    toolId: tool.id,
    toolName: tool.name,
    isSimulated: false,
    status: 'failed',
    httpStatus: lastHttpStatus,
    latencyMs: Date.now() - start,
    request: args,
    error: lastError || 'Tool execution failed.',
  });

  return {
    status: 'failed',
    error: lastError || 'Tool execution failed.',
    httpStatus: lastHttpStatus,
    latencyMs: Date.now() - start,
  };
}

function logToolExecution(
  db: ReturnType<typeof getDb>,
  entry: {
    tenantId: string;
    executionId: string;
    toolId: string;
    toolName: string;
    isSimulated: boolean;
    status: string;
    httpStatus?: number;
    latencyMs: number;
    request: unknown;
    response?: unknown;
    error?: string;
  }
): void {
  try {
    db.prepare(
      `INSERT INTO tool_executions (
        id, tenant_id, execution_id, tool_id, tool_name, is_simulated, status,
        http_status, latency_ms, sanitized_request_json, sanitized_response_json, error_message, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      entry.tenantId,
      entry.executionId || null,
      entry.toolId,
      entry.toolName,
      entry.isSimulated ? 1 : 0,
      entry.status,
      entry.httpStatus ?? null,
      entry.latencyMs,
      redactSensitiveText(JSON.stringify(entry.request ?? {}).slice(0, 4000)),
      redactSensitiveText(JSON.stringify(entry.response ?? {}).slice(0, 4000)),
      entry.error ? redactSensitiveText(entry.error) : null,
      new Date().toISOString()
    );
  } catch {
    // non-fatal
  }
}
