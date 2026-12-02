import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Edit3,
  FileText,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Square,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  ActivityStep,
  ApprovalRequestItem,
  ArtifactItem,
  CitationItem,
  SSEEventPayload,
} from '../../shared/types';

interface ConversationSummary {
  id: string;
  agent_id: string;
  agent_name: string;
  title: string;
  status: string;
  pinned: number;
  archived: number;
  updated_at: string;
}

interface MessageRecord {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  citations: CitationItem[];
  activity: ActivityStep[];
  artifacts: ArtifactItem[];
  approvalId?: string | null;
  executionId?: string | null;
  modelUsed?: string | null;
  tokenCount?: number;
  feedbackRating?: string | null;
  createdAt: string;
}

interface AgentItem {
  id: string;
  name: string;
  description: string;
  status: string;
}

const SUGGESTED_STARTERS = [
  'POD tidak muncul padahal journey sudah selesai dan ga ada error.',
  'Kendaraan B 1234 XYZ sekarang statusnya apa?',
  'Tolong cek kendaraan yang maintenance minggu depan dan buatkan Excel reportnya.',
  'Cuaca Bandung besok gimana?',
];

export const ChatPlayground: React.FC = () => {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [agents, setAgents] = useState<AgentItem[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string>('');
  const [modelTier, setModelTier] = useState<string>('auto');
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequestItem[]>([]);

  const [inputText, setInputText] = useState('');
  const [attachments, setAttachments] = useState<Array<{ name: string; contentText: string; mimeType: string }>>([]);
  const [streaming, setStreaming] = useState(false);
  const [liveContent, setLiveContent] = useState('');
  const [liveActivity, setLiveActivity] = useState<ActivityStep[]>([]);
  const [liveCitations, setLiveCitations] = useState<CitationItem[]>([]);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [renamingConvId, setRenamingConvId] = useState<string | null>(null);
  const [renameTitle, setRenameTitle] = useState('');
  const [expandedTimeline, setExpandedTimeline] = useState<Record<string, boolean>>({});
  const [editingApprovalId, setEditingApprovalId] = useState<string | null>(null);
  const [editedArgsJson, setEditedArgsJson] = useState('');

  const abortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadAgentsAndConvs = async () => {
    try {
      const [agRes, convRes] = await Promise.all([
        api.get<{ agents: AgentItem[] }>('/api/agents'),
        api.get<{ conversations: ConversationSummary[] }>(
          `/api/v1/conversations?archived=${showArchived ? '1' : '0'}&q=${encodeURIComponent(searchQuery)}`
        ),
      ]);
      setAgents(agRes.agents);
      if (!selectedAgentId && agRes.agents.length > 0) {
        setSelectedAgentId(agRes.agents[0].id);
      }
      setConversations(convRes.conversations);
      if (!activeConvId && convRes.conversations.length > 0) {
        setActiveConvId(convRes.conversations[0].id);
      }
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : 'Failed to load workspace conversations.');
    }
  };

  useEffect(() => {
    void loadAgentsAndConvs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showArchived, searchQuery]);

  const loadMessages = async (convId: string) => {
    try {
      const res = await api.get<{
        messages: Array<Record<string, unknown>>;
        approvals: Array<Record<string, unknown>>;
      }>(`/api/v1/conversations/${convId}/messages`);

      setMessages(
        res.messages.map((m) => ({
          id: String(m.id),
          role: String(m.role) as 'user' | 'assistant' | 'system',
          content: String(m.content || ''),
          citations: JSON.parse(String(m.citations_json || '[]')),
          activity: JSON.parse(String(m.activity_json || '[]')),
          artifacts: JSON.parse(String(m.artifacts_json || '[]')),
          approvalId: m.approval_id ? String(m.approval_id) : null,
          executionId: m.execution_id ? String(m.execution_id) : null,
          modelUsed: m.model_used ? String(m.model_used) : null,
          tokenCount: Number(m.token_count || 0),
          feedbackRating: m.feedback_rating ? String(m.feedback_rating) : null,
          createdAt: String(m.created_at),
        }))
      );

      setApprovals(
        res.approvals.map((a) => ({
          id: String(a.id),
          executionId: String(a.execution_id),
          conversationId: String(a.conversation_id),
          toolId: String(a.tool_id),
          toolName: String(a.tool_name),
          riskLevel: Number(a.risk_level) as ApprovalRequestItem['riskLevel'],
          proposedAction: String(a.proposed_action),
          destination: a.destination ? String(a.destination) : undefined,
          affectedRecords: a.affected_records ? String(a.affected_records) : undefined,
          expectedImpact: a.expected_impact ? String(a.expected_impact) : undefined,
          arguments: JSON.parse(String(a.arguments_json || '{}')),
          argumentsHash: String(a.arguments_hash),
          status: String(a.status) as ApprovalRequestItem['status'],
          createdAt: String(a.created_at),
        }))
      );
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : 'Failed to load messages.');
    }
  };

  useEffect(() => {
    if (activeConvId) {
      void loadMessages(activeConvId);
    } else {
      setMessages([]);
      setApprovals([]);
    }
  }, [activeConvId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, liveContent, liveActivity]);

  const createNewConversation = async (agentIdOverride?: string): Promise<string | null> => {
    const targetAgent = agentIdOverride || selectedAgentId || agents[0]?.id;
    if (!targetAgent) {
      setLiveError('Create an AI Agent in Agent Studio before starting a conversation.');
      return null;
    }
    const created = await api.post<{ id: string }>(`/api/v1/agents/${targetAgent}/conversations`, {
      channel: 'web',
      title: 'New Conversation',
    });
    setActiveConvId(created.id);
    await loadAgentsAndConvs();
    return created.id;
  };

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? inputText).trim();
    if ((!text && attachments.length === 0) || streaming) return;

    setLiveError(null);
    let convId = activeConvId;
    if (!convId) {
      convId = await createNewConversation();
      if (!convId) return;
    }

    const currentAttachments = [...attachments];
    if (!textOverride) setInputText('');
    setAttachments([]);

    // Optimistic user message
    const tempUserId = `temp-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      {
        id: tempUserId,
        role: 'user',
        content: text,
        citations: [],
        activity: [],
        artifacts: [],
        createdAt: new Date().toISOString(),
      },
    ]);

    setStreaming(true);
    setLiveContent('');
    setLiveActivity([]);
    setLiveCitations([]);

    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      await api.streamMessage(
        convId,
        {
          message: text,
          attachments: currentAttachments,
          modelTier,
        },
        (ev: SSEEventPayload) => {
          if (
            ev.type === 'agent.status' ||
            ev.type === 'context.loaded' ||
            ev.type === 'knowledge.search.started' ||
            ev.type === 'knowledge.search.completed' ||
            ev.type === 'tool.started' ||
            ev.type === 'tool.completed' ||
            ev.type === 'tool.failed' ||
            ev.type === 'approval.required'
          ) {
            setLiveActivity((prev) => {
              const next = [...prev];
              if (ev.type === 'knowledge.search.completed') {
                const idx = next.findIndex((s) => s.type === 'knowledge.search.started');
                if (idx >= 0) next[idx] = { ...next[idx], status: 'completed' };
              } else if (ev.type === 'tool.completed' || ev.type === 'tool.failed') {
                const runningIdx = [...next].reverse().findIndex((s) => s.type === 'tool.started' && s.status === 'running');
                if (runningIdx >= 0) {
                  const realIdx = next.length - 1 - runningIdx;
                  next[realIdx] = { ...next[realIdx], status: ev.type === 'tool.failed' ? 'failed' : 'completed' };
                }
              }
              next.push({
                id: ev.eventId,
                type: ev.type,
                label: ev.label || ev.type,
                detail: ev.detail,
                timestamp: ev.timestamp,
                status:
                  ev.type === 'tool.failed'
                    ? 'failed'
                    : ev.type === 'approval.required'
                    ? 'waiting'
                    : ev.type === 'knowledge.search.started' || ev.type === 'tool.started' || ev.type === 'agent.status'
                    ? 'running'
                    : 'completed',
              });
              return next;
            });
          } else if (ev.type === 'response.delta' && typeof ev.data?.delta === 'string') {
            setLiveContent((prev) => prev + String(ev.data!.delta));
          } else if (ev.type === 'response.completed') {
            if (Array.isArray(ev.data?.citations)) {
              setLiveCitations(ev.data!.citations as CitationItem[]);
            }
          } else if (ev.type === 'response.failed') {
            setLiveError(ev.detail || 'Execution failed');
          }
        },
        ctrl.signal
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setLiveError(err instanceof Error ? err.message : 'Streaming failed.');
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
      await loadMessages(convId);
      await loadAgentsAndConvs();
    }
  };

  const handleStop = async () => {
    abortRef.current?.abort();
    if (activeConvId) {
      await api.post(`/api/v1/conversations/${activeConvId}/cancel`).catch(() => {});
    }
    setStreaming(false);
  };

  const handleApprovalDecision = async (approval: ApprovalRequestItem, decision: 'approve' | 'reject') => {
    if (!activeConvId) return;
    setStreaming(true);
    setLiveError(null);
    try {
      if (decision === 'approve') {
        let payload: Record<string, unknown> = {};
        if (editingApprovalId === approval.id && editedArgsJson.trim()) {
          payload = {
            editedArguments: JSON.parse(editedArgsJson),
            confirmEditedArguments: true,
          };
        }
        await api.post(`/api/v1/executions/${approval.executionId}/approve`, payload);
        setEditingApprovalId(null);
      } else {
        await api.post(`/api/v1/executions/${approval.executionId}/reject`, {
          note: 'Rejected by operator in Chat Workspace.',
        });
      }
      await loadMessages(activeConvId);
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : 'Approval action failed.');
    } finally {
      setStreaming(false);
    }
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setAttachments((prev) => [
      ...prev,
      { name: file.name, contentText: text.slice(0, 12000), mimeType: file.type || 'text/plain' },
    ]);
    e.target.value = '';
  };

  const handleCopy = (id: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleRegenerate = async (assistantIndex: number) => {
    const priorUser = [...messages.slice(0, assistantIndex)].reverse().find((m) => m.role === 'user');
    if (priorUser) {
      await sendMessage(priorUser.content);
    }
  };

  const handleFeedback = async (msgId: string, rating: 'up' | 'down') => {
    await api.post(`/api/v1/messages/${msgId}/feedback`, { rating });
    setMessages((prev) => prev.map((m) => (m.id === msgId ? { ...m, feedbackRating: rating } : m)));
  };

  return (
    <div className="flex h-[calc(100vh-57px)] bg-white dark:bg-slate-950 overflow-hidden">
      {/* Collapsible Conversation Sidebar */}
      {sidebarOpen && (
        <aside className="w-72 border-r border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex flex-col shrink-0">
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => void createNewConversation()}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Conversation</span>
              </button>
              <button
                type="button"
                aria-label="Collapse sidebar"
                onClick={() => setSidebarOpen(false)}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-200/60 dark:hover:bg-slate-800"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search conversations..."
                aria-label="Search conversations"
                className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-md">
              <button
                type="button"
                onClick={() => setShowArchived(false)}
                className={`flex-1 py-1 text-[11px] font-medium rounded ${
                  !showArchived ? 'bg-white dark:bg-slate-900 shadow-xs' : 'text-slate-500'
                }`}
              >
                Active
              </button>
              <button
                type="button"
                onClick={() => setShowArchived(true)}
                className={`flex-1 py-1 text-[11px] font-medium rounded ${
                  showArchived ? 'bg-white dark:bg-slate-900 shadow-xs' : 'text-slate-500'
                }`}
              >
                Archived
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {conversations.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-8 px-3">
                No {showArchived ? 'archived ' : ''}conversations found. Start a new conversation above.
              </p>
            ) : (
              conversations.map((conv) => {
                const isSelected = conv.id === activeConvId;
                return (
                  <div
                    key={conv.id}
                    className={`group rounded-lg p-2.5 border transition-colors ${
                      isSelected
                        ? 'bg-white dark:bg-slate-950 border-blue-500/40'
                        : 'border-transparent hover:bg-slate-200/50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    {renamingConvId === conv.id ? (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          await api.patch(`/api/v1/conversations/${conv.id}`, { title: renameTitle });
                          setRenamingConvId(null);
                          await loadAgentsAndConvs();
                        }}
                        className="flex items-center gap-1"
                      >
                        <input
                          type="text"
                          value={renameTitle}
                          onChange={(e) => setRenameTitle(e.target.value)}
                          className="flex-1 px-2 py-1 text-xs rounded border border-blue-500 bg-white dark:bg-slate-900"
                          autoFocus
                        />
                        <button type="submit" aria-label="Save title" className="p-1 text-emerald-600">
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </form>
                    ) : (
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setActiveConvId(conv.id)}
                          className="flex-1 text-left min-w-0"
                        >
                          <div className="flex items-center gap-1.5">
                            {conv.pinned === 1 && <Pin className="w-3 h-3 text-blue-600 shrink-0" />}
                            <span className="text-xs font-medium truncate block">{conv.title}</span>
                          </div>
                          <span className="text-[11px] text-slate-500 truncate block mt-0.5">
                            {conv.agent_name} · {conv.status}
                          </span>
                        </button>

                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                          <button
                            type="button"
                            aria-label={`Pin ${conv.title}`}
                            onClick={async () => {
                              await api.patch(`/api/v1/conversations/${conv.id}`, { pinned: !conv.pinned });
                              await loadAgentsAndConvs();
                            }}
                            className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700"
                          >
                            <Pin className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Rename ${conv.title}`}
                            onClick={() => {
                              setRenamingConvId(conv.id);
                              setRenameTitle(conv.title);
                            }}
                            className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700"
                          >
                            <Edit3 className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Archive ${conv.title}`}
                            onClick={async () => {
                              await api.patch(`/api/v1/conversations/${conv.id}`, { archived: !conv.archived });
                              if (activeConvId === conv.id) setActiveConvId(null);
                              await loadAgentsAndConvs();
                            }}
                            className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700"
                          >
                            <Archive className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${conv.title}`}
                            onClick={async () => {
                              await api.delete(`/api/v1/conversations/${conv.id}`);
                              if (activeConvId === conv.id) setActiveConvId(null);
                              await loadAgentsAndConvs();
                            }}
                            className="p-1 rounded hover:bg-red-100 dark:hover:bg-red-900/40 text-red-600"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </aside>
      )}

      {/* Main Conversational Canvas */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Chat Toolbar */}
        <div className="flex items-center justify-between gap-4 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex items-center gap-2.5 min-w-0">
            {!sidebarOpen && (
              <button
                type="button"
                aria-label="Open sidebar"
                onClick={() => setSidebarOpen(true)}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            )}

            <label htmlFor="playground-agent-select" className="text-xs text-slate-500 hidden sm:inline">
              Assistant
            </label>
            <select
              id="playground-agent-select"
              value={selectedAgentId}
              onChange={(e) => setSelectedAgentId(e.target.value)}
              className="text-xs font-medium px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 max-w-[240px] truncate"
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>

            <label htmlFor="playground-model-tier" className="text-xs text-slate-500 hidden sm:inline">
              Routing
            </label>
            <select
              id="playground-model-tier"
              value={modelTier}
              onChange={(e) => setModelTier(e.target.value)}
              className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="auto">Intelligent Auto-Routing</option>
              <option value="standard">Standard Model</option>
              <option value="fast">Fast / Fallback Model</option>
              <option value="reasoning">Advanced Reasoning Model</option>
            </select>
          </div>

          <button
            type="button"
            onClick={() => void createNewConversation(selectedAgentId)}
            className="text-xs font-medium px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            New Chat
          </button>
        </div>

        {/* Messages Feed */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
          <div className="max-w-3xl mx-auto space-y-6">
            {messages.length === 0 && !streaming && (
              <div className="py-12 text-center">
                <h2 className="font-display text-2xl font-semibold mb-2">How can JARVIS assist you?</h2>
                <p className="text-sm text-slate-500 dark:text-slate-400 mb-6">
                  Ask questions grounded in your Knowledge Hub, chain registered APIs, or generate Excel reports.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-left">
                  {SUGGESTED_STARTERS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => void sendMessage(s)}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-blue-500/60 bg-slate-50/60 dark:bg-slate-900/50 text-xs text-slate-700 dark:text-slate-300 transition-colors"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg, idx) => (
              <div key={msg.id} className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
                {msg.role === 'user' ? (
                  <div className="max-w-[85%] bg-slate-900 dark:bg-blue-600 text-white px-4 py-2.5 rounded-2xl rounded-br-sm text-sm">
                    {editingMsgId === msg.id ? (
                      <div className="space-y-2 min-w-[260px]">
                        <textarea
                          value={editingText}
                          onChange={(e) => setEditingText(e.target.value)}
                          rows={3}
                          className="w-full p-2 rounded bg-slate-800 text-white text-xs"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingMsgId(null)}
                            className="text-xs px-2 py-1 rounded bg-slate-700"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const nextText = editingText;
                              setEditingMsgId(null);
                              void sendMessage(nextText);
                            }}
                            className="text-xs px-2 py-1 rounded bg-blue-500"
                          >
                            Resend
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="whitespace-pre-wrap">{msg.content}</div>
                    )}
                    <div className="flex justify-end mt-1 opacity-70">
                      <button
                        type="button"
                        aria-label="Edit message"
                        onClick={() => {
                          setEditingMsgId(msg.id);
                          setEditingText(msg.content);
                        }}
                        className="text-[11px] hover:underline"
                      >
                        Edit
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="w-full space-y-2.5">
                    {/* Genuine Backend Activity Timeline (collapsed by default after completion) */}
                    {msg.activity.length > 0 && (
                      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-slate-50/70 dark:bg-slate-900/50">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedTimeline((p) => ({ ...p, [msg.id]: !p[msg.id] }))
                          }
                          className="w-full flex items-center justify-between px-3 py-2 text-xs text-slate-600 dark:text-slate-400"
                        >
                          <span className="font-medium">
                            Agent Activity ({msg.activity.length} events)
                            {msg.modelUsed ? ` · ${msg.modelUsed}` : ''}
                          </span>
                          {expandedTimeline[msg.id] ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                        </button>
                        {expandedTimeline[msg.id] && (
                          <div className="px-3 pb-2.5 space-y-1 border-t border-slate-200 dark:border-slate-800 pt-2">
                            {msg.activity.map((step) => (
                              <div key={step.id} className="flex items-center justify-between text-xs gap-2">
                                <span className="text-slate-700 dark:text-slate-300">{step.label}</span>
                                <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                                  {step.detail || step.status}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Assistant Markdown Prose */}
                    <div className="jarvis-prose text-sm text-slate-800 dark:text-slate-200">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
                    </div>

                    {/* Downloadable Artifacts (Excel/CSV Reports) */}
                    {msg.artifacts.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {msg.artifacts.map((art) => (
                          <button
                            key={art.id}
                            type="button"
                            onClick={() => void api.downloadFile(art.downloadUrl, art.filename)}
                            className="flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:border-blue-500 text-xs font-medium"
                          >
                            <Download className="w-3.5 h-3.5 text-blue-600" />
                            <span>{art.filename}</span>
                            <span className="text-slate-400 font-mono tabular-nums">
                              {(art.sizeBytes / 1024).toFixed(1)} KB
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Grounded Citations */}
                    {msg.citations.length > 0 && (
                      <div className="pt-1 border-t border-slate-100 dark:border-slate-800/80">
                        <p className="text-[11px] font-medium text-slate-500 mb-1.5">
                          Grounded Knowledge Sources
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {msg.citations.map((cit) => (
                            <div
                              key={cit.chunkId}
                              className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs"
                            >
                              <div className="flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                                <FileText className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                                <span className="truncate">{cit.sourceTitle}</span>
                              </div>
                              <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                                {cit.section} {cit.pageOrRow ? `· ${cit.pageOrRow}` : ''}
                              </p>
                              <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">
                                {cit.snippet}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Approval Card if message triggered pending approval */}
                    {msg.approvalId &&
                      (() => {
                        const appr = approvals.find((a) => a.id === msg.approvalId);
                        if (!appr) return null;
                        return (
                          <div className="p-4 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 space-y-3">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-300">
                                <ShieldAlert className="w-4 h-4" />
                                <span>Human Approval Required · Risk Level {appr.riskLevel}</span>
                              </div>
                              <span className="text-[11px] font-mono uppercase text-amber-700 dark:text-amber-400">
                                {appr.status}
                              </span>
                            </div>
                            <div className="text-xs space-y-1 text-slate-700 dark:text-slate-300">
                              <div>
                                <span className="font-medium">Action:</span> {appr.proposedAction}
                              </div>
                              {appr.destination && (
                                <div>
                                  <span className="font-medium">Destination:</span> {appr.destination}
                                </div>
                              )}
                              <div>
                                <span className="font-medium">Impact:</span> {appr.expectedImpact}
                              </div>
                            </div>

                            {editingApprovalId === appr.id ? (
                              <textarea
                                value={editedArgsJson}
                                onChange={(e) => setEditedArgsJson(e.target.value)}
                                rows={5}
                                className="w-full p-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                              />
                            ) : (
                              <pre className="p-2.5 rounded-lg bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto">
                                {JSON.stringify(appr.arguments, null, 2)}
                              </pre>
                            )}

                            {appr.status === 'pending' && (
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  disabled={streaming}
                                  onClick={() => void handleApprovalDecision(appr, 'approve')}
                                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium"
                                >
                                  Approve & Execute
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (editingApprovalId === appr.id) {
                                      setEditingApprovalId(null);
                                    } else {
                                      setEditingApprovalId(appr.id);
                                      setEditedArgsJson(JSON.stringify(appr.arguments, null, 2));
                                    }
                                  }}
                                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
                                >
                                  {editingApprovalId === appr.id ? 'Done Editing' : 'Edit Parameters'}
                                </button>
                                <button
                                  type="button"
                                  disabled={streaming}
                                  onClick={() => void handleApprovalDecision(appr, 'reject')}
                                  className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-medium"
                                >
                                  Reject
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })()}

                    {/* Message Action Bar */}
                    <div className="flex items-center gap-3 text-[11px] text-slate-400 pt-0.5">
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.id, msg.content)}
                        className="flex items-center gap-1 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        {copiedId === msg.id ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRegenerate(idx)}
                        className="flex items-center gap-1 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Regenerate</span>
                      </button>
                      <button
                        type="button"
                        aria-label="Thumbs up"
                        onClick={() => void handleFeedback(msg.id, 'up')}
                        className={`p-1 rounded ${msg.feedbackRating === 'up' ? 'text-emerald-600' : 'hover:text-slate-700'}`}
                      >
                        <ThumbsUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        aria-label="Thumbs down"
                        onClick={() => void handleFeedback(msg.id, 'down')}
                        className={`p-1 rounded ${msg.feedbackRating === 'down' ? 'text-red-600' : 'hover:text-slate-700'}`}
                      >
                        <ThumbsDown className="w-3 h-3" />
                      </button>
                      {msg.tokenCount ? (
                        <span className="font-mono tabular-nums ml-auto">
                          {msg.tokenCount.toLocaleString()} tok
                        </span>
                      ) : null}
                    </div>
                  </div>
                )}
              </div>
            ))}

            {/* Live Streaming Runtime Timeline + Output */}
            {streaming && (
              <div className="space-y-3">
                {liveActivity.length > 0 && (
                  <div className="p-3 rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/20 space-y-1.5">
                    {liveActivity.map((step) => (
                      <div key={step.id} className="flex items-center justify-between text-xs gap-2">
                        <div className="flex items-center gap-2">
                          {step.status === 'running' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                          ) : (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          )}
                          <span className="font-medium text-slate-800 dark:text-slate-200">{step.label}</span>
                        </div>
                        {step.detail && (
                          <span className="text-[11px] font-mono text-slate-500">{step.detail}</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {liveContent ? (
                  <div className="jarvis-prose text-sm text-slate-800 dark:text-slate-200">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{liveContent}</ReactMarkdown>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Waiting for response...</span>
                  </div>
                )}
              </div>
            )}

            {liveError && (
              <div className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
                <span>{liveError}</span>
                <button type="button" onClick={() => setLiveError(null)} aria-label="Dismiss error">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        </div>

        {/* Composer */}
        <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="max-w-3xl mx-auto">
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2 mb-2">
                {attachments.map((att, idx) => (
                  <div
                    key={idx}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-xs"
                  >
                    <FileText className="w-3 h-3 text-blue-600" />
                    <span>{att.name}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${att.name}`}
                      onClick={() => setAttachments((p) => p.filter((_, i) => i !== idx))}
                    >
                      <X className="w-3 h-3 text-slate-400 hover:text-red-500" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-end gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-2 focus-within:ring-2 focus-within:ring-blue-500">
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.md,.csv,.json,.log"
                className="hidden"
                onChange={handleFilePick}
              />
              <button
                type="button"
                aria-label="Attach text or CSV file"
                onClick={() => fileInputRef.current?.click()}
                className="p-2 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800"
              >
                <Paperclip className="w-4 h-4" />
              </button>

              <textarea
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendMessage();
                  }
                }}
                rows={1}
                placeholder="Message JARVIS in English or Bahasa Indonesia..."
                className="flex-1 bg-transparent resize-none text-sm py-1.5 px-1 focus:outline-none max-h-40"
              />

              {streaming ? (
                <button
                  type="button"
                  onClick={() => void handleStop()}
                  aria-label="Stop generation"
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-medium"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!inputText.trim() && attachments.length === 0}
                  onClick={() => void sendMessage()}
                  aria-label="Send message"
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium disabled:opacity-40 transition-colors"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
