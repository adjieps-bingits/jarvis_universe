import React, { useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  Building2,
  Check,
  Code2,
  Copy,
  Database,
  FileCheck2,
  Globe,
  KeyRound,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  Users,
  Webhook,
} from 'lucide-react';
import { api } from '../api/client';
import type { AuthSessionUser } from '../../shared/types';

export const OverviewDashboard: React.FC<{
  user: AuthSessionUser;
  onNavigate: (nav: string) => void;
}> = ({ user, onNavigate }) => {
  const [stats, setStats] = useState<{
    agents: number;
    kbs: number;
    tools: number;
    conversations: number;
    costUsd: number;
    p95Ms: number | null;
  }>({ agents: 0, kbs: 0, tools: 0, conversations: 0, costUsd: 0, p95Ms: null });

  useEffect(() => {
    void (async () => {
      try {
        const [ag, kb, tl, mon, us] = await Promise.all([
          api.get<{ agents: unknown[] }>('/api/agents'),
          api.get<{ knowledgeBases: unknown[] }>('/api/knowledge-bases'),
          api.get<{ tools: unknown[] }>('/api/tools'),
          api.get<{ performance: { p95DurationMs: number | null }; businessAnalytics: { totalConversations: number } }>(
            '/api/monitoring/overview'
          ),
          api.get<{ summary: { total_estimated_cost_usd: number } }>('/api/v1/usage'),
        ]);
        setStats({
          agents: ag.agents.length,
          kbs: kb.knowledgeBases.length,
          tools: tl.tools.length,
          conversations: mon.businessAnalytics.totalConversations,
          costUsd: Number(us.summary?.total_estimated_cost_usd ?? 0),
          p95Ms: mon.performance.p95DurationMs,
        });
      } catch {
        // leave default zeros if restricted role
      }
    })();
  }, [user.workspaceId]);

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            {user.tenantName} — Workspace Overview
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Workspace: {user.workspaceName} · Role: <span className="font-mono">{user.tenantRole}</span>
            {user.isDemo ? ' · Interactive Demo Environment' : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('playground')}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
        >
          Open AI Playground
        </button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        {[
          { label: 'Agents', value: String(stats.agents), nav: 'agents', icon: Bot },
          { label: 'Knowledge Bases', value: String(stats.kbs), nav: 'knowledge', icon: Database },
          { label: 'Tools & APIs', value: String(stats.tools), nav: 'tools', icon: Code2 },
          { label: 'Conversations', value: String(stats.conversations), nav: 'monitoring', icon: Activity },
          { label: 'P95 Latency', value: stats.p95Ms != null ? `${stats.p95Ms} ms` : '—', nav: 'monitoring', icon: Activity },
          { label: 'Total AI Spend', value: `$${stats.costUsd.toFixed(4)}`, nav: 'finops', icon: Shield },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.label}
              type="button"
              onClick={() => onNavigate(card.nav)}
              className="text-left p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-400 transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>{card.label}</span>
                <Icon className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
                {card.value}
              </div>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
          <div className="text-sm font-semibold text-slate-900 dark:text-white">1. Connect Azure OpenAI</div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Configure your Azure OpenAI endpoint, deployment, and embedding model with AES-256-GCM server-side credential encryption and live diagnostics.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('providers')}
            className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            Open AI Provider Center →
          </button>
        </div>
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
          <div className="text-sm font-semibold text-slate-900 dark:text-white">2. Ground with Knowledge & Tools</div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Upload XLSX/PDF/DOCX documents or import OpenAPI & cURL integrations with Risk Level 0–4 human approval controls.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('knowledge')}
            className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            Open Knowledge Hub →
          </button>
        </div>
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
          <div className="text-sm font-semibold text-slate-900 dark:text-white">3. Embed & Integrate via API</div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Issue scoped `jrv_live_` server keys, test `/api/v1` endpoints against OpenAPI 3.1, or embed `/widget.js` on external websites.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('api')}
            className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            Open API & Widget Docs →
          </button>
        </div>
      </div>
    </div>
  );
};

export const ChannelsWidgetView: React.FC = () => {
  const [widgets, setWidgets] = useState<
    Array<{
      id: string;
      name: string;
      agent_name: string;
      public_widget_key: string;
      welcome_message: string;
      session_count: number;
      enabled: number;
    }>
  >([]);
  const [agents, setAgents] = useState<Array<{ id: string; name: string }>>([]);
  const [form, setForm] = useState({ name: '', agentId: '', welcomeMessage: 'Hello! How can I assist you today?' });
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = async () => {
    try {
      const [wRes, aRes] = await Promise.all([
        api.get<{ widgets: typeof widgets }>('/api/widgets'),
        api.get<{ agents: Array<{ id: string; name: string }> }>('/api/agents'),
      ]);
      setWidgets(wRes.widgets);
      setAgents(aRes.agents);
      if (!form.agentId && aRes.agents[0]) setForm((f) => ({ ...f, agentId: aRes.agents[0].id }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load widgets.');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/api/widgets', form);
      setForm((f) => ({ ...f, name: '' }));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create widget.');
    }
  };

  const handleRotate = async (id: string) => {
    await api.post(`/api/widgets/${id}/rotate-key`, {});
    await load();
  };

  const handleDelete = async (id: string) => {
    await api.delete(`/api/widgets/${id}`);
    await load();
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://your-jarvis-host';

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">Channels & Website Embed Widget</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Generate public website widget keys and copy a zero-dependency script tag for customer-facing embeds.
        </p>
      </div>
      {error && <div className="p-3 rounded-lg bg-red-50 text-xs text-red-700">{error}</div>}

      <form
        onSubmit={handleCreate}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 grid grid-cols-1 md:grid-cols-4 gap-3 text-xs"
      >
        <input
          required
          value={form.name}
          onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          placeholder="Widget Name (e.g. Help Center)"
          className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
        />
        <select
          value={form.agentId}
          onChange={(e) => setForm((f) => ({ ...f, agentId: e.target.value }))}
          className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
        >
          {agents.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </select>
        <input
          value={form.welcomeMessage}
          onChange={(e) => setForm((f) => ({ ...f, welcomeMessage: e.target.value }))}
          placeholder="Welcome message"
          className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
        />
        <button
          type="submit"
          className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium cursor-pointer"
        >
          Create Widget
        </button>
      </form>

      <div className="space-y-3">
        {widgets.map((w) => {
          const snippet = `<script src="${origin}/widget.js" data-widget-key="${w.public_widget_key}" data-host="${origin}" defer></script>`;
          return (
            <div
              key={w.id}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <Globe className="w-4 h-4 text-blue-600" />
                    {w.name}
                  </div>
                  <div className="text-xs text-slate-500 font-mono">
                    Agent: {w.agent_name} · Key: {w.public_widget_key} · Sessions: {w.session_count}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleRotate(w.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 text-xs cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Rotate Key
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(w.id)}
                    className="p-1.5 text-slate-400 hover:text-red-500 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono">
                <code className="overflow-x-auto whitespace-nowrap">{snippet}</code>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(snippet);
                    setCopiedKey(w.id);
                    setTimeout(() => setCopiedKey(null), 1500);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 shrink-0 cursor-pointer"
                >
                  {copiedKey === w.id ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  Copy
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const ApiDeveloperView: React.FC = () => {
  const [keys, setKeys] = useState<
    Array<{ id: string; name: string; key_prefix: string; scopes_json: string; revoked_at: string | null; created_at: string }>
  >([]);
  const [agents, setAgents] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedAgentId, setSelectedAgentId] = useState('');
  const [keyName, setKeyName] = useState('');
  const [newRawKey, setNewRawKey] = useState<string | null>(null);
  const [openapi, setOpenapi] = useState<Record<string, unknown> | null>(null);
  const [lang, setLang] = useState<'curl' | 'js' | 'python'>('curl');
  const [error, setError] = useState('');

  const load = async () => {
    try {
      const [kRes, aRes, spec] = await Promise.all([
        api.get<{ apiKeys: typeof keys }>('/api/api-keys'),
        api.get<{ agents: Array<{ id: string; name: string }> }>('/api/agents'),
        api.get<Record<string, unknown>>('/api/v1/openapi.json'),
      ]);
      setKeys(kRes.apiKeys);
      setAgents(aRes.agents);
      if (!selectedAgentId && aRes.agents[0]) setSelectedAgentId(aRes.agents[0].id);
      setOpenapi(spec);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load API credentials.');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyName.trim()) return;
    try {
      const res = await api.post<{ rawKey: string }>('/api/api-keys', { name: keyName.trim() });
      setNewRawKey(res.rawKey);
      setKeyName('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create API key.');
    }
  };

  const handleRevoke = async (id: string) => {
    await api.delete(`/api/api-keys/${id}`);
    await load();
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const agentId = selectedAgentId || 'agent-demo-cs';

  const codeSnippet =
    lang === 'curl'
      ? `curl -X POST "${origin}/api/v1/agents/${agentId}/conversations" \\
  -H "Authorization: Bearer YOUR_JRV_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"channel":"api","external_user_id":"cust-101"}'`
      : lang === 'js'
        ? `const conv = await fetch("${origin}/api/v1/agents/${agentId}/conversations", {
  method: "POST",
  headers: {
    "Authorization": "Bearer YOUR_JRV_API_KEY",
    "Content-Type": "application/json"
  },
  body: JSON.stringify({ channel: "api", external_user_id: "cust-101" })
}).then(r => r.json());`
        : `import requests
r = requests.post(
    "${origin}/api/v1/agents/${agentId}/conversations",
    headers={"Authorization": "Bearer YOUR_JRV_API_KEY"},
    json={"channel": "api", "external_user_id": "cust-101"}
)
print(r.json())`;

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">API Management & Live OpenAPI 3.1 Docs</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Issue SHA-256 hashed scoped server API keys (`jrv_live_...`, shown once) and integrate with versioned `/api/v1/*` endpoints.
        </p>
      </div>
      {error && <div className="p-3 rounded-lg bg-red-50 text-xs text-red-700">{error}</div>}

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <form onSubmit={handleCreateKey} className="flex flex-wrap gap-2">
          <input
            required
            value={keyName}
            onChange={(e) => setKeyName(e.target.value)}
            placeholder="Key Name (e.g. ERP Backend Production)"
            className="flex-1 min-w-[220px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5" />
            Generate Scoped API Key
          </button>
        </form>

        {newRawKey && (
          <div className="p-3 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 text-xs space-y-1">
            <div className="font-semibold text-amber-900 dark:text-amber-200">
              Copy this API key now — it is hashed with SHA-256 and cannot be displayed again:
            </div>
            <div className="font-mono select-all text-slate-900 dark:text-white bg-white dark:bg-slate-900 p-2 rounded border border-amber-200 dark:border-amber-800">
              {newRawKey}
            </div>
          </div>
        )}

        <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
          {keys.map((k) => (
            <div key={k.id} className="py-2.5 flex items-center justify-between gap-2">
              <div>
                <div className="font-medium text-slate-900 dark:text-white">{k.name}</div>
                <div className="font-mono text-slate-500">
                  {k.key_prefix}•••••••• · {k.revoked_at ? 'REVOKED' : 'ACTIVE'}
                </div>
              </div>
              {!k.revoked_at && (
                <button
                  type="button"
                  onClick={() => void handleRevoke(k.id)}
                  className="text-red-600 hover:underline cursor-pointer"
                >
                  Revoke
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-semibold text-slate-900 dark:text-white">
            Live Integration Examples
          </div>
          <div className="flex items-center gap-2">
            <select
              value={selectedAgentId}
              onChange={(e) => setSelectedAgentId(e.target.value)}
              className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
            {(['curl', 'js', 'python'] as const).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setLang(l)}
                className={`px-2.5 py-1 rounded text-xs font-mono cursor-pointer ${
                  lang === l ? 'bg-blue-600 text-white' : 'border border-slate-300 dark:border-slate-700'
                }`}
              >
                {l}
              </button>
            ))}
          </div>
        </div>
        <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto">
          {codeSnippet}
        </pre>
      </div>

      {openapi && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-slate-900 dark:text-white">
              OpenAPI 3.1 Contract (`/api/v1/openapi.json`)
            </span>
            <a
              href="/api/v1/openapi.json"
              target="_blank"
              rel="noreferrer"
              className="text-xs text-blue-600 hover:underline"
            >
              Open Raw JSON
            </a>
          </div>
          <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-72">
            {JSON.stringify(openapi, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
};

export const GovernanceAdminView: React.FC<{ user: AuthSessionUser }> = ({ user }) => {
  const [tab, setTab] = useState<'users' | 'workspaces' | 'audit' | 'webhooks' | 'memories' | 'tenants'>(
    user.platformRole ? 'tenants' : 'users'
  );
  const [users, setUsers] = useState<Array<{ id: string; name: string; email: string; tenant_role: string }>>([]);
  const [workspaces, setWorkspaces] = useState<Array<{ id: string; name: string; environment: string }>>([]);
  const [logs, setLogs] = useState<Array<{ id: string; action: string; resource_type: string; created_at: string }>>([]);
  const [webhooks, setWebhooks] = useState<Array<{ id: string; name: string; url: string; enabled: number }>>([]);
  const [memories, setMemories] = useState<Array<{ id: string; memory_key: string; memory_value: string }>>([]);
  const [tenants, setTenants] = useState<
    Array<{ id: string; name: string; industry: string; plan_name: string; agent_count: number; total_spend_usd: number }>
  >([]);

  const [newUser, setNewUser] = useState({ name: '', email: '', password: '', role: 'agent_builder' });
  const [newWs, setNewWs] = useState({ name: '', environment: 'staging' });
  const [newWh, setNewWh] = useState({ name: '', url: '' });
  const [newMem, setNewMem] = useState({ memoryKey: '', memoryValue: '' });
  const [newTenant, setNewTenant] = useState({ name: '', industry: 'Enterprise' });
  const [error, setError] = useState('');

  const load = async () => {
    setError('');
    try {
      const [u, w, a, wh, m] = await Promise.all([
        api.get<{ users: typeof users }>('/api/users').catch(() => ({ users: [] })),
        api.get<{ workspaces: typeof workspaces }>('/api/workspaces'),
        api.get<{ logs: typeof logs }>('/api/audit-logs').catch(() => ({ logs: [] })),
        api.get<{ webhooks: typeof webhooks }>('/api/webhooks').catch(() => ({ webhooks: [] })),
        api.get<{ memories: typeof memories }>('/api/memories'),
      ]);
      setUsers(u.users);
      setWorkspaces(w.workspaces);
      setLogs(a.logs);
      setWebhooks(wh.webhooks);
      setMemories(m.memories);
      if (user.platformRole === 'platform_owner' || user.platformRole === 'platform_admin') {
        const t = await api.get<{ tenants: typeof tenants }>('/api/tenants');
        setTenants(t.tenants);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load governance data.');
    }
  };

  useEffect(() => {
    void load();
  }, [user.workspaceId]);

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Organization Governance, RBAC & Audit Logs
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Manage tenant workspaces, role-based access control, outbound webhooks, personal AI memory, and audit trails.
          </p>
        </div>
        <div className="flex flex-wrap gap-1 border border-slate-200 dark:border-slate-800 rounded-lg p-1 bg-white dark:bg-slate-900">
          {[
            ...(user.platformRole ? [{ id: 'tenants' as const, label: 'Tenants', icon: Building2 }] : []),
            { id: 'users' as const, label: 'Users & RBAC', icon: Users },
            { id: 'workspaces' as const, label: 'Workspaces', icon: Database },
            { id: 'webhooks' as const, label: 'Webhooks', icon: Webhook },
            { id: 'audit' as const, label: 'Audit Logs', icon: FileCheck2 },
            { id: 'memories' as const, label: 'My Memory', icon: Shield },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                  tab === t.id ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 text-xs text-red-700">{error}</div>}

      {tab === 'tenants' && (
        <div className="space-y-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await api.post('/api/tenants', newTenant);
              setNewTenant({ name: '', industry: 'Enterprise' });
              await load();
            }}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap gap-2 text-xs"
          >
            <input
              required
              value={newTenant.name}
              onChange={(e) => setNewTenant((t) => ({ ...t, name: e.target.value }))}
              placeholder="New Tenant Company Name"
              className="flex-1 min-w-[200px] px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <input
              value={newTenant.industry}
              onChange={(e) => setNewTenant((t) => ({ ...t, industry: e.target.value }))}
              placeholder="Industry"
              className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <button type="submit" className="px-3.5 py-1.5 rounded bg-blue-600 text-white font-medium cursor-pointer">
              Provision Tenant
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Tenant</th>
                  <th className="px-4 py-2.5">Industry</th>
                  <th className="px-4 py-2.5">Plan</th>
                  <th className="px-4 py-2.5">Agents</th>
                  <th className="px-4 py-2.5">AI Spend</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {tenants.map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-2.5 font-medium">{t.name}</td>
                    <td className="px-4 py-2.5">{t.industry}</td>
                    <td className="px-4 py-2.5 font-mono">{t.plan_name || 'Starter'}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">{t.agent_count}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">${Number(t.total_spend_usd || 0).toFixed(4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'users' && (
        <div className="space-y-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await api.post('/api/users', newUser);
              setNewUser({ name: '', email: '', password: '', role: 'agent_builder' });
              await load();
            }}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 grid grid-cols-1 md:grid-cols-5 gap-2 text-xs"
          >
            <input
              required
              value={newUser.name}
              onChange={(e) => setNewUser((u) => ({ ...u, name: e.target.value }))}
              placeholder="Full name"
              className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <input
              required
              type="email"
              value={newUser.email}
              onChange={(e) => setNewUser((u) => ({ ...u, email: e.target.value }))}
              placeholder="Email"
              className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <input
              required
              minLength={8}
              type="password"
              value={newUser.password}
              onChange={(e) => setNewUser((u) => ({ ...u, password: e.target.value }))}
              placeholder="Password (8+)"
              className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <select
              value={newUser.role}
              onChange={(e) => setNewUser((u) => ({ ...u, role: e.target.value }))}
              className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="tenant_admin">tenant_admin</option>
              <option value="agent_builder">agent_builder</option>
              <option value="knowledge_manager">knowledge_manager</option>
              <option value="human_support_agent">human_support_agent</option>
              <option value="analyst">analyst</option>
              <option value="end_user">end_user</option>
            </select>
            <button type="submit" className="px-3 py-1.5 rounded bg-blue-600 text-white font-medium cursor-pointer">
              Invite / Assign
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800 text-xs">
            {users.map((u) => (
              <div key={u.id} className="px-4 py-3 flex items-center justify-between">
                <div>
                  <div className="font-medium text-slate-900 dark:text-white">{u.name}</div>
                  <div className="text-slate-500">{u.email}</div>
                </div>
                <span className="font-mono text-slate-600 dark:text-slate-300">{u.tenant_role}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'workspaces' && (
        <div className="space-y-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await api.post('/api/workspaces', newWs);
              setNewWs({ name: '', environment: 'staging' });
              await load();
            }}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap gap-2 text-xs"
          >
            <input
              required
              value={newWs.name}
              onChange={(e) => setNewWs((w) => ({ ...w, name: e.target.value }))}
              placeholder="Workspace Name"
              className="flex-1 px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <select
              value={newWs.environment}
              onChange={(e) => setNewWs((w) => ({ ...w, environment: e.target.value }))}
              className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="development">development</option>
              <option value="staging">staging</option>
              <option value="production">production</option>
            </select>
            <button type="submit" className="px-3.5 py-1.5 rounded bg-blue-600 text-white font-medium cursor-pointer">
              Create Workspace
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800 text-xs">
            {workspaces.map((w) => (
              <div key={w.id} className="px-4 py-3 flex items-center justify-between">
                <span className="font-medium">{w.name}</span>
                <span className="font-mono text-slate-500">{w.environment} · {w.id}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'webhooks' && (
        <div className="space-y-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await api.post('/api/webhooks', newWh);
              setNewWh({ name: '', url: '' });
              await load();
            }}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap gap-2 text-xs"
          >
            <input
              required
              value={newWh.name}
              onChange={(e) => setNewWh((w) => ({ ...w, name: e.target.value }))}
              placeholder="Webhook Name"
              className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <input
              required
              type="url"
              value={newWh.url}
              onChange={(e) => setNewWh((w) => ({ ...w, url: e.target.value }))}
              placeholder="https://hooks.example.com/jarvis"
              className="flex-1 min-w-[240px] px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
            />
            <button type="submit" className="px-3.5 py-1.5 rounded bg-blue-600 text-white font-medium cursor-pointer">
              Register Webhook
            </button>
          </form>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800 text-xs">
            {webhooks.map((wh) => (
              <div key={wh.id} className="px-4 py-3 flex items-center justify-between">
                <div>
                  <div className="font-medium">{wh.name}</div>
                  <div className="font-mono text-slate-500">{wh.url}</div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await api.delete(`/api/webhooks/${wh.id}`);
                    await load();
                  }}
                  className="text-red-600 hover:underline cursor-pointer"
                >
                  Delete
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Timestamp</th>
                <th className="px-4 py-2.5">Action</th>
                <th className="px-4 py-2.5">Resource</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-2 font-mono text-slate-500">{l.created_at.slice(0, 19).replace('T', ' ')}</td>
                  <td className="px-4 py-2 font-mono">{l.action}</td>
                  <td className="px-4 py-2 font-mono text-slate-500">{l.resource_type}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'memories' && (
        <div className="space-y-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await api.post('/api/memories', newMem);
              setNewMem({ memoryKey: '', memoryValue: '' });
              await load();
            }}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap gap-2 text-xs"
          >
            <input
              required
              value={newMem.memoryKey}
              onChange={(e) => setNewMem((m) => ({ ...m, memoryKey: e.target.value }))}
              placeholder="Preference Key (e.g. response_language)"
              className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <input
              required
              value={newMem.memoryValue}
              onChange={(e) => setNewMem((m) => ({ ...m, memoryValue: e.target.value }))}
              placeholder="Value (e.g. Concise English with tables)"
              className="flex-1 min-w-[220px] px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <button type="submit" className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded bg-blue-600 text-white font-medium cursor-pointer">
              <Plus className="w-3.5 h-3.5" />
              Save Memory
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800 text-xs">
            {memories.map((m) => (
              <div key={m.id} className="px-4 py-3 flex items-center justify-between">
                <div>
                  <span className="font-mono font-semibold">{m.memory_key}:</span> {m.memory_value}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await api.delete(`/api/memories/${m.id}`);
                    await load();
                  }}
                  className="text-red-600 hover:underline cursor-pointer"
                >
                  Delete
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
