import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Code2,
  FileCode2,
  Loader2,
  Play,
  Plus,
  ShieldCheck,
  Terminal,
  Trash2,
  Wrench,
} from 'lucide-react';
import { api } from '../api/client';

interface ToolRow {
  id: string;
  name: string;
  operation_id: string;
  description: string;
  category: string;
  tool_type: 'http' | 'builtin_report' | 'demo_sandbox';
  mode: 'live_tool' | 'knowledge_sync';
  http_method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  base_url: string;
  endpoint_path: string;
  auth_type: string;
  masked_secret: string | null;
  input_schema_json: string;
  risk_level: number;
  requires_approval: number;
  enabled: number;
}

interface ParsedOpenApiOp {
  operationId: string;
  name: string;
  description: string;
  httpMethod: string;
  baseUrl: string;
  endpointPath: string;
  recommendedRiskLevel: number;
  requiresApproval: boolean;
  inputSchema: Record<string, unknown>;
}

interface ToolExecutionLog {
  id: string;
  tool_name: string;
  status: string;
  http_status: number | null;
  latency_ms: number;
  risk_level: number;
  error_message: string | null;
  created_at: string;
}

export const ToolBuilder: React.FC = () => {
  const [tools, setTools] = useState<ToolRow[]>([]);
  const [execLogs, setExecLogs] = useState<ToolExecutionLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  // Panel mode
  const [mode, setMode] = useState<'list' | 'manual' | 'curl' | 'openapi'>('list');

  // Manual form
  const [form, setForm] = useState({
    name: '',
    operationId: '',
    description: '',
    httpMethod: 'GET' as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    baseUrl: '',
    endpointPath: '/',
    authType: 'none' as 'none' | 'api_key_header' | 'api_key_query' | 'bearer' | 'basic' | 'oauth2',
    authSecret: '',
    headersText: '{}',
    inputSchemaText: '{\n  "type": "object",\n  "properties": {},\n  "required": []\n}',
    requestBodyTemplate: '',
    riskLevel: 1,
    requiresApproval: false,
  });

  // cURL importer
  const [curlCommand, setCurlCommand] = useState('');

  // OpenAPI importer
  const [openApiText, setOpenApiText] = useState('');
  const [openApiOps, setOpenApiOps] = useState<ParsedOpenApiOp[]>([]);
  const [selectedOpIds, setSelectedOpIds] = useState<string[]>([]);

  // Live Test Console
  const [testingTool, setTestingTool] = useState<ToolRow | null>(null);
  const [testArgsJson, setTestArgsJson] = useState('{}');
  const [testing, setTesting] = useState(false);
  const [mutatingConfirmNeeded, setMutatingConfirmNeeded] = useState(false);
  const [testOutput, setTestOutput] = useState<Record<string, unknown> | null>(null);

  const loadTools = async () => {
    setLoading(true);
    try {
      const [tRes, hRes] = await Promise.all([
        api.get<{ tools: ToolRow[] }>('/api/tools'),
        api.get<{ executions: ToolExecutionLog[] }>('/api/tool-executions'),
      ]);
      setTools(tRes.tools);
      setExecLogs(hRes.executions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load tools.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTools();
  }, []);

  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      const headers = JSON.parse(form.headersText || '{}') as Record<string, string>;
      const inputSchema = JSON.parse(form.inputSchemaText || '{}') as Record<string, unknown>;
      await api.post('/api/tools', {
        name: form.name,
        operationId: form.operationId,
        description: form.description,
        httpMethod: form.httpMethod,
        baseUrl: form.baseUrl,
        endpointPath: form.endpointPath,
        authType: form.authType,
        authSecret: form.authSecret || undefined,
        headers,
        inputSchema,
        requestBodyTemplate: form.requestBodyTemplate,
        riskLevel: Number(form.riskLevel),
        requiresApproval: form.requiresApproval || Number(form.riskLevel) >= 3,
      });
      setMessage(`Tool "${form.name}" created.`);
      setMode('list');
      await loadTools();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create tool.');
    }
  };

  const handleParseCurl = async () => {
    setError('');
    try {
      const res = await api.post<{
        parsed: {
          name: string;
          operationId: string;
          httpMethod: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
          baseUrl: string;
          endpointPath: string;
          headers: Record<string, string>;
          authType: 'none' | 'api_key_header' | 'bearer';
          authSecret?: string;
          requestBodyTemplate?: string;
          inputSchema: Record<string, unknown>;
        };
      }>('/api/tools/parse-curl', { curlCommand });
      const p = res.parsed;
      setForm({
        name: p.name,
        operationId: p.operationId,
        description: `Imported cURL ${p.httpMethod} ${p.endpointPath}`,
        httpMethod: p.httpMethod,
        baseUrl: p.baseUrl,
        endpointPath: p.endpointPath,
        authType: p.authType || 'none',
        authSecret: p.authSecret || '',
        headersText: JSON.stringify(p.headers || {}, null, 2),
        inputSchemaText: JSON.stringify(p.inputSchema || { type: 'object', properties: {} }, null, 2),
        requestBodyTemplate: p.requestBodyTemplate || '',
        riskLevel: p.httpMethod === 'GET' ? 1 : 3,
        requiresApproval: p.httpMethod !== 'GET',
      });
      setMode('manual');
      setMessage('cURL parsed cleanly without shell execution. Review fields and save.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse cURL.');
    }
  };

  const handleParseOpenApi = async () => {
    setError('');
    try {
      const res = await api.post<{ operations: ParsedOpenApiOp[] }>('/api/tools/parse-openapi', {
        specText: openApiText,
      });
      setOpenApiOps(res.operations);
      setSelectedOpIds(res.operations.slice(0, 5).map((o) => o.operationId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse OpenAPI specification.');
    }
  };

  const handleImportOpenApi = async () => {
    const chosen = openApiOps.filter((o) => selectedOpIds.includes(o.operationId));
    if (chosen.length === 0) return;
    setError('');
    try {
      const res = await api.post<{ createdCount: number }>('/api/tools/import-openapi', {
        operations: chosen,
      });
      setMessage(`Imported ${res.createdCount} OpenAPI endpoints as agent tools.`);
      setMode('list');
      setOpenApiOps([]);
      await loadTools();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OpenAPI import failed.');
    }
  };

  const handleDeleteTool = async (id: string) => {
    try {
      await api.delete(`/api/tools/${id}`);
      await loadTools();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete tool.');
    }
  };

  const handleRunTest = async (confirmMutating = false) => {
    if (!testingTool) return;
    setTesting(true);
    setError('');
    setMutatingConfirmNeeded(false);
    try {
      const args = JSON.parse(testArgsJson || '{}') as Record<string, unknown>;
      const res = await api.post<Record<string, unknown>>(`/api/tools/${testingTool.id}/test`, {
        arguments: args,
        confirmMutating,
      });
      setTestOutput(res);
      await loadTools();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Tool test failed.';
      if (msg.includes('confirmMutating=true') || msg.includes('modify external data')) {
        setMutatingConfirmNeeded(true);
      } else {
        setError(msg);
      }
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            Universal API & Tool Builder
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Register REST APIs manually, import OpenAPI JSON/YAML or cURL commands, enforce SSRF & Risk Level 0–4 approvals, and test live endpoints.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setMode('curl')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Terminal className="w-3.5 h-3.5" />
            Import cURL
          </button>
          <button
            type="button"
            onClick={() => setMode('openapi')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            Import OpenAPI
          </button>
          <button
            type="button"
            onClick={() => setMode('manual')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Create HTTP Tool
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {message && (
        <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-sm text-emerald-700 dark:text-emerald-300">
          {message}
        </div>
      )}

      {mode === 'curl' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Safe cURL Command Importer</h2>
            <button type="button" onClick={() => setMode('list')} className="text-xs text-slate-500 cursor-pointer">
              Cancel
            </button>
          </div>
          <textarea
            rows={4}
            value={curlCommand}
            onChange={(e) => setCurlCommand(e.target.value)}
            placeholder={`curl -X GET "https://api.open-meteo.com/v1/forecast?latitude=-6.2&longitude=106.8&current_weather=true"`}
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono text-slate-900 dark:text-white"
          />
          <button
            type="button"
            onClick={handleParseCurl}
            className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
          >
            Parse into Tool Form
          </button>
        </div>
      )}

      {mode === 'openapi' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">OpenAPI JSON / YAML Importer</h2>
            <button type="button" onClick={() => setMode('list')} className="text-xs text-slate-500 cursor-pointer">
              Cancel
            </button>
          </div>
          <textarea
            rows={6}
            value={openApiText}
            onChange={(e) => setOpenApiText(e.target.value)}
            placeholder="Paste OpenAPI 3.0/3.1 JSON or YAML specification..."
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono text-slate-900 dark:text-white"
          />
          <button
            type="button"
            onClick={handleParseOpenApi}
            className="px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium cursor-pointer"
          >
            Parse Operations
          </button>
          {openApiOps.length > 0 && (
            <div className="space-y-2 pt-2">
              {openApiOps.map((op) => (
                <label
                  key={op.operationId}
                  className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={selectedOpIds.includes(op.operationId)}
                      onChange={(e) =>
                        setSelectedOpIds((prev) =>
                          e.target.checked ? [...prev, op.operationId] : prev.filter((id) => id !== op.operationId)
                        )
                      }
                    />
                    <span className="font-mono font-semibold">{op.httpMethod}</span>
                    <span className="font-mono text-slate-600 dark:text-slate-300">{op.endpointPath}</span>
                    <span className="text-slate-500">({op.operationId})</span>
                  </span>
                  <span className="font-mono text-slate-500">Risk L{op.recommendedRiskLevel}</span>
                </label>
              ))}
              <button
                type="button"
                onClick={handleImportOpenApi}
                className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
              >
                Import Selected ({selectedOpIds.length})
              </button>
            </div>
          )}
        </div>
      )}

      {mode === 'manual' && (
        <form
          onSubmit={handleSaveManual}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Configure HTTP Tool</h2>
            <button type="button" onClick={() => setMode('list')} className="text-xs text-slate-500 cursor-pointer">
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Tool Name</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="e.g. Check Shipment ERP"
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Operation ID (alphanumeric/underscore)
              </label>
              <input
                required
                value={form.operationId}
                onChange={(e) => setForm((f) => ({ ...f, operationId: e.target.value.replace(/[^a-zA-Z0-9_]/g, '_') }))}
                placeholder="check_shipment_erp"
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">HTTP Method</label>
              <select
                value={form.httpMethod}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    httpMethod: e.target.value as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
                  }))
                }
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
              >
                <option value="GET">GET</option>
                <option value="POST">POST</option>
                <option value="PUT">PUT</option>
                <option value="PATCH">PATCH</option>
                <option value="DELETE">DELETE</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Base URL</label>
              <input
                required
                type="url"
                value={form.baseUrl}
                onChange={(e) => setForm((f) => ({ ...f, baseUrl: e.target.value }))}
                placeholder="https://api.example.com"
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Endpoint Path</label>
              <input
                required
                value={form.endpointPath}
                onChange={(e) => setForm((f) => ({ ...f, endpointPath: e.target.value }))}
                placeholder="/v1/orders/{orderId}"
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div className="md:col-span-3">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Description (Used by LLM to decide when to invoke this tool)
              </label>
              <input
                required
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Auth Type</label>
              <select
                value={form.authType}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    authType: e.target.value as 'none' | 'api_key_header' | 'api_key_query' | 'bearer' | 'basic' | 'oauth2',
                  }))
                }
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
              >
                <option value="none">None</option>
                <option value="bearer">Bearer Token</option>
                <option value="api_key_header">API Key Header</option>
                <option value="api_key_query">API Key Query Param</option>
                <option value="basic">Basic Auth</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Encrypted Credential Secret
              </label>
              <input
                type="password"
                value={form.authSecret}
                onChange={(e) => setForm((f) => ({ ...f, authSecret: e.target.value }))}
                placeholder="Encrypted AES-256-GCM server-side"
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Risk Level (3+ Forces Approval)
              </label>
              <select
                value={form.riskLevel}
                onChange={(e) => setForm((f) => ({ ...f, riskLevel: Number(e.target.value) }))}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
              >
                <option value={0}>Level 0 — Read-only Safe</option>
                <option value={1}>Level 1 — Read-only External Query</option>
                <option value={2}>Level 2 — Draft / Report Artifact</option>
                <option value={3}>Level 3 — External Send / Mutate (Approval)</option>
                <option value={4}>Level 4 — Critical Financial / Delete (Approval)</option>
              </select>
            </div>
            <div className="md:col-span-3">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                JSON Input Schema
              </label>
              <textarea
                rows={4}
                value={form.inputSchemaText}
                onChange={(e) => setForm((f) => ({ ...f, inputSchemaText: e.target.value }))}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
            >
              Save Tool
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Registered Tools */}
        <div className="lg:col-span-7 space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Registered Tools ({tools.length})
          </div>
          {loading ? (
            <div className="text-xs text-slate-500">Loading tools...</div>
          ) : (
            <div className="space-y-2.5">
              {tools.map((t) => (
                <div
                  key={t.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-start justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <Wrench className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                      <span className="text-sm font-semibold text-slate-900 dark:text-white">{t.name}</span>
                      <span className="text-[11px] font-mono text-slate-500">{t.operation_id}</span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{t.description}</p>
                    <div className="text-[11px] font-mono text-slate-500 flex flex-wrap items-center gap-3 pt-1">
                      <span>{t.tool_type}</span>
                      <span>{t.http_method} {t.base_url}{t.endpoint_path}</span>
                      <span>Risk L{t.risk_level}{t.requires_approval ? ' (Approval)' : ''}</span>
                      {t.masked_secret && <span>Auth: {t.masked_secret}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setTestingTool(t);
                        setTestArgsJson('{}');
                        setTestOutput(null);
                        setMutatingConfirmNeeded(false);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Play className="w-3 h-3" />
                      Test
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteTool(t.id)}
                      className="p-1.5 text-slate-400 hover:text-red-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: Live Test Console & Execution History */}
        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
              <Code2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              Live Tool Test Console
            </div>
            {!testingTool ? (
              <div className="text-xs text-slate-500 py-4">
                Click &ldquo;Test&rdquo; on any tool to execute a live SSRF-protected invocation with masked secret headers.
              </div>
            ) : (
              <div className="space-y-3">
                <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  Target: {testingTool.name} (<span className="font-mono">{testingTool.operation_id}</span>)
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Arguments JSON (Schema: {testingTool.input_schema_json.slice(0, 120)}...)
                  </label>
                  <textarea
                    rows={4}
                    value={testArgsJson}
                    onChange={(e) => setTestArgsJson(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono text-slate-900 dark:text-white"
                  />
                </div>
                {mutatingConfirmNeeded && (
                  <div className="p-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-200 space-y-2">
                    <div className="flex items-center gap-1.5 font-medium">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Mutating / High-Risk Tool Confirmation
                    </div>
                    <p>This tool performs state-changing or Risk Level 3+ operations.</p>
                    <button
                      type="button"
                      onClick={() => void handleRunTest(true)}
                      className="px-3 py-1 rounded bg-amber-600 text-white text-xs font-medium cursor-pointer"
                    >
                      Confirm & Execute Live Test
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  disabled={testing}
                  onClick={() => void handleRunTest(false)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
                >
                  {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                  Run Live Test
                </button>
                {testOutput && (
                  <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-64">
                    {JSON.stringify(testOutput, null, 2)}
                  </pre>
                )}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              Recent Tool Executions ({execLogs.length})
            </div>
            <div className="max-h-64 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
              {execLogs.slice(0, 15).map((log) => (
                <div key={log.id} className="py-2 text-xs flex items-center justify-between gap-2">
                  <div>
                    <div className="font-medium text-slate-800 dark:text-slate-200">{log.tool_name}</div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {log.status} {log.http_status ? `· HTTP ${log.http_status}` : ''}
                    </div>
                  </div>
                  <div className="font-mono tabular-nums text-[11px] text-slate-500">
                    {log.latency_ms} ms
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
