import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Calculator,
  DollarSign,
  Eye,
  Plus,
  ShieldAlert,
} from 'lucide-react';
import { api } from '../api/client';

interface UsageSummary {
  total_events: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_cached_tokens: number;
  total_embedding_tokens: number;
  total_model_calls: number;
  total_tool_calls: number;
  total_estimated_cost_usd: number;
}

interface UsageLedgerRow {
  id: string;
  execution_id: string;
  provider: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  embedding_tokens: number;
  estimated_cost_usd: number | null;
  cost_status: string;
  pricing_version: string | null;
  created_at: string;
}

interface PricingRow {
  id: string;
  provider: string;
  model: string;
  deployment: string;
  input_price_per_m: number;
  cached_input_price_per_m: number;
  output_price_per_m: number;
  embedding_price_per_m: number;
  currency: string;
  pricing_version: string;
}

interface BudgetRow {
  id: string;
  scope_type: string;
  scope_id: string;
  monthly_limit_usd: number | null;
  daily_limit_usd: number | null;
  monthly_token_limit: number | null;
  max_concurrent_requests: number;
  max_execution_cost_usd: number;
  hard_limit_enabled: number;
}

interface NotificationRow {
  id: string;
  severity: string;
  title: string;
  message: string;
  created_at: string;
}

interface MonitoringData {
  performance: {
    totalExecutions: number;
    failedExecutions: number;
    errorRatePct: number;
    avgDurationMs: number | null;
    p50DurationMs: number | null;
    p90DurationMs: number | null;
    p95DurationMs: number | null;
    p99DurationMs: number | null;
    maxDurationMs: number | null;
    avgTtftMs: number | null;
    p95TtftMs: number | null;
  };
  businessAnalytics: {
    totalConversations: number;
    uniqueUsers: number;
    totalMessages: number;
    messagesPerConversation: number;
    verifiedResolvedCount: number;
    resolutionRatePct: number;
    escalationRatePct: number;
    toolExecutionsTotal: number;
    toolSuccessRatePct: number | null;
    costPerConversationUsd: number | null;
    costPerResolutionUsd: number | null;
  };
  providerHealth: Array<{
    id: string;
    name: string;
    provider_type: string;
    health_status: string;
    last_tested_at: string | null;
    last_error: string | null;
  }>;
}

interface ExecutionRow {
  id: string;
  agent_name: string;
  channel: string;
  status: string;
  model_used: string | null;
  total_duration_ms: number | null;
  ttft_ms: number | null;
  input_tokens: number;
  output_tokens: number;
  estimated_cost_usd: number | null;
  cost_status: string;
  started_at: string;
}

export const FinOpsAndMonitoring: React.FC<{ initialTab?: 'finops' | 'monitoring' }> = ({
  initialTab = 'finops',
}) => {
  const [section, setSection] = useState<'usage' | 'pricing' | 'budgets' | 'monitoring' | 'traces'>(
    initialTab === 'monitoring' ? 'monitoring' : 'usage'
  );
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  // FinOps State
  const [usageSummary, setUsageSummary] = useState<UsageSummary | null>(null);
  const [ledger, setLedger] = useState<UsageLedgerRow[]>([]);
  const [pricing, setPricing] = useState<PricingRow[]>([]);
  const [budgets, setBudgets] = useState<BudgetRow[]>([]);
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [commercials, setCommercials] = useState<{
    planName: string;
    subscriptionRevenueUsd: number;
    directAiCostUsd: number;
    grossProfitUsd: number;
    grossMarginPct: number | null;
  } | null>(null);

  // Pricing Form & Preview Calculator
  const [newPrice, setNewPrice] = useState({
    provider: 'azure_openai',
    model: 'gpt-4o',
    deployment: '*',
    inputPricePerM: '2.5',
    cachedInputPricePerM: '1.25',
    outputPricePerM: '10.0',
    embeddingPricePerM: '0.13',
  });
  const [calcInput, setCalcInput] = useState({
    inputTokens: '2000',
    cachedInputTokens: '1000',
    outputTokens: '500',
    embeddingTokens: '0',
    inputPricePerM: '2.5',
    cachedInputPricePerM: '1.25',
    outputPricePerM: '10.0',
    embeddingPricePerM: '0.13',
  });
  const [calcResult, setCalcResult] = useState<Record<string, unknown> | null>(null);

  // Budget Form
  const [budgetForm, setBudgetForm] = useState({
    monthlyLimitUsd: '100',
    dailyLimitUsd: '20',
    maxConcurrentRequests: '10',
    maxExecutionCostUsd: '2.0',
    hardLimitEnabled: true,
  });

  // Monitoring & Executions
  const [monitoring, setMonitoring] = useState<MonitoringData | null>(null);
  const [executions, setExecutions] = useState<ExecutionRow[]>([]);
  const [selectedTrace, setSelectedTrace] = useState<{
    execution: Record<string, unknown>;
    steps: Array<Record<string, unknown>>;
    toolCalls: Array<Record<string, unknown>>;
    approvals: Array<Record<string, unknown>>;
  } | null>(null);

  useEffect(() => {
    setSection(initialTab === 'monitoring' ? 'monitoring' : 'usage');
  }, [initialTab]);

  const loadData = async () => {
    setError('');
    try {
      const [uRes, pRes, bRes, mRes, eRes] = await Promise.all([
        api.get<{ summary: UsageSummary; ledger: UsageLedgerRow[] }>('/api/v1/usage'),
        api.get<{ pricing: PricingRow[] }>('/api/finops/pricing'),
        api.get<{
          budgets: BudgetRow[];
          notifications: NotificationRow[];
          commercials: NonNullable<typeof commercials>;
        }>('/api/finops/budgets'),
        api.get<MonitoringData>('/api/monitoring/overview'),
        api.get<{ executions: ExecutionRow[] }>('/api/v1/executions'),
      ]);
      setUsageSummary(uRes.summary);
      setLedger(uRes.ledger);
      setPricing(pRes.pricing);
      setBudgets(bRes.budgets);
      setNotifications(bRes.notifications);
      setCommercials(bRes.commercials);
      if (bRes.budgets[0]) {
        setBudgetForm({
          monthlyLimitUsd: String(bRes.budgets[0].monthly_limit_usd ?? ''),
          dailyLimitUsd: String(bRes.budgets[0].daily_limit_usd ?? ''),
          maxConcurrentRequests: String(bRes.budgets[0].max_concurrent_requests ?? 10),
          maxExecutionCostUsd: String(bRes.budgets[0].max_execution_cost_usd ?? 2.0),
          hardLimitEnabled: Boolean(bRes.budgets[0].hard_limit_enabled),
        });
      }
      setMonitoring(mRes);
      setExecutions(eRes.executions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load FinOps and monitoring telemetry.');
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleAddPricing = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await api.post('/api/finops/pricing', {
        provider: newPrice.provider,
        model: newPrice.model,
        deployment: newPrice.deployment || '*',
        inputPricePerM: Number(newPrice.inputPricePerM),
        cachedInputPricePerM: Number(newPrice.cachedInputPricePerM),
        outputPricePerM: Number(newPrice.outputPricePerM),
        embeddingPricePerM: Number(newPrice.embeddingPricePerM),
      });
      setMessage('Pricing catalog rule saved.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save pricing rule.');
    }
  };

  const handleCalcPreview = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.post<Record<string, unknown>>('/api/finops/calculate-preview', {
        inputTokens: Number(calcInput.inputTokens),
        cachedInputTokens: Number(calcInput.cachedInputTokens),
        outputTokens: Number(calcInput.outputTokens),
        embeddingTokens: Number(calcInput.embeddingTokens),
        inputPricePerM: Number(calcInput.inputPricePerM),
        cachedInputPricePerM: Number(calcInput.cachedInputPricePerM),
        outputPricePerM: Number(calcInput.outputPricePerM),
        embeddingPricePerM: Number(calcInput.embeddingPricePerM),
      });
      setCalcResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview calculation failed.');
    }
  };

  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await api.post('/api/finops/budgets', {
        monthlyLimitUsd: budgetForm.monthlyLimitUsd ? Number(budgetForm.monthlyLimitUsd) : null,
        dailyLimitUsd: budgetForm.dailyLimitUsd ? Number(budgetForm.dailyLimitUsd) : null,
        maxConcurrentRequests: Number(budgetForm.maxConcurrentRequests),
        maxExecutionCostUsd: Number(budgetForm.maxExecutionCostUsd),
        hardLimitEnabled: budgetForm.hardLimitEnabled,
      });
      setMessage('Atomic tenant budget policy updated.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update budget.');
    }
  };

  const handleInspectExecution = async (executionId: string) => {
    try {
      const detail = await api.get<NonNullable<typeof selectedTrace>>(`/api/v1/executions/${executionId}`);
      setSelectedTrace(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load execution trace.');
    }
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            FinOps, Cost Governance & Performance Monitoring
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Normalized token ledger (without double-counting cached tokens), editable pricing catalog, atomic budget enforcement, P50/P90/P95/P99 latency, and trace inspection.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 border border-slate-200 dark:border-slate-800 rounded-lg p-1 bg-white dark:bg-slate-900">
          {[
            { id: 'usage' as const, label: 'Usage Ledger' },
            { id: 'pricing' as const, label: 'Pricing & Formula' },
            { id: 'budgets' as const, label: 'Budgets & Margin' },
            { id: 'monitoring' as const, label: 'Latency & KPIs' },
            { id: 'traces' as const, label: 'Execution Traces' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                section === tab.id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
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

      {section === 'usage' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="text-xs text-slate-500">Total Estimated AI Cost</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
                ${Number(usageSummary?.total_estimated_cost_usd ?? 0).toFixed(4)}
              </div>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="text-xs text-slate-500">Input / Cached Tokens</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
                {Number(usageSummary?.total_input_tokens ?? 0).toLocaleString()}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                cached: {Number(usageSummary?.total_cached_tokens ?? 0).toLocaleString()}
              </div>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="text-xs text-slate-500">Output / Embedding Tokens</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
                {Number(usageSummary?.total_output_tokens ?? 0).toLocaleString()}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                embed: {Number(usageSummary?.total_embedding_tokens ?? 0).toLocaleString()}
              </div>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="text-xs text-slate-500">Model & Tool Calls</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
                {Number(usageSummary?.total_model_calls ?? 0)} / {Number(usageSummary?.total_tool_calls ?? 0)}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200">
              Append-Only Usage Ledger ({ledger.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5">Timestamp</th>
                    <th className="px-4 py-2.5">Provider / Model</th>
                    <th className="px-4 py-2.5">In (Cached)</th>
                    <th className="px-4 py-2.5">Out</th>
                    <th className="px-4 py-2.5">Cost USD</th>
                    <th className="px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {ledger.map((row) => (
                    <tr key={row.id}>
                      <td className="px-4 py-2 font-mono text-slate-500">{row.created_at.slice(0, 19).replace('T', ' ')}</td>
                      <td className="px-4 py-2 font-mono text-slate-800 dark:text-slate-200">
                        {row.provider} / {row.model}
                      </td>
                      <td className="px-4 py-2 font-mono tabular-nums">
                        {row.input_tokens} ({row.cached_tokens})
                      </td>
                      <td className="px-4 py-2 font-mono tabular-nums">{row.output_tokens}</td>
                      <td className="px-4 py-2 font-mono tabular-nums">
                        {row.estimated_cost_usd != null ? `$${Number(row.estimated_cost_usd).toFixed(6)}` : 'unavailable'}
                      </td>
                      <td className="px-4 py-2 font-mono text-slate-500">{row.cost_status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {section === 'pricing' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-4">
            <form
              onSubmit={handleAddPricing}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
            >
              <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5 text-blue-600" />
                Add / Update Pricing Catalog Rule ($ per 1M tokens)
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 text-xs">
                <input
                  value={newPrice.provider}
                  onChange={(e) => setNewPrice((p) => ({ ...p, provider: e.target.value }))}
                  placeholder="Provider"
                  className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
                <input
                  value={newPrice.model}
                  onChange={(e) => setNewPrice((p) => ({ ...p, model: e.target.value }))}
                  placeholder="Model"
                  className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
                <input
                  value={newPrice.inputPricePerM}
                  onChange={(e) => setNewPrice((p) => ({ ...p, inputPricePerM: e.target.value }))}
                  placeholder="Input $/1M"
                  className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
                <input
                  value={newPrice.cachedInputPricePerM}
                  onChange={(e) => setNewPrice((p) => ({ ...p, cachedInputPricePerM: e.target.value }))}
                  placeholder="Cached $/1M"
                  className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
                <input
                  value={newPrice.outputPricePerM}
                  onChange={(e) => setNewPrice((p) => ({ ...p, outputPricePerM: e.target.value }))}
                  placeholder="Output $/1M"
                  className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
                <input
                  value={newPrice.embeddingPricePerM}
                  onChange={(e) => setNewPrice((p) => ({ ...p, embeddingPricePerM: e.target.value }))}
                  placeholder="Embed $/1M"
                  className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
                <button
                  type="submit"
                  className="col-span-2 px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-700 text-white font-medium cursor-pointer"
                >
                  Save Pricing Rule
                </button>
              </div>
            </form>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold">
                Effective Pricing Catalog
              </div>
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Provider / Model</th>
                    <th className="px-3 py-2">Input $/1M</th>
                    <th className="px-3 py-2">Cached $/1M</th>
                    <th className="px-3 py-2">Output $/1M</th>
                    <th className="px-3 py-2">Version</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {pricing.map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2 font-mono">{r.provider} / {r.model}</td>
                      <td className="px-3 py-2 font-mono tabular-nums">${r.input_price_per_m}</td>
                      <td className="px-3 py-2 font-mono tabular-nums">${r.cached_input_price_per_m}</td>
                      <td className="px-3 py-2 font-mono tabular-nums">${r.output_price_per_m}</td>
                      <td className="px-3 py-2 font-mono text-slate-500">{r.pricing_version}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <form
            onSubmit={handleCalcPreview}
            className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 h-fit"
          >
            <div className="text-xs font-semibold flex items-center gap-1.5 text-slate-900 dark:text-white">
              <Calculator className="w-4 h-4 text-blue-600" />
              Cost Formula Verification Console
            </div>
            <p className="text-[11px] text-slate-500">
              Verifies: uncached = max(0, input - cached); avoids cached double-counting.
            </p>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <label className="space-y-1">
                <span className="text-slate-500">Total Input Tokens</span>
                <input
                  value={calcInput.inputTokens}
                  onChange={(e) => setCalcInput((c) => ({ ...c, inputTokens: e.target.value }))}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">Cached Input Tokens</span>
                <input
                  value={calcInput.cachedInputTokens}
                  onChange={(e) => setCalcInput((c) => ({ ...c, cachedInputTokens: e.target.value }))}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">Output Tokens</span>
                <input
                  value={calcInput.outputTokens}
                  onChange={(e) => setCalcInput((c) => ({ ...c, outputTokens: e.target.value }))}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">Input $/1M</span>
                <input
                  value={calcInput.inputPricePerM}
                  onChange={(e) => setCalcInput((c) => ({ ...c, inputPricePerM: e.target.value }))}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
              </label>
            </div>
            <button
              type="submit"
              className="w-full py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium cursor-pointer"
            >
              Compute Exact Breakdown
            </button>
            {calcResult && (
              <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto">
                {JSON.stringify(calcResult, null, 2)}
              </pre>
            )}
          </form>
        </div>
      )}

      {section === 'budgets' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleSaveBudget}
            className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
          >
            <div className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-blue-600" />
              Atomic Budget & Concurrency Policy
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-slate-500">Monthly Hard Limit (USD)</span>
                <input
                  value={budgetForm.monthlyLimitUsd}
                  onChange={(e) => setBudgetForm((b) => ({ ...b, monthlyLimitUsd: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">Daily Hard Limit (USD)</span>
                <input
                  value={budgetForm.dailyLimitUsd}
                  onChange={(e) => setBudgetForm((b) => ({ ...b, dailyLimitUsd: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">Max Concurrent Executions</span>
                <input
                  value={budgetForm.maxConcurrentRequests}
                  onChange={(e) => setBudgetForm((b) => ({ ...b, maxConcurrentRequests: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">Max Single Execution Cost (USD)</span>
                <input
                  value={budgetForm.maxExecutionCostUsd}
                  onChange={(e) => setBudgetForm((b) => ({ ...b, maxExecutionCostUsd: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
              </label>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={budgetForm.hardLimitEnabled}
                onChange={(e) => setBudgetForm((b) => ({ ...b, hardLimitEnabled: e.target.checked }))}
              />
              Enforce atomic SQLite `BEGIN IMMEDIATE` hard ceiling (returns HTTP 402 BUDGET_EXCEEDED)
            </label>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
            >
              Save Budget Guardrail
            </button>
          </form>

          <div className="lg:col-span-6 space-y-4">
            {commercials && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                <div className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <DollarSign className="w-4 h-4 text-emerald-600" />
                  Commercial Gross Margin ({commercials.planName})
                </div>
                <div className="grid grid-cols-3 gap-3 text-xs">
                  <div>
                    <div className="text-slate-500">Plan Revenue</div>
                    <div className="text-lg font-bold font-mono tabular-nums">
                      ${commercials.subscriptionRevenueUsd.toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Direct AI Cost</div>
                    <div className="text-lg font-bold font-mono tabular-nums">
                      ${commercials.directAiCostUsd.toFixed(4)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Gross Margin</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                      {commercials.grossMarginPct != null ? `${commercials.grossMarginPct}%` : 'N/A'}
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 text-amber-500" />
                Budget Threshold Alerts ({notifications.length})
              </div>
              {notifications.length === 0 ? (
                <div className="text-xs text-slate-500">No threshold alerts triggered.</div>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {notifications.map((n) => (
                    <div key={n.id} className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
                      <div className="font-semibold text-slate-900 dark:text-white">{n.title}</div>
                      <div className="text-slate-600 dark:text-slate-300">{n.message}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {section === 'monitoring' && monitoring && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="text-xs text-slate-500">P50 / P95 Latency</div>
              <div className="text-xl font-bold font-mono tabular-nums mt-1">
                {monitoring.performance.p50DurationMs ?? '—'} / {monitoring.performance.p95DurationMs ?? '—'} ms
              </div>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="text-xs text-slate-500">P99 / Max Latency</div>
              <div className="text-xl font-bold font-mono tabular-nums mt-1">
                {monitoring.performance.p99DurationMs ?? '—'} / {monitoring.performance.maxDurationMs ?? '—'} ms
              </div>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="text-xs text-slate-500">Avg TTFT</div>
              <div className="text-xl font-bold font-mono tabular-nums mt-1">
                {monitoring.performance.avgTtftMs ?? '—'} ms
              </div>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="text-xs text-slate-500">Error Rate</div>
              <div className="text-xl font-bold font-mono tabular-nums mt-1">
                {monitoring.performance.errorRatePct}%
              </div>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="text-xs text-slate-500">Resolution Rate</div>
              <div className="text-xl font-bold font-mono tabular-nums mt-1">
                {monitoring.businessAnalytics.resolutionRatePct}%
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2 text-xs">
              <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Activity className="w-4 h-4 text-blue-600" />
                Business Analytics
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1 font-mono tabular-nums">
                <div>Total Conversations: {monitoring.businessAnalytics.totalConversations}</div>
                <div>Unique Users: {monitoring.businessAnalytics.uniqueUsers}</div>
                <div>Messages / Conv: {monitoring.businessAnalytics.messagesPerConversation}</div>
                <div>Escalation Rate: {monitoring.businessAnalytics.escalationRatePct}%</div>
                <div>Tool Calls Total: {monitoring.businessAnalytics.toolExecutionsTotal}</div>
                <div>
                  Tool Success:{' '}
                  {monitoring.businessAnalytics.toolSuccessRatePct != null
                    ? `${monitoring.businessAnalytics.toolSuccessRatePct}%`
                    : '—'}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2 text-xs">
              <div className="font-semibold text-slate-900 dark:text-white">Provider Health Status</div>
              {monitoring.providerHealth.length === 0 ? (
                <div className="text-slate-500">No providers configured yet.</div>
              ) : (
                monitoring.providerHealth.map((ph) => (
                  <div key={ph.id} className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800 last:border-0">
                    <span className="font-medium">{ph.name} ({ph.provider_type})</span>
                    <span className="font-mono text-slate-500">{ph.health_status}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {section === 'traces' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold">
              Recent Executions ({executions.length})
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[480px] overflow-y-auto">
              {executions.map((ex) => (
                <button
                  key={ex.id}
                  type="button"
                  onClick={() => void handleInspectExecution(ex.id)}
                  className="w-full text-left px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 flex items-center justify-between gap-2 text-xs cursor-pointer"
                >
                  <div>
                    <div className="font-medium text-slate-900 dark:text-white">
                      {ex.agent_name || 'Agent'} · <span className="font-mono">{ex.status}</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {ex.id} · {ex.model_used || 'n/a'}
                    </div>
                  </div>
                  <div className="text-right font-mono tabular-nums text-[11px] text-slate-500">
                    <div>{ex.total_duration_ms ?? '—'} ms</div>
                    <div>{ex.input_tokens} in / {ex.output_tokens} out</div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="text-xs font-semibold flex items-center gap-1.5 text-slate-900 dark:text-white">
              <Eye className="w-4 h-4 text-blue-600" />
              Execution Step Inspector
            </div>
            {!selectedTrace ? (
              <div className="text-xs text-slate-500 py-8 text-center">
                Select an execution on the left to inspect its step timeline, tool payloads, and cost breakdown.
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-96">
                  {JSON.stringify(selectedTrace, null, 2)}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
