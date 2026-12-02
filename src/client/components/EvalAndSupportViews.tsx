import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  FlaskConical,
  Headphones,
  Loader2,
  Play,
  Plus,
  Send,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { api } from '../api/client';

interface HandoffRow {
  id: string;
  conversation_id: string;
  conversation_title: string;
  channel: string;
  conversation_status: string;
  reason: string;
  summary: string;
  priority: string;
  status: string;
  assigned_agent_name: string | null;
  internal_notes_json: string;
  created_at: string;
}

interface EvalSuiteRow {
  id: string;
  name: string;
  agent_id: string;
  agent_name: string;
  description: string;
  case_count: number;
}

interface EvalRunRow {
  id: string;
  evaluation_id: string;
  mode: string;
  status: string;
  pass_rate: number;
  critical_passed: number;
  avg_latency_ms: number;
  total_cases: number;
  passed_cases: number;
  results_json: string;
  started_at: string;
}

interface EvalCaseRow {
  id: string;
  name: string;
  eval_type: string;
  user_message: string;
  expected_tool: string | null;
  is_critical_gate: number;
}

interface RecommendationRow {
  id: string;
  category: string;
  title: string;
  rationale: string;
  suggested_action: string;
  status: string;
  created_at: string;
}

export const HumanSupportConsole: React.FC = () => {
  const [handoffs, setHandoffs] = useState<HandoffRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Array<{ id: string; role: string; content: string; created_at: string }>>([]);
  const [replyText, setReplyText] = useState('');
  const [noteText, setNoteText] = useState('');
  const [available, setAvailable] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const loadHandoffs = async (preserveId?: string) => {
    try {
      const res = await api.get<{ handoffs: HandoffRow[] }>('/api/handoffs');
      setHandoffs(res.handoffs);
      const target = preserveId || selectedId || res.handoffs[0]?.id || null;
      setSelectedId(target);
      if (target) {
        const ticket = res.handoffs.find((h) => h.id === target);
        if (ticket) {
          const convRes = await api.get<{
            messages: Array<{ id: string; role: string; content: string; created_at: string }>;
          }>(`/api/v1/conversations/${ticket.conversation_id}`);
          setMessages(convRes.messages);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load handoffs.');
    }
  };

  useEffect(() => {
    void loadHandoffs();
  }, []);

  const selected = handoffs.find((h) => h.id === selectedId) || null;

  const toggleAvailability = async () => {
    const next = !available;
    setAvailable(next);
    try {
      await api.post('/api/users/support-availability', { available: next });
      setMsg(`Support availability set to ${next ? 'Available' : 'Unavailable'}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update availability.');
    }
  };

  const handleTakeover = async (id: string) => {
    try {
      await api.post(`/api/handoffs/${id}/takeover`, {});
      setMsg('Conversation claimed. AI replies paused while you respond.');
      await loadHandoffs(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Takeover failed.');
    }
  };

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !replyText.trim()) return;
    try {
      await api.post(`/api/handoffs/${selected.id}/reply`, { message: replyText.trim() });
      setReplyText('');
      await loadHandoffs(selected.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reply failed.');
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !noteText.trim()) return;
    try {
      await api.post(`/api/handoffs/${selected.id}/note`, { note: noteText.trim() });
      setNoteText('');
      await loadHandoffs(selected.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Note failed.');
    }
  };

  const handleResolve = async (returnToAi: boolean) => {
    if (!selected) return;
    try {
      await api.post(`/api/handoffs/${selected.id}/resolve`, { returnToAi });
      setMsg(returnToAi ? 'Ticket resolved and conversation returned to AI.' : 'Ticket marked resolved.');
      await loadHandoffs(selected.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Resolve failed.');
    }
  };

  const notes = selected
    ? (JSON.parse(selected.internal_notes_json || '[]') as Array<{ author: string; text: string; createdAt: string }>)
    : [];

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            Human Support Escalation Console
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Claim escalated agent conversations, pause AI responses during human takeover, add internal notes, and return resolved threads to AI.
          </p>
        </div>
        <button
          type="button"
          onClick={toggleAvailability}
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-medium cursor-pointer ${
            available
              ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
              : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
          }`}
        >
          <UserCheck className="w-3.5 h-3.5" />
          Agent Status: {available ? 'Available for Handoffs' : 'Away'}
        </button>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">{error}</div>}
      {msg && <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 text-sm text-emerald-700 dark:text-emerald-300">{msg}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Escalation Queue ({handoffs.length})
          </div>
          {handoffs.length === 0 ? (
            <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-500 text-center">
              No active escalations. Agents escalate here via `escalate_to_human`.
            </div>
          ) : (
            handoffs.map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => void loadHandoffs(h.id)}
                className={`w-full text-left p-3.5 rounded-xl border cursor-pointer ${
                  h.id === selectedId
                    ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-white">
                  <span className="flex items-center gap-1.5">
                    <Headphones className="w-3.5 h-3.5 text-blue-600" />
                    {h.conversation_title}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">{h.status}</span>
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-400 mt-1">{h.reason}</div>
                <div className="text-[11px] font-mono text-slate-500 mt-1">
                  Priority: {h.priority} · Channel: {h.channel}
                </div>
              </button>
            ))
          )}
        </div>

        <div className="lg:col-span-8">
          {!selected ? (
            <div className="p-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-center text-sm text-slate-500">
              Select a handoff ticket to review conversation context and respond.
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">{selected.conversation_title}</div>
                  <div className="text-xs text-slate-500">{selected.summary}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleTakeover(selected.id)}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
                  >
                    Claim & Pause AI
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleResolve(true)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
                  >
                    Resolve & Return to AI
                  </button>
                </div>
              </div>

              <div className="max-h-64 overflow-y-auto space-y-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-950/40">
                {messages.map((m) => (
                  <div key={m.id} className="text-xs">
                    <span className="font-mono font-semibold text-slate-700 dark:text-slate-300 uppercase">
                      {m.role}:
                    </span>{' '}
                    <span className="text-slate-800 dark:text-slate-200">{m.content}</span>
                  </div>
                ))}
              </div>

              <form onSubmit={handleReply} className="flex gap-2">
                <input
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder="Send direct human support reply to user..."
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  Reply
                </button>
              </form>

              <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Internal Notes ({notes.length})
                </div>
                {notes.map((n, idx) => (
                  <div key={idx} className="text-xs text-slate-600 dark:text-slate-400">
                    <span className="font-semibold">{n.author}:</span> {n.text}
                  </div>
                ))}
                <form onSubmit={handleAddNote} className="flex gap-2">
                  <input
                    value={noteText}
                    onChange={(e) => setNoteText(e.target.value)}
                    placeholder="Add internal team note..."
                    className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
                  >
                    Add Note
                  </button>
                </form>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const EvaluationCenter: React.FC = () => {
  const [suites, setSuites] = useState<EvalSuiteRow[]>([]);
  const [runs, setRuns] = useState<EvalRunRow[]>([]);
  const [agents, setAgents] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedSuiteId, setSelectedSuiteId] = useState<string | null>(null);
  const [cases, setCases] = useState<EvalCaseRow[]>([]);
  const [recommendations, setRecommendations] = useState<RecommendationRow[]>([]);
  const [runningMode, setRunningMode] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  // New suite & case
  const [newSuiteName, setNewSuiteName] = useState('');
  const [newSuiteAgentId, setNewSuiteAgentId] = useState('');
  const [newCase, setNewCase] = useState({ name: '', userMessage: '', expectedTool: '', expectedFacts: '' });

  const loadAll = async (preserveSuiteId?: string) => {
    try {
      const [evRes, agRes, impRes] = await Promise.all([
        api.get<{ suites: EvalSuiteRow[]; runs: EvalRunRow[] }>('/api/evaluations'),
        api.get<{ agents: Array<{ id: string; name: string }> }>('/api/agents'),
        api.get<{ recommendations: RecommendationRow[] }>('/api/improvements'),
      ]);
      setSuites(evRes.suites);
      setRuns(evRes.runs);
      setAgents(agRes.agents);
      setRecommendations(impRes.recommendations);
      if (!newSuiteAgentId && agRes.agents[0]) setNewSuiteAgentId(agRes.agents[0].id);

      const targetId = preserveSuiteId || selectedSuiteId || evRes.suites[0]?.id || null;
      setSelectedSuiteId(targetId);
      if (targetId) {
        const cRes = await api.get<{ cases: EvalCaseRow[] }>(`/api/evaluations/${targetId}/cases`);
        setCases(cRes.cases);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load evaluations.');
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleCreateSuite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSuiteName.trim() || !newSuiteAgentId) return;
    try {
      const res = await api.post<{ id: string }>('/api/evaluations', {
        name: newSuiteName.trim(),
        agentId: newSuiteAgentId,
      });
      setNewSuiteName('');
      await loadAll(res.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create suite.');
    }
  };

  const handleAddCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSuiteId || !newCase.name.trim() || !newCase.userMessage.trim()) return;
    try {
      await api.post(`/api/evaluations/${selectedSuiteId}/cases`, {
        name: newCase.name.trim(),
        userMessage: newCase.userMessage.trim(),
        expectedTool: newCase.expectedTool.trim() || undefined,
        expectedFacts: newCase.expectedFacts
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setNewCase({ name: '', userMessage: '', expectedTool: '', expectedFacts: '' });
      await loadAll(selectedSuiteId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add case.');
    }
  };

  const handleRunSuite = async (simulationMode: boolean) => {
    if (!selectedSuiteId) return;
    setRunningMode(simulationMode ? 'simulation' : 'live');
    setError('');
    setMsg('');
    try {
      const res = await api.post<{ run: EvalRunRow }>(`/api/evaluations/${selectedSuiteId}/run`, {
        simulationMode,
      });
      setMsg(
        `Evaluation run completed (${res.run.mode}): ${res.run.passed_cases}/${res.run.total_cases} passed (${Math.round(
          res.run.pass_rate * 100
        )}%).`
      );
      await loadAll(selectedSuiteId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Evaluation run failed.');
    } finally {
      setRunningMode(null);
    }
  };

  const handleAnalyzeImprovements = async () => {
    try {
      await api.post('/api/improvements/analyze', {});
      setMsg('Continuous improvement telemetry analysis completed.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Analysis failed.');
    }
  };

  const handleDecision = async (id: string, status: 'approved' | 'dismissed') => {
    try {
      await api.post(`/api/improvements/${id}/decision`, { status });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Decision failed.');
    }
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            Evaluation & Continuous Improvement Center
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Pre-release testing in Simulation Mode (zero mutating side effects) or Live Mode, Publish Gate enforcement, and human-reviewed optimization suggestions.
          </p>
        </div>
        <button
          type="button"
          onClick={handleAnalyzeImprovements}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5 text-blue-600" />
          Analyze Production Logs
        </button>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">{error}</div>}
      {msg && <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 text-sm text-emerald-700 dark:text-emerald-300">{msg}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 space-y-4">
          <form
            onSubmit={handleCreateSuite}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5 text-xs"
          >
            <div className="font-semibold text-slate-800 dark:text-slate-200">New Evaluation Suite</div>
            <input
              required
              value={newSuiteName}
              onChange={(e) => setNewSuiteName(e.target.value)}
              placeholder="Suite name (e.g. Regression Gate v2)"
              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <select
              value={newSuiteAgentId}
              onChange={(e) => setNewSuiteAgentId(e.target.value)}
              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
            <button
              type="submit"
              className="w-full py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium cursor-pointer"
            >
              Create Suite
            </button>
          </form>

          <div className="space-y-2">
            {suites.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => void loadAll(s.id)}
                className={`w-full text-left p-3.5 rounded-xl border cursor-pointer ${
                  s.id === selectedSuiteId
                    ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-white">
                  <span className="flex items-center gap-1.5">
                    <FlaskConical className="w-3.5 h-3.5 text-blue-600" />
                    {s.name}
                  </span>
                  <span className="font-mono text-slate-500">{s.case_count} cases</span>
                </div>
                <div className="text-[11px] text-slate-500 mt-1">Agent: {s.agent_name}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="lg:col-span-8 space-y-5">
          {selectedSuiteId && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  Test Cases ({cases.length})
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!!runningMode}
                    onClick={() => void handleRunSuite(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
                  >
                    {runningMode === 'simulation' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                    Run Simulation Mode
                  </button>
                  <button
                    type="button"
                    disabled={!!runningMode}
                    onClick={() => void handleRunSuite(false)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium disabled:opacity-50 cursor-pointer"
                  >
                    {runningMode === 'live' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                    Run Live
                  </button>
                </div>
              </div>

              <div className="space-y-2 max-h-60 overflow-y-auto">
                {cases.map((c) => (
                  <div key={c.id} className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
                    <div className="flex items-center justify-between font-medium text-slate-900 dark:text-white">
                      <span>{c.name}</span>
                      <span className="font-mono text-[11px] text-slate-500">
                        {c.eval_type} {c.expected_tool ? `· tool:${c.expected_tool}` : ''}
                      </span>
                    </div>
                    <div className="text-slate-600 dark:text-slate-400 mt-0.5">{c.user_message}</div>
                  </div>
                ))}
              </div>

              <form onSubmit={handleAddCase} className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
                <input
                  required
                  value={newCase.name}
                  onChange={(e) => setNewCase((c) => ({ ...c, name: e.target.value }))}
                  placeholder="Case name"
                  className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <input
                  value={newCase.expectedTool}
                  onChange={(e) => setNewCase((c) => ({ ...c, expectedTool: e.target.value }))}
                  placeholder="Expected tool operationId (optional)"
                  className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
                <input
                  required
                  value={newCase.userMessage}
                  onChange={(e) => setNewCase((c) => ({ ...c, userMessage: e.target.value }))}
                  placeholder="User prompt to evaluate..."
                  className="md:col-span-2 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <input
                  value={newCase.expectedFacts}
                  onChange={(e) => setNewCase((c) => ({ ...c, expectedFacts: e.target.value }))}
                  placeholder="Required expected keywords/facts (comma separated)"
                  className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Evaluation Case
                </button>
              </form>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
            <div className="text-xs font-semibold text-slate-900 dark:text-white">
              Recent Evaluation Runs ({runs.length})
            </div>
            {runs.slice(0, 8).map((r) => (
              <div key={r.id} className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs flex items-center justify-between">
                <div>
                  <span className="font-mono font-semibold">{r.mode}</span> ·{' '}
                  <span className="font-mono tabular-nums">
                    {r.passed_cases}/{r.total_cases} ({Math.round(r.pass_rate * 100)}%)
                  </span>{' '}
                  · {r.critical_passed ? 'Publish Gate Passed' : 'Critical Gate Failed'}
                </div>
                <div className="font-mono tabular-nums text-slate-500">{r.avg_latency_ms} ms avg</div>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="text-xs font-semibold text-slate-900 dark:text-white">
              Continuous Improvement Recommendations ({recommendations.length})
            </div>
            {recommendations.length === 0 ? (
              <div className="text-xs text-slate-500">Click &ldquo;Analyze Production Logs&rdquo; to inspect telemetry for knowledge or tool improvements.</div>
            ) : (
              recommendations.map((rec) => (
                <div key={rec.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900 dark:text-white">{rec.title}</span>
                    <span className="font-mono text-slate-500">{rec.status}</span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">{rec.rationale}</p>
                  <p className="text-slate-500">Suggested: {rec.suggested_action}</p>
                  {rec.status === 'pending_review' && (
                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleDecision(rec.id, 'approved')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white text-[11px] font-medium cursor-pointer"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDecision(rec.id, 'dismissed')}
                        className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-[11px] cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
