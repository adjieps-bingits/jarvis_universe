import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  FileText,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  Webhook,
} from 'lucide-react';
import { api } from '../api/client';

interface KnowledgeBaseRow {
  id: string;
  name: string;
  description: string;
  source_count: number;
  chunk_count: number;
  updated_at: string;
}

interface KnowledgeSourceRow {
  id: string;
  title: string;
  source_type: string;
  authority_level: string;
  version: number;
  status: 'draft' | 'published' | 'archived';
  source_url: string | null;
  chunk_count: number;
  embedded_count: number;
  updated_at: string;
}

interface ChunkRow {
  id: string;
  chunk_index: number;
  section: string;
  page_or_row: string;
  content: string;
  token_count: number;
  has_embedding: number;
}

interface SearchHit {
  chunkId: string;
  sourceTitle: string;
  section: string;
  pageOrRow: string;
  content: string;
  score: number;
  authorityLevel: string;
}

export const KnowledgeHub: React.FC = () => {
  const [kbs, setKbs] = useState<KnowledgeBaseRow[]>([]);
  const [selectedKbId, setSelectedKbId] = useState<string | null>(null);
  const [sources, setSources] = useState<KnowledgeSourceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  // Create KB
  const [newKbName, setNewKbName] = useState('');
  const [newKbDesc, setNewKbDesc] = useState('');

  // Ingest modes
  const [ingestTab, setIngestTab] = useState<'file' | 'text' | 'url' | 'api'>('file');
  const [uploading, setUploading] = useState(false);
  const [authorityLevel, setAuthorityLevel] = useState('official_policy');
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [apiTitle, setApiTitle] = useState('');
  const [apiUrl, setApiUrl] = useState('');

  // Retrieval console
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<{
    strategy: string;
    latencyMs: number;
    results: SearchHit[];
  } | null>(null);

  // Chunk inspector
  const [inspectingSource, setInspectingSource] = useState<KnowledgeSourceRow | null>(null);
  const [chunks, setChunks] = useState<ChunkRow[]>([]);

  const loadKbs = async (preserveId?: string) => {
    setLoading(true);
    try {
      const res = await api.get<{ knowledgeBases: KnowledgeBaseRow[] }>('/api/knowledge-bases');
      setKbs(res.knowledgeBases);
      const target = preserveId || selectedKbId || res.knowledgeBases[0]?.id || null;
      setSelectedKbId(target);
      if (target) {
        const srcRes = await api.get<{ sources: KnowledgeSourceRow[] }>(`/api/knowledge-bases/${target}/sources`);
        setSources(srcRes.sources);
      } else {
        setSources([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load knowledge bases.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadKbs();
  }, []);

  const selectKb = async (id: string) => {
    setSelectedKbId(id);
    setInspectingSource(null);
    setSearchResults(null);
    try {
      const srcRes = await api.get<{ sources: KnowledgeSourceRow[] }>(`/api/knowledge-bases/${id}/sources`);
      setSources(srcRes.sources);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load sources.');
    }
  };

  const handleCreateKb = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKbName.trim()) return;
    setError('');
    try {
      const created = await api.post<{ id: string }>('/api/knowledge-bases', {
        name: newKbName.trim(),
        description: newKbDesc.trim(),
      });
      setNewKbName('');
      setNewKbDesc('');
      setMessage('Knowledge base created.');
      await loadKbs(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create KB.');
    }
  };

  const handleDeleteKb = async (id: string) => {
    try {
      await api.delete(`/api/knowledge-bases/${id}`);
      await loadKbs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedKbId) return;
    setUploading(true);
    setError('');
    setMessage('');
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          resolve(result.includes(',') ? result.split(',')[1] : result);
        };
        reader.onerror = () => reject(new Error('Failed to read file.'));
        reader.readAsDataURL(file);
      });
      const res = await api.post<{ chunkCount: number; embeddedCount: number }>(
        `/api/knowledge-bases/${selectedKbId}/upload`,
        {
          filename: file.name,
          mimeType: file.type || 'application/octet-stream',
          authorityLevel,
          contentBase64: base64,
        }
      );
      setMessage(`Indexed "${file.name}" into ${res.chunkCount} structured chunks (${res.embeddedCount} vector-embedded).`);
      await loadKbs(selectedKbId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handlePasteIngest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedKbId || !pasteTitle.trim() || !pasteText.trim()) return;
    setUploading(true);
    setError('');
    try {
      const res = await api.post<{ chunkCount: number }>(`/api/knowledge-bases/${selectedKbId}/upload`, {
        filename: `${pasteTitle.trim()}.md`,
        authorityLevel,
        textContent: pasteText,
      });
      setPasteTitle('');
      setPasteText('');
      setMessage(`Indexed pasted document (${res.chunkCount} chunks).`);
      await loadKbs(selectedKbId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ingestion failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleUrlSync = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedKbId || !urlInput.trim()) return;
    setUploading(true);
    setError('');
    try {
      const res = await api.post<{ chunkCount: number }>(`/api/knowledge-bases/${selectedKbId}/url`, {
        url: urlInput.trim(),
        authorityLevel: 'website_doc',
      });
      setUrlInput('');
      setMessage(`Fetched & indexed webpage (${res.chunkCount} chunks).`);
      await loadKbs(selectedKbId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'URL sync failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleApiSync = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedKbId || !apiUrl.trim()) return;
    setUploading(true);
    setError('');
    try {
      const res = await api.post<{ chunkCount: number }>(`/api/knowledge-bases/${selectedKbId}/api-sync`, {
        title: apiTitle.trim() || 'REST API Snapshot',
        url: apiUrl.trim(),
      });
      setApiTitle('');
      setApiUrl('');
      setMessage(`Synced REST API JSON response (${res.chunkCount} chunks).`);
      await loadKbs(selectedKbId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'REST API sync failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleToggleStatus = async (src: KnowledgeSourceRow, status: 'draft' | 'published' | 'archived') => {
    try {
      await api.post(`/api/knowledge-sources/${src.id}/status`, { status });
      if (selectedKbId) await selectKb(selectedKbId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update source status.');
    }
  };

  const handleReindex = async (src: KnowledgeSourceRow) => {
    setError('');
    setMessage('');
    try {
      const res = await api.post<{ embeddedCount: number; message?: string }>(
        `/api/knowledge-sources/${src.id}/reindex`,
        {}
      );
      setMessage(res.message || `Vector re-indexing completed (${res.embeddedCount} embeddings).`);
      if (selectedKbId) await selectKb(selectedKbId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Re-index failed.');
    }
  };

  const handleInspectChunks = async (src: KnowledgeSourceRow) => {
    setInspectingSource(src);
    try {
      const res = await api.get<{ chunks: ChunkRow[] }>(`/api/knowledge-sources/${src.id}/chunks`);
      setChunks(res.chunks);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load chunks.');
    }
  };

  const handleSearchTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedKbId || !searchQuery.trim()) return;
    setSearching(true);
    setError('');
    try {
      const res = await api.post<{ strategy: string; latencyMs: number; results: SearchHit[] }>(
        `/api/knowledge-bases/${selectedKbId}/search`,
        { query: searchQuery.trim() }
      );
      setSearchResults(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
          Universal Knowledge Hub
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Structure-aware ingestion for PDF, DOCX, XLSX/XLS spreadsheets, CSV, JSON, Markdown, Website URLs, and REST APIs with hybrid vector + BM25 search.
        </p>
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: KB List & Create */}
        <div className="lg:col-span-4 space-y-4">
          <form
            onSubmit={handleCreateKb}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5"
          >
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Create Knowledge Base
            </div>
            <input
              required
              value={newKbName}
              onChange={(e) => setNewKbName(e.target.value)}
              placeholder="Name (e.g. Finance & Tax SOPs)"
              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
            />
            <input
              value={newKbDesc}
              onChange={(e) => setNewKbDesc(e.target.value)}
              placeholder="Optional description"
              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
            />
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Create Knowledge Base
            </button>
          </form>

          <div className="space-y-2">
            {loading ? (
              <div className="text-xs text-slate-500 p-3">Loading knowledge bases...</div>
            ) : (
              kbs.map((kb) => (
                <div
                  key={kb.id}
                  className={`p-3.5 rounded-xl border transition-colors ${
                    kb.id === selectedKbId
                      ? 'border-blue-500 bg-blue-50/60 dark:bg-blue-950/30'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => void selectKb(kb.id)}
                      className="text-left flex-1 cursor-pointer"
                    >
                      <div className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <BookOpen className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                        {kb.name}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">{kb.description || 'No description'}</div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
                        {kb.source_count} sources · {kb.chunk_count} chunks
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteKb(kb.id)}
                      title="Delete Knowledge Base"
                      className="p-1 text-slate-400 hover:text-red-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right: Sources, Ingestion, Search Test */}
        <div className="lg:col-span-8 space-y-5">
          {!selectedKbId ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500">
              Select or create a Knowledge Base to ingest documents.
            </div>
          ) : (
            <>
              {/* Ingestion Panel */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                  <div className="flex items-center gap-1.5">
                    {[
                      { id: 'file' as const, label: 'Upload File', icon: Upload },
                      { id: 'text' as const, label: 'Paste Text / MD', icon: FileText },
                      { id: 'url' as const, label: 'Website URL', icon: Globe },
                      { id: 'api' as const, label: 'REST API Sync', icon: Webhook },
                    ].map((t) => {
                      const Icon = t.icon;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setIngestTab(t.id)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                            ingestTab === t.id
                              ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400'
                              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          {t.label}
                        </button>
                      );
                    })}
                  </div>
                  <select
                    value={authorityLevel}
                    onChange={(e) => setAuthorityLevel(e.target.value)}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200"
                  >
                    <option value="official_policy">Authority: Official Policy</option>
                    <option value="operational_sop">Authority: Operational SOP</option>
                    <option value="product_catalog">Authority: Product / Tariff Sheet</option>
                    <option value="internal_note">Authority: Internal Reference</option>
                  </select>
                </div>

                {ingestTab === 'file' && (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs text-slate-600 dark:text-slate-400">
                      Supports PDF, DOCX, XLSX/XLS (row-preserving header binding), CSV, TXT, Markdown, JSON, and HTML up to 15 MB.
                    </div>
                    <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer whitespace-nowrap shrink-0">
                      {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                      Choose File to Ingest
                      <input
                        type="file"
                        accept=".pdf,.docx,.xlsx,.xls,.csv,.txt,.md,.json,.html,.htm"
                        onChange={handleFileUpload}
                        className="hidden"
                      />
                    </label>
                  </div>
                )}

                {ingestTab === 'text' && (
                  <form onSubmit={handlePasteIngest} className="space-y-2.5">
                    <input
                      required
                      value={pasteTitle}
                      onChange={(e) => setPasteTitle(e.target.value)}
                      placeholder="Document title (e.g. SLA Compensation Matrix)"
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                    />
                    <textarea
                      required
                      rows={4}
                      value={pasteText}
                      onChange={(e) => setPasteText(e.target.value)}
                      placeholder="Paste policy prose, markdown headings, or structured notes..."
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                    />
                    <button
                      type="submit"
                      disabled={uploading}
                      className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
                    >
                      Index Text Document
                    </button>
                  </form>
                )}

                {ingestTab === 'url' && (
                  <form onSubmit={handleUrlSync} className="flex flex-wrap gap-2">
                    <input
                      required
                      type="url"
                      value={urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                      placeholder="https://docs.example.com/policy"
                      className="flex-1 min-w-[240px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                    />
                    <button
                      type="submit"
                      disabled={uploading}
                      className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Fetch & Index URL
                    </button>
                  </form>
                )}

                {ingestTab === 'api' && (
                  <form onSubmit={handleApiSync} className="grid grid-cols-1 md:grid-cols-3 gap-2">
                    <input
                      value={apiTitle}
                      onChange={(e) => setApiTitle(e.target.value)}
                      placeholder="Snapshot title"
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                    />
                    <input
                      required
                      type="url"
                      value={apiUrl}
                      onChange={(e) => setApiUrl(e.target.value)}
                      placeholder="https://api.example.com/v1/catalog"
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                    />
                    <button
                      type="submit"
                      disabled={uploading}
                      className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
                    >
                      Sync REST API JSON
                    </button>
                  </form>
                )}
              </div>

              {/* Sources Table */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Indexed Sources ({sources.length})
                </div>
                {sources.length === 0 ? (
                  <div className="p-6 text-xs text-slate-500 text-center">No sources indexed in this Knowledge Base yet.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="px-4 py-2.5 font-medium">Title</th>
                          <th className="px-4 py-2.5 font-medium">Type</th>
                          <th className="px-4 py-2.5 font-medium">Chunks / Embedded</th>
                          <th className="px-4 py-2.5 font-medium">Status</th>
                          <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {sources.map((src) => (
                          <tr key={src.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                            <td className="px-4 py-2.5">
                              <div className="font-medium text-slate-900 dark:text-white">{src.title}</div>
                              <div className="text-[11px] text-slate-500 font-mono">
                                v{src.version} · {src.authority_level}
                              </div>
                            </td>
                            <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-300">
                              {src.source_type}
                            </td>
                            <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              {src.chunk_count} / {src.embedded_count}
                            </td>
                            <td className="px-4 py-2.5">
                              <select
                                value={src.status}
                                onChange={(e) =>
                                  void handleToggleStatus(
                                    src,
                                    e.target.value as 'draft' | 'published' | 'archived'
                                  )
                                }
                                className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-200"
                              >
                                <option value="published">published</option>
                                <option value="draft">draft</option>
                                <option value="archived">archived</option>
                              </select>
                            </td>
                            <td className="px-4 py-2.5 text-right space-x-2 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => void handleInspectChunks(src)}
                                className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                              >
                                Chunks
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleReindex(src)}
                                className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                              >
                                <RefreshCw className="w-3 h-3" />
                                Embed
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Chunk Inspector */}
              {inspectingSource && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      Chunk Inspector: {inspectingSource.title} ({chunks.length} shown)
                    </div>
                    <button
                      type="button"
                      onClick={() => setInspectingSource(null)}
                      className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto space-y-2">
                    {chunks.map((c) => (
                      <div
                        key={c.id}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-xs"
                      >
                        <div className="flex items-center justify-between font-mono text-[11px] text-slate-500 mb-1">
                          <span>#{c.chunk_index} · {c.section} ({c.page_or_row})</span>
                          <span>{c.token_count} tok · {c.has_embedding ? 'vector+bm25' : 'bm25'}</span>
                        </div>
                        <div className="text-slate-700 dark:text-slate-200 whitespace-pre-wrap">{c.content}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Hybrid Retrieval Test Console */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Hybrid Retrieval Test Console (Vector + BM25 Lexical)
                </div>
                <form onSubmit={handleSearchTest} className="flex gap-2">
                  <input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Ask a test retrieval query (e.g. refrigerated cold-chain SLA or shipment refund)"
                    className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                  />
                  <button
                    type="submit"
                    disabled={searching}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                    Test Search
                  </button>
                </form>

                {searchResults && (
                  <div className="space-y-2 pt-2">
                    <div className="text-[11px] font-mono text-slate-500">
                      Strategy: {searchResults.strategy} · Latency: {searchResults.latencyMs} ms · Hits: {searchResults.results.length}
                    </div>
                    {searchResults.results.map((hit) => (
                      <div
                        key={hit.chunkId}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between font-medium text-slate-900 dark:text-white">
                          <span>{hit.sourceTitle} · {hit.section}</span>
                          <span className="font-mono tabular-nums text-blue-600 dark:text-blue-400">
                            score {hit.score.toFixed(3)}
                          </span>
                        </div>
                        <p className="text-slate-600 dark:text-slate-300">{hit.content}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
