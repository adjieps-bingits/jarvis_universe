import React, { useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, Loader2, Play, Plus, Shield, Trash2, XCircle } from 'lucide-react';
import { api } from '../api/client';

interface ProviderRow {
  id: string;
  name: string;
  provider_type: 'azure_openai' | 'gemini' | 'simulator';
  endpoint: string;
  auth_method: 'api_key' | 'entra_id' | 'managed_identity';
  deployment_name: string;
  api_version: string;
  api_mode: 'chat_completions' | 'responses';
  default_chat_model: string;
  embedding_deployment: string;
  reasoning_model: string;
  vision_model: string;
  fallback_model: string;
  context_window: number;
  max_output_tokens: number;
  temperature: number | null;
  reasoning_effort: string;
  timeout_ms: number;
  retry_count: number;
  streaming_enabled: number;
  auto_routing_enabled: number;
  priority: number;
  is_default: number;
  enabled: number;
  health_status: string;
  last_tested_at: string | null;
  last_error: string | null;
  masked_key: string | null;
  capabilities_json: string;
}

interface TestResult {
  success: boolean;
  testType: string;
  latencyMs: number;
  httpStatus?: number;
  detail: string;
}

export const ProviderCenter: React.FC = () => {
  const [providers, setProviders] = useState<ProviderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [form, setForm] = useState({
    name: 'Azure OpenAI Primary',
    providerType: 'azure_openai' as 'azure_openai' | 'gemini' | 'simulator',
    endpoint: '',
    apiKey: '',
    authMethod: 'api_key' as 'api_key' | 'entra_id' | 'managed_identity',
    deploymentName: '',
    apiVersion: '2025-01-01-preview',
    apiMode: 'chat_completions' as 'chat_completions' | 'responses',
    defaultChatModel: 'gpt-4o',
    embeddingDeployment: '',
    reasoningModel: '',
    visionModel: '',
    fallbackModel: '',
    contextWindow: 128000,
    maxOutputTokens: 4096,
    temperature: 0.3,
    reasoningEffort: '',
    timeoutMs: 30000,
    retryCount: 2,
    streamingEnabled: true,
    autoRoutingEnabled: true,
    priority: 1,
    isDefault: true,
    enabled: true,
  });

  const loadProviders = async () => {
    setLoading(true);
    try {
      const res = await api.get<{ providers: ProviderRow[] }>('/api/providers');
      setProviders(res.providers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load AI providers.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadProviders();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSuccessMsg('');
    try {
      if (editingId) {
        const payload = { ...form, apiKey: form.apiKey.trim() || undefined };
        await api.put(`/api/providers/${editingId}`, payload);
        setSuccessMsg('Provider configuration updated and credential encrypted server-side.');
      } else {
        await api.post('/api/providers', form);
        setSuccessMsg('AI Provider saved with AES-256-GCM encrypted credentials.');
      }
      setShowForm(false);
      setEditingId(null);
      setForm((f) => ({ ...f, apiKey: '' }));
      await loadProviders();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save provider.');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (
    id: string,
    testType: 'connection' | 'chat' | 'embedding' | 'streaming' | 'tool_calling'
  ) => {
    setTestingId(`${id}:${testType}`);
    setTestResult(null);
    setError('');
    try {
      const res = await api.post<{ result: TestResult }>(`/api/providers/${id}/test`, { testType });
      setTestResult(res.result);
      await loadProviders();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setTestingId(null);
    }
  };

  const startEdit = (p: ProviderRow) => {
    setEditingId(p.id);
    setForm({
      name: p.name,
      providerType: p.provider_type,
      endpoint: p.endpoint,
      apiKey: '',
      authMethod: p.auth_method,
      deploymentName: p.deployment_name,
      apiVersion: p.api_version,
      apiMode: p.api_mode,
      defaultChatModel: p.default_chat_model,
      embeddingDeployment: p.embedding_deployment || '',
      reasoningModel: p.reasoning_model || '',
      visionModel: p.vision_model || '',
      fallbackModel: p.fallback_model || '',
      contextWindow: p.context_window,
      maxOutputTokens: p.max_output_tokens,
      temperature: p.temperature ?? 0.3,
      reasoningEffort: p.reasoning_effort || '',
      timeoutMs: p.timeout_ms,
      retryCount: p.retry_count,
      streamingEnabled: p.streaming_enabled === 1,
      autoRoutingEnabled: p.auto_routing_enabled === 1,
      priority: p.priority,
      isDefault: p.is_default === 1,
      enabled: p.enabled === 1,
    });
    setShowForm(true);
  };

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold">AI Provider Center</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Configure Azure OpenAI deployments, encrypt API keys server-side, and run real connection diagnostics.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditingId(null);
            setShowForm(!showForm);
          }}
          className="flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>{showForm ? 'Close Form' : 'Add Azure OpenAI Provider'}</span>
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {successMsg && (
        <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-700 dark:text-emerald-300">
          {successMsg}
        </div>
      )}

      {testResult && (
        <div
          className={`p-4 rounded-xl border text-xs space-y-1 ${
            testResult.success
              ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
              : 'border-red-300 dark:border-red-800 bg-red-50/70 dark:bg-red-950/30 text-red-900 dark:text-red-200'
          }`}
        >
          <div className="flex items-center justify-between font-semibold">
            <div className="flex items-center gap-2">
              {testResult.success ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
              <span>
                Real Provider Test ({testResult.testType}): {testResult.success ? 'PASSED' : 'FAILED'}
              </span>
            </div>
            <span className="font-mono tabular-nums">{testResult.latencyMs} ms</span>
          </div>
          <p>{testResult.detail}</p>
        </div>
      )}

      {showForm && (
        <form
          onSubmit={handleSave}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
        >
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
            <h2 className="font-display text-base font-semibold">
              {editingId ? 'Edit Provider & Rotate Credentials' : 'New AI Provider Configuration'}
            </h2>
            <span className="text-[11px] text-slate-500 flex items-center gap-1">
              <Shield className="w-3.5 h-3.5 text-blue-600" /> AES-256-GCM Encrypted Server-Side
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Provider Name</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Provider Type</label>
              <select
                value={form.providerType}
                onChange={(e) =>
                  setForm({ ...form, providerType: e.target.value as 'azure_openai' | 'gemini' | 'simulator' })
                }
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="azure_openai">Azure OpenAI</option>
                <option value="gemini">Google Gemini</option>
                <option value="simulator">Load/Eval Simulator (No AI Cost)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Authentication Method</label>
              <select
                value={form.authMethod}
                onChange={(e) =>
                  setForm({ ...form, authMethod: e.target.value as 'api_key' | 'entra_id' | 'managed_identity' })
                }
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="api_key">Azure API Key</option>
                <option value="entra_id">Microsoft Entra ID Bearer Token</option>
                <option value="managed_identity">Managed Identity Token</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Azure Resource Endpoint</label>
              <input
                type="text"
                required
                value={form.endpoint}
                onChange={(e) => setForm({ ...form, endpoint: e.target.value })}
                placeholder="https://your-resource.openai.azure.com"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                {editingId ? 'New API Key / Token (leave blank to keep existing)' : 'Azure API Key / Entra Token'}
              </label>
              <div className="relative">
                <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="password"
                  required={!editingId && form.providerType === 'azure_openai' && form.authMethod === 'api_key'}
                  value={form.apiKey}
                  onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                  placeholder={editingId ? '•••••••• (unchanged)' : 'Enter secret key (never exposed to browser)'}
                  className="w-full pl-9 pr-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Primary Deployment Name</label>
              <input
                type="text"
                required
                value={form.deploymentName}
                onChange={(e) => setForm({ ...form, deploymentName: e.target.value })}
                placeholder="gpt-4o"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Default Chat Model</label>
              <input
                type="text"
                required
                value={form.defaultChatModel}
                onChange={(e) => setForm({ ...form, defaultChatModel: e.target.value })}
                placeholder="gpt-4o"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">API Mode</label>
              <select
                value={form.apiMode}
                onChange={(e) => setForm({ ...form, apiMode: e.target.value as 'chat_completions' | 'responses' })}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="chat_completions">Chat Completions API</option>
                <option value="responses">Azure Responses API (v1)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">API Version</label>
              <input
                type="text"
                value={form.apiVersion}
                onChange={(e) => setForm({ ...form, apiVersion: e.target.value })}
                placeholder="2025-01-01-preview"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Embedding Deployment</label>
              <input
                type="text"
                value={form.embeddingDeployment}
                onChange={(e) => setForm({ ...form, embeddingDeployment: e.target.value })}
                placeholder="text-embedding-3-small"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Optional Reasoning Model</label>
              <input
                type="text"
                value={form.reasoningModel}
                onChange={(e) => setForm({ ...form, reasoningModel: e.target.value })}
                placeholder="o3-mini"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Optional Vision Model</label>
              <input
                type="text"
                value={form.visionModel}
                onChange={(e) => setForm({ ...form, visionModel: e.target.value })}
                placeholder="gpt-4o"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Optional Fast/Fallback Model</label>
              <input
                type="text"
                value={form.fallbackModel}
                onChange={(e) => setForm({ ...form, fallbackModel: e.target.value })}
                placeholder="gpt-4o-mini"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Context Window</label>
              <input
                type="number"
                value={form.contextWindow}
                onChange={(e) => setForm({ ...form, contextWindow: Number(e.target.value) })}
                className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Max Output Tokens</label>
              <input
                type="number"
                value={form.maxOutputTokens}
                onChange={(e) => setForm({ ...form, maxOutputTokens: Number(e.target.value) })}
                className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Temperature</label>
              <input
                type="number"
                step="0.1"
                min="0"
                max="2"
                value={form.temperature}
                onChange={(e) => setForm({ ...form, temperature: Number(e.target.value) })}
                className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Timeout (ms)</label>
              <input
                type="number"
                value={form.timeoutMs}
                onChange={(e) => setForm({ ...form, timeoutMs: Number(e.target.value) })}
                className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Reasoning Effort</label>
              <select
                value={form.reasoningEffort}
                onChange={(e) => setForm({ ...form, reasoningEffort: e.target.value })}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">Default / N/A</option>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.streamingEnabled}
                onChange={(e) => setForm({ ...form, streamingEnabled: e.target.checked })}
              />
              <span>Enable Real-Time Streaming</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.autoRoutingEnabled}
                onChange={(e) => setForm({ ...form, autoRoutingEnabled: e.target.checked })}
              />
              <span>Intelligent Model Auto-Routing</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isDefault}
                onChange={(e) => setForm({ ...form, isDefault: e.target.checked })}
              />
              <span>Set as Default Tenant Provider</span>
            </label>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium disabled:opacity-50"
            >
              {saving ? 'Encrypting & Saving...' : 'Save Provider Configuration'}
            </button>
          </div>
        </form>
      )}

      {/* Provider Cards */}
      {loading ? (
        <div className="p-8 text-center text-xs text-slate-500">Loading provider configurations...</div>
      ) : providers.length === 0 ? (
        <div className="p-10 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2">
          <p className="text-sm font-medium">No AI providers configured for this tenant</p>
          <p className="text-xs text-slate-500">
            Click &ldquo;Add Azure OpenAI Provider&rdquo; to enter your endpoint, deployment, and encrypted API key.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {providers.map((p) => (
            <div
              key={p.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-display font-semibold text-base">{p.name}</h3>
                    {p.is_default === 1 && (
                      <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400">
                        · Default
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 font-mono mt-0.5">
                    {p.provider_type} · {p.api_mode} · {p.deployment_name} · {p.endpoint}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Credential: <span className="font-mono">{p.masked_key || 'server-env'}</span> · Health:{' '}
                    <span
                      className={
                        p.health_status === 'healthy'
                          ? 'text-emerald-600 font-medium'
                          : p.health_status === 'error'
                          ? 'text-red-600 font-medium'
                          : 'text-amber-600 font-medium'
                      }
                    >
                      {p.health_status}
                    </span>
                    {p.last_tested_at ? ` · Tested ${new Date(p.last_tested_at).toLocaleString()}` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {p.is_default !== 1 && (
                    <button
                      type="button"
                      onClick={async () => {
                        await api.post(`/api/providers/${p.id}/default`);
                        await loadProviders();
                      }}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      Set Default
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => startEdit(p)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Edit / Rotate Key
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${p.name}`}
                    onClick={async () => {
                      await api.delete(`/api/providers/${p.id}`);
                      await loadProviders();
                    }}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {p.last_error && (
                <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-[11px] font-mono text-red-700 dark:text-red-300">
                  Last Error: {p.last_error}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                {(['connection', 'chat', 'streaming', 'tool_calling', 'embedding'] as const).map((tType) => {
                  const busy = testingId === `${p.id}:${tType}`;
                  return (
                    <button
                      key={tType}
                      type="button"
                      disabled={Boolean(testingId)}
                      onClick={() => void handleTest(p.id, tType)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium disabled:opacity-50"
                    >
                      {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3 text-blue-600" />}
                      <span>Test {tType.replace('_', ' ')}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
