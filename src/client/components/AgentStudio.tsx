import React, { useEffect, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Download,
  History,
  Loader2,
  Plus,
  Rocket,
  Save,
  Sparkles,
  AlertTriangle,
} from 'lucide-react';
import { api } from '../api/client';

interface AgentRow {
  id: string;
  name: string;
  description: string;
  template_key: string;
  status: string;
  active_version_id: string;
  version_number: number;
  environment: string;
  instructions: string;
  personality_json: string;
  model_config_json: string;
  knowledge_base_ids_json: string;
  tool_ids_json: string;
  memory_config_json: string;
  permissions_json: string;
  autonomy_config_json: string;
  escalation_config_json: string;
  channels_config_json: string;
  workflow_mode: string;
  workflow_steps_json: string;
  publish_gate_status: string;
  published_at: string | null;
}

interface AgentVersionRow {
  id: string;
  version_number: number;
  environment: string;
  publish_gate_status: string;
  published_at: string | null;
  created_at: string;
}

interface TemplateItem {
  key: string;
  name: string;
  description: string;
  instructions: string;
}

interface KbOption {
  id: string;
  name: string;
}

interface ToolOption {
  id: string;
  name: string;
  operation_id: string;
  risk_level: number;
}

type StudioTab =
  | 'general'
  | 'instructions'
  | 'personality'
  | 'model'
  | 'knowledge'
  | 'tools'
  | 'memory'
  | 'permissions'
  | 'autonomy'
  | 'escalation'
  | 'channels'
  | 'evaluation'
  | 'usage'
  | 'versions';

const STUDIO_TABS: Array<{ id: StudioTab; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'instructions', label: 'Instructions' },
  { id: 'personality', label: 'Personality' },
  { id: 'model', label: 'AI Model' },
  { id: 'knowledge', label: 'Knowledge' },
  { id: 'tools', label: 'Tools' },
  { id: 'memory', label: 'Memory' },
  { id: 'permissions', label: 'Permissions' },
  { id: 'autonomy', label: 'Autonomy' },
  { id: 'escalation', label: 'Escalation' },
  { id: 'channels', label: 'Channels' },
  { id: 'evaluation', label: 'Evaluation' },
  { id: 'usage', label: 'Usage' },
  { id: 'versions', label: 'Versions' },
];

const ALL_ROLES = [
  'tenant_owner',
  'tenant_admin',
  'agent_builder',
  'knowledge_manager',
  'integration_manager',
  'supervisor',
  'human_support_agent',
  'analyst',
  'end_user',
];

function safeJson<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export const AgentStudio: React.FC<{ onNavigate?: (nav: string) => void }> = ({ onNavigate }) => {
  const [agents, setAgents] = useState<AgentRow[]>([]);
  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  const [kbs, setKbs] = useState<KbOption[]>([]);
  const [tools, setTools] = useState<ToolOption[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [versions, setVersions] = useState<AgentVersionRow[]>([]);
  const [activeTab, setActiveTab] = useState<StudioTab>('general');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Create modal / NL generator
  const [showCreate, setShowCreate] = useState(false);
  const [createMode, setCreateMode] = useState<'template' | 'nl'>('template');
  const [newAgentName, setNewAgentName] = useState('');
  const [newAgentDesc, setNewAgentDesc] = useState('');
  const [selectedTemplate, setSelectedTemplate] = useState('custom');
  const [nlPrompt, setNlPrompt] = useState('');
  const [nlGenerating, setNlGenerating] = useState(false);
  const [nlDraft, setNlDraft] = useState<{
    name: string;
    instructions: string;
    suggestedKnowledge: string[];
    suggestedTools: string[];
    permissionBoundary: string;
    evaluationScenarios: string[];
  } | null>(null);

  // Publish gate modal
  const [publishExceptionOpen, setPublishExceptionOpen] = useState(false);
  const [publishExceptionReason, setPublishExceptionReason] = useState('');
  const [publishGateMsg, setPublishGateMsg] = useState('');

  // Editable form state for active agent
  const [form, setForm] = useState({
    name: '',
    description: '',
    instructions: '',
    workflowMode: 'adaptive',
    personality: { tone: 'professional and clear', empathy: 'moderate', conciseness: 'adaptive', languages: ['en', 'id'] },
    modelConfig: { tier: 'auto', temperature: 0.3, maxSteps: 8, maxToolCalls: 8, maxTokens: 4096 },
    knowledgeBaseIds: [] as string[],
    toolIds: [] as string[],
    memoryConfig: { shortTerm: true, taskMemory: true, autoSummarizeThreshold: 16, userMemoryEnabled: false },
    permissions: { allowedRoles: ['tenant_owner', 'tenant_admin', 'end_user'] },
    autonomyConfig: { defaultMaxAutoRiskLevel: 2, requireApprovalFromLevel: 3 },
    escalationConfig: { allowHumanEscalation: true, escalationEmail: '', confidenceThreshold: 0.45 },
    channelsConfig: { web: true, api: true, widget: false },
    createNewVersion: false,
  });

  const hydrateForm = (ag: AgentRow) => {
    setForm({
      name: ag.name,
      description: ag.description || '',
      instructions: ag.instructions || '',
      workflowMode: ag.workflow_mode || 'adaptive',
      personality: safeJson(ag.personality_json, {
        tone: 'professional and clear',
        empathy: 'moderate',
        conciseness: 'adaptive',
        languages: ['en', 'id'],
      }),
      modelConfig: safeJson(ag.model_config_json, {
        tier: 'auto',
        temperature: 0.3,
        maxSteps: 8,
        maxToolCalls: 8,
        maxTokens: 4096,
      }),
      knowledgeBaseIds: safeJson<string[]>(ag.knowledge_base_ids_json, []),
      toolIds: safeJson<string[]>(ag.tool_ids_json, []),
      memoryConfig: safeJson(ag.memory_config_json, {
        shortTerm: true,
        taskMemory: true,
        autoSummarizeThreshold: 16,
        userMemoryEnabled: false,
      }),
      permissions: safeJson(ag.permissions_json, {
        allowedRoles: ['tenant_owner', 'tenant_admin', 'end_user'],
      }),
      autonomyConfig: safeJson(ag.autonomy_config_json, {
        defaultMaxAutoRiskLevel: 2,
        requireApprovalFromLevel: 3,
      }),
      escalationConfig: safeJson(ag.escalation_config_json, {
        allowHumanEscalation: true,
        escalationEmail: '',
        confidenceThreshold: 0.45,
      }),
      channelsConfig: safeJson(ag.channels_config_json, {
        web: true,
        api: true,
        widget: false,
      }),
      createNewVersion: false,
    });
  };

  const loadAll = async (preserveSelection?: string) => {
    setLoading(true);
    try {
      const [agRes, tplRes, kbRes, toolRes] = await Promise.all([
        api.get<{ agents: AgentRow[] }>('/api/agents'),
        api.get<{ templates: TemplateItem[] }>('/api/templates'),
        api.get<{ knowledgeBases: KbOption[] }>('/api/knowledge-bases'),
        api.get<{ tools: ToolOption[] }>('/api/tools'),
      ]);
      setAgents(agRes.agents);
      setTemplates(tplRes.templates);
      setKbs(kbRes.knowledgeBases);
      setTools(toolRes.tools);

      const targetId = preserveSelection || selectedId || agRes.agents[0]?.id || null;
      if (targetId) {
        const found = agRes.agents.find((a) => a.id === targetId) || agRes.agents[0];
        if (found) {
          setSelectedId(found.id);
          hydrateForm(found);
          const detail = await api.get<{ versions: AgentVersionRow[] }>(`/api/agents/${found.id}`);
          setVersions(detail.versions);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Agent Studio.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const selectAgent = async (ag: AgentRow) => {
    setSelectedId(ag.id);
    hydrateForm(ag);
    setMessage('');
    setError('');
    try {
      const detail = await api.get<{ versions: AgentVersionRow[] }>(`/api/agents/${ag.id}`);
      setVersions(detail.versions);
    } catch {
      setVersions([]);
    }
  };

  const handleSave = async () => {
    if (!selectedId) return;
    setSaving(true);
    setMessage('');
    setError('');
    try {
      await api.put(`/api/agents/${selectedId}`, form);
      setMessage(
        form.createNewVersion
          ? 'Saved as a new immutable draft version.'
          : 'Agent configuration updated.'
      );
      await loadAll(selectedId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save agent.');
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async (exceptionReason?: string) => {
    if (!selectedId) return;
    setError('');
    setMessage('');
    try {
      await api.post(`/api/agents/${selectedId}/publish`, {
        exceptionReason: exceptionReason || undefined,
      });
      setPublishExceptionOpen(false);
      setPublishExceptionReason('');
      setMessage('Agent published to live environment.');
      await loadAll(selectedId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Publish failed.';
      if (msg.toLowerCase().includes('publish gate')) {
        setPublishGateMsg(msg);
        setPublishExceptionOpen(true);
      } else {
        setError(msg);
      }
    }
  };

  const handleRollback = async (versionId: string) => {
    if (!selectedId) return;
    setError('');
    try {
      await api.post(`/api/agents/${selectedId}/rollback`, { versionId });
      setMessage('Rolled back active version.');
      await loadAll(selectedId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rollback failed.');
    }
  };

  const handleExport = async () => {
    if (!selectedId) return;
    try {
      const data = await api.get<Record<string, unknown>>(`/api/agents/${selectedId}/export`);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${form.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-config.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const handleCreateAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const created = await api.post<{ id: string }>('/api/agents', {
        name: createMode === 'nl' && nlDraft ? nlDraft.name : newAgentName,
        description: newAgentDesc,
        templateKey: selectedTemplate,
        instructions: createMode === 'nl' && nlDraft ? nlDraft.instructions : undefined,
      });
      setShowCreate(false);
      setNewAgentName('');
      setNewAgentDesc('');
      setNlDraft(null);
      setNlPrompt('');
      setMessage('New agent created.');
      await loadAll(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create agent.');
    }
  };

  const handleGenerateNL = async () => {
    if (!nlPrompt.trim()) return;
    setNlGenerating(true);
    setError('');
    try {
      const res = await api.post<{ generated: NonNullable<typeof nlDraft>; source: string }>(
        '/api/agents/generate-config',
        { description: nlPrompt }
      );
      setNlDraft(res.generated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate agent draft.');
    } finally {
      setNlGenerating(false);
    }
  };

  const activeAgent = agents.find((a) => a.id === selectedId) || null;

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            Agent Studio
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Configure adaptive instructions, LLM routing, grounded knowledge, tool permissions, and release versions.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setCreateMode('nl');
              setShowCreate(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            AI Agent Generator
          </button>
          <button
            type="button"
            onClick={() => {
              setCreateMode('template');
              setShowCreate(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            New Agent
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {message && (
        <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-sm text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}

      {showCreate && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setCreateMode('template')}
                className={`text-xs font-medium px-2.5 py-1.5 rounded-md cursor-pointer ${
                  createMode === 'template'
                    ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                From Industry Template
              </button>
              <button
                type="button"
                onClick={() => setCreateMode('nl')}
                className={`text-xs font-medium px-2.5 py-1.5 rounded-md cursor-pointer ${
                  createMode === 'nl'
                    ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Natural-Language Generator
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
            >
              Close
            </button>
          </div>

          {createMode === 'nl' ? (
            <div className="space-y-3">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Describe what this agent should do, what policies it follows, and what systems it connects to:
              </label>
              <textarea
                rows={3}
                value={nlPrompt}
                onChange={(e) => setNlPrompt(e.target.value)}
                placeholder="e.g., Create a procurement compliance assistant that checks vendor SOPs, looks up PO approval thresholds, and sends supplier notifications only after finance approval."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white"
              />
              <button
                type="button"
                onClick={handleGenerateNL}
                disabled={nlGenerating || !nlPrompt.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium disabled:opacity-50 cursor-pointer"
              >
                {nlGenerating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Generate Configuration Draft
              </button>

              {nlDraft && (
                <form onSubmit={handleCreateAgent} className="mt-3 p-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 space-y-3">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    Draft: {nlDraft.name}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap">
                    {nlDraft.instructions}
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div>
                      <div className="font-medium text-slate-700 dark:text-slate-300 mb-1">Suggested Knowledge</div>
                      <ul className="list-disc pl-4 text-slate-600 dark:text-slate-400">
                        {nlDraft.suggestedKnowledge.map((k, i) => <li key={i}>{k}</li>)}
                      </ul>
                    </div>
                    <div>
                      <div className="font-medium text-slate-700 dark:text-slate-300 mb-1">Suggested Tools & Boundary</div>
                      <ul className="list-disc pl-4 text-slate-600 dark:text-slate-400">
                        {nlDraft.suggestedTools.map((t, i) => <li key={i}>{t}</li>)}
                      </ul>
                      <div className="mt-1 text-slate-500">{nlDraft.permissionBoundary}</div>
                    </div>
                  </div>
                  <button
                    type="submit"
                    className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
                  >
                    Create Agent from Draft
                  </button>
                </form>
              )}
            </div>
          ) : (
            <form onSubmit={handleCreateAgent} className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Agent Name
                </label>
                <input
                  required
                  value={newAgentName}
                  onChange={(e) => setNewAgentName(e.target.value)}
                  placeholder="e.g. Regional Sales Desk"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Industry Template
                </label>
                <select
                  value={selectedTemplate}
                  onChange={(e) => setSelectedTemplate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white"
                >
                  <option value="custom">Blank Custom Agent</option>
                  {templates.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Description
                </label>
                <input
                  value={newAgentDesc}
                  onChange={(e) => setNewAgentDesc(e.target.value)}
                  placeholder="Mission & scope summary"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div className="md:col-span-3 flex justify-end">
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
                >
                  Create Agent
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {publishExceptionOpen && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4 space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
            <div className="text-sm text-amber-900 dark:text-amber-200">
              <div className="font-semibold">Publish Gate Requirement</div>
              <p className="text-xs mt-1">{publishGateMsg}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={publishExceptionReason}
              onChange={(e) => setPublishExceptionReason(e.target.value)}
              placeholder="Document authorized exception reason (optional)..."
              className="flex-1 min-w-[240px] px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            />
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('providers')}
                className="px-3 py-1.5 rounded-lg border border-amber-400 text-xs font-medium text-amber-900 dark:text-amber-200 cursor-pointer"
              >
                Configure AI Provider
              </button>
            )}
            <button
              type="button"
              disabled={!publishExceptionReason.trim()}
              onClick={() => void handlePublish(publishExceptionReason)}
              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
            >
              Publish with Exception
            </button>
            <button
              type="button"
              onClick={() => setPublishExceptionOpen(false)}
              className="px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-400 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Agent List */}
        <div className="lg:col-span-4 space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1">
            Workspace Agents ({agents.length})
          </div>
          {loading ? (
            <div className="text-sm text-slate-500 p-4">Loading agents...</div>
          ) : (
            <div className="space-y-2">
              {agents.map((ag) => {
                const active = ag.id === selectedId;
                return (
                  <button
                    key={ag.id}
                    type="button"
                    onClick={() => void selectAgent(ag)}
                    className={`w-full text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                      active
                        ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2 truncate">
                        <Bot className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                        <span className="truncate">{ag.name}</span>
                      </span>
                      <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                        v{ag.version_number} · {ag.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                      {ag.description || 'No description'}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 14-Tab Agent Configurator */}
        <div className="lg:col-span-8">
          {!activeAgent ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500">
              Select or create an agent to configure its runtime behavior.
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              {/* Top Action Bar */}
              <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    {activeAgent.name}
                  </div>
                  <div className="text-xs text-slate-500 font-mono tabular-nums">
                    ID: {activeAgent.id} · Version {activeAgent.version_number} ({activeAgent.environment}) · Gate: {activeAgent.publish_gate_status}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExport}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSave()}
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => void handlePublish()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Rocket className="w-3.5 h-3.5" />
                    Publish
                  </button>
                </div>
              </div>

              {/* Tab Navigation */}
              <div className="px-4 pt-2 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1 overflow-x-auto">
                {STUDIO_TABS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      activeTab === t.id
                        ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                        : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {/* Tab Content */}
              <div className="p-5 space-y-4">
                {activeTab === 'general' && (
                  <div className="space-y-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Agent Name
                      </label>
                      <input
                        value={form.name}
                        onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Description & Scope
                      </label>
                      <textarea
                        rows={3}
                        value={form.description}
                        onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Execution Workflow Mode
                      </label>
                      <select
                        value={form.workflowMode}
                        onChange={(e) => setForm((f) => ({ ...f, workflowMode: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white"
                      >
                        <option value="adaptive">Adaptive LLM Planner (Recommended)</option>
                        <option value="guided">Guided Step Checklist + Adaptive Recovery</option>
                      </select>
                    </div>
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={form.createNewVersion}
                        onChange={(e) => setForm((f) => ({ ...f, createNewVersion: e.target.checked }))}
                      />
                      Save changes as a new version snapshot instead of updating current draft
                    </label>
                  </div>
                )}

                {activeTab === 'instructions' && (
                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      System Instructions (LLM Intelligence Prompt)
                    </label>
                    <textarea
                      rows={12}
                      value={form.instructions}
                      onChange={(e) => setForm((f) => ({ ...f, instructions: e.target.value }))}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono text-slate-900 dark:text-white"
                    />
                    <p className="text-xs text-slate-500">
                      JARVIS executes genuine model reasoning over these instructions, connected knowledge, and tool schemas without hardcoded replies.
                    </p>
                  </div>
                )}

                {activeTab === 'personality' && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Tone</label>
                      <input
                        value={form.personality.tone}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, personality: { ...f.personality, tone: e.target.value } }))
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Empathy</label>
                      <select
                        value={form.personality.empathy}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, personality: { ...f.personality, empathy: e.target.value } }))
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white"
                      >
                        <option value="concise">Concise / Direct</option>
                        <option value="moderate">Moderate / Balanced</option>
                        <option value="high">High / Consultative</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Conciseness</label>
                      <select
                        value={form.personality.conciseness}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, personality: { ...f.personality, conciseness: e.target.value } }))
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white"
                      >
                        <option value="brief">Brief</option>
                        <option value="adaptive">Adaptive</option>
                        <option value="detailed">Detailed</option>
                      </select>
                    </div>
                  </div>
                )}

                {activeTab === 'model' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Intelligent Routing Tier
                      </label>
                      <select
                        value={form.modelConfig.tier}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, modelConfig: { ...f.modelConfig, tier: e.target.value } }))
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white"
                      >
                        <option value="auto">Auto (Intelligent Task Routing)</option>
                        <option value="fast">Fast Tier</option>
                        <option value="standard">Standard Tier</option>
                        <option value="reasoning">Deep Reasoning Tier</option>
                        <option value="vision">Multimodal Vision Tier</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Temperature
                      </label>
                      <input
                        type="number"
                        step="0.05"
                        min="0"
                        max="2"
                        value={form.modelConfig.temperature}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            modelConfig: { ...f.modelConfig, temperature: Number(e.target.value) },
                          }))
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Max Reasoning Steps (Loop Guard)
                      </label>
                      <input
                        type="number"
                        min="1"
                        max="20"
                        value={form.modelConfig.maxSteps}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            modelConfig: { ...f.modelConfig, maxSteps: Number(e.target.value) },
                          }))
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Max Output Tokens
                      </label>
                      <input
                        type="number"
                        min="256"
                        max="32768"
                        value={form.modelConfig.maxTokens}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            modelConfig: { ...f.modelConfig, maxTokens: Number(e.target.value) },
                          }))
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>
                )}

                {activeTab === 'knowledge' && (
                  <div className="space-y-2">
                    <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Connected Knowledge Bases ({form.knowledgeBaseIds.length} selected)
                    </div>
                    {kbs.length === 0 ? (
                      <div className="text-xs text-slate-500">No knowledge bases in this workspace yet.</div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {kbs.map((kb) => {
                          const checked = form.knowledgeBaseIds.includes(kb.id);
                          return (
                            <label
                              key={kb.id}
                              className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-200 cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setForm((f) => ({
                                    ...f,
                                    knowledgeBaseIds: e.target.checked
                                      ? [...f.knowledgeBaseIds, kb.id]
                                      : f.knowledgeBaseIds.filter((id) => id !== kb.id),
                                  }))
                                }
                              />
                              <span className="font-medium">{kb.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {activeTab === 'tools' && (
                  <div className="space-y-2">
                    <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Authorized Tools & API Integrations ({form.toolIds.length} attached)
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {tools.map((t) => {
                        const checked = form.toolIds.includes(t.id);
                        return (
                          <label
                            key={t.id}
                            className="flex items-center justify-between gap-2 p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-200 cursor-pointer"
                          >
                            <span className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setForm((f) => ({
                                    ...f,
                                    toolIds: e.target.checked
                                      ? [...f.toolIds, t.id]
                                      : f.toolIds.filter((id) => id !== t.id),
                                  }))
                                }
                              />
                              <span>
                                <span className="font-medium block">{t.name}</span>
                                <span className="font-mono text-[11px] text-slate-500">{t.operation_id}</span>
                              </span>
                            </span>
                            <span className="font-mono text-[11px] text-slate-500 shrink-0">
                              Risk L{t.risk_level}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                {activeTab === 'memory' && (
                  <div className="space-y-3">
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={form.memoryConfig.shortTerm}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, memoryConfig: { ...f.memoryConfig, shortTerm: e.target.checked } }))
                        }
                      />
                      Short-Term Conversation Context Window
                    </label>
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={form.memoryConfig.taskMemory}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, memoryConfig: { ...f.memoryConfig, taskMemory: e.target.checked } }))
                        }
                      />
                      Automatic Long-Conversation Compaction Summary
                    </label>
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={form.memoryConfig.userMemoryEnabled}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            memoryConfig: { ...f.memoryConfig, userMemoryEnabled: e.target.checked },
                          }))
                        }
                      />
                      Long-Term User Preference Memory (opt-in, tenant-isolated)
                    </label>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Auto-Summarize After Messages
                      </label>
                      <input
                        type="number"
                        min={6}
                        max={60}
                        value={form.memoryConfig.autoSummarizeThreshold}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            memoryConfig: { ...f.memoryConfig, autoSummarizeThreshold: Number(e.target.value) },
                          }))
                        }
                        className="w-40 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>
                )}

                {activeTab === 'permissions' && (
                  <div className="space-y-2">
                    <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Tenant Roles Authorized to Invoke This Agent
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                      {ALL_ROLES.map((role) => {
                        const checked = form.permissions.allowedRoles.includes(role);
                        return (
                          <label
                            key={role}
                            className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-700 dark:text-slate-300 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setForm((f) => ({
                                  ...f,
                                  permissions: {
                                    allowedRoles: e.target.checked
                                      ? [...f.permissions.allowedRoles, role]
                                      : f.permissions.allowedRoles.filter((r) => r !== role),
                                  },
                                }))
                              }
                            />
                            {role}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                {activeTab === 'autonomy' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Max Autonomous Risk Level (0–2 Recommended)
                      </label>
                      <select
                        value={form.autonomyConfig.defaultMaxAutoRiskLevel}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            autonomyConfig: { ...f.autonomyConfig, defaultMaxAutoRiskLevel: Number(e.target.value) },
                          }))
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white"
                      >
                        <option value={0}>Level 0 — Read-only Reasoning</option>
                        <option value={1}>Level 1 — Read-only Internal/External Queries</option>
                        <option value={2}>Level 2 — Low-risk Drafts & Reports</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Require Human Approval From Level
                      </label>
                      <select
                        value={form.autonomyConfig.requireApprovalFromLevel}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            autonomyConfig: { ...f.autonomyConfig, requireApprovalFromLevel: Number(e.target.value) },
                          }))
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white"
                      >
                        <option value={2}>Level 2+ (Strict)</option>
                        <option value={3}>Level 3+ (Standard Enterprise)</option>
                        <option value={4}>Level 4 Only</option>
                      </select>
                    </div>
                  </div>
                )}

                {activeTab === 'escalation' && (
                  <div className="space-y-3">
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={form.escalationConfig.allowHumanEscalation}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            escalationConfig: { ...f.escalationConfig, allowHumanEscalation: e.target.checked },
                          }))
                        }
                      />
                      Enable built-in `escalate_to_human` runtime tool for handoff to Human Support Console
                    </label>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Supervisor Notification Email (optional)
                      </label>
                      <input
                        value={form.escalationConfig.escalationEmail || ''}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            escalationConfig: { ...f.escalationConfig, escalationEmail: e.target.value },
                          }))
                        }
                        placeholder="support-lead@company.com"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>
                )}

                {activeTab === 'channels' && (
                  <div className="space-y-3">
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={form.channelsConfig.web}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, channelsConfig: { ...f.channelsConfig, web: e.target.checked } }))
                        }
                      />
                      Web Workspace Playground
                    </label>
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={form.channelsConfig.api}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, channelsConfig: { ...f.channelsConfig, api: e.target.checked } }))
                        }
                      />
                      Versioned Public REST API (`/api/v1`)
                    </label>
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={form.channelsConfig.widget}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, channelsConfig: { ...f.channelsConfig, widget: e.target.checked } }))
                        }
                      />
                      Embeddable Website Widget (`/widget.js`)
                    </label>
                  </div>
                )}

                {activeTab === 'evaluation' && (
                  <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300">
                    <p>
                      Evaluation suites validate grounded policy answers, tool calls, citation accuracy, and approval enforcement before production release.
                    </p>
                    {onNavigate && (
                      <button
                        type="button"
                        onClick={() => onNavigate('evaluations')}
                        className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
                      >
                        Open Evaluation Center
                      </button>
                    )}
                  </div>
                )}

                {activeTab === 'usage' && (
                  <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300">
                    <p>
                      All executions for this agent record normalized tokens, pricing version, cost breakdown, and atomic budget checks in the FinOps ledger.
                    </p>
                    {onNavigate && (
                      <button
                        type="button"
                        onClick={() => onNavigate('finops')}
                        className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
                      >
                        Open Usage & FinOps Ledger
                      </button>
                    )}
                  </div>
                )}

                {activeTab === 'versions' && (
                  <div className="space-y-2">
                    {versions.map((v) => (
                      <div
                        key={v.id}
                        className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs"
                      >
                        <div>
                          <div className="font-mono font-semibold text-slate-900 dark:text-white">
                            v{v.version_number} · {v.environment}
                          </div>
                          <div className="text-slate-500 font-mono">
                            Gate: {v.publish_gate_status} · Created {v.created_at.slice(0, 19).replace('T', ' ')}
                          </div>
                        </div>
                        {v.id === activeAgent.active_version_id ? (
                          <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                            Active
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleRollback(v.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs cursor-pointer"
                          >
                            <History className="w-3 h-3" />
                            Rollback
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
