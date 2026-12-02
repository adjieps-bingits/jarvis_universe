import { getDb } from '../db/database';
import { decryptSecret } from '../security/crypto';
import { AzureOpenAIAdapter } from './azureOpenAI';
import { GeminiAdapter } from './geminiAdapter';
import type {
  AIProviderAdapter,
  ProviderConfigRecord,
  ProviderGenerateInput,
  ProviderGenerateResult,
  ProviderTestResult,
} from './types';
import type { AzureApiMode, AzureAuthMethod, ModelTier, ProviderType } from '../../shared/types';
import { estimateTokensFromText, normalizeProviderUsage } from '../finops/costCalculator';

class SimulatorAdapter implements AIProviderAdapter {
  getCapabilities(): Record<string, boolean> {
    return { chat: true, streaming: true, toolCalling: true, embeddings: false, simulated: true };
  }

  async testConnection(
    config: ProviderConfigRecord,
    testType: ProviderTestResult['testType']
  ): Promise<ProviderTestResult> {
    return {
      success: true,
      testType,
      latencyMs: 12,
      httpStatus: 200,
      model: 'jarvis-sim-v1',
      deployment: config.deploymentName,
      detail: 'SIMULATED PROVIDER (Load/Eval testing only — zero external AI cost).',
      capabilities: this.getCapabilities(),
    };
  }

  async generate(config: ProviderConfigRecord, input: ProviderGenerateInput): Promise<ProviderGenerateResult> {
    return this.simulate(config, input);
  }

  async stream(config: ProviderConfigRecord, input: ProviderGenerateInput): Promise<ProviderGenerateResult> {
    const res = await this.simulate(config, input);
    if (res.content && input.onDelta) {
      const words = res.content.split(' ');
      for (const w of words) {
        input.onDelta(w + ' ');
      }
    }
    return res;
  }

  async embed(): Promise<never> {
    throw new Error('Simulator does not produce real semantic embeddings.');
  }

  private async simulate(
    config: ProviderConfigRecord,
    input: ProviderGenerateInput
  ): Promise<ProviderGenerateResult> {
    const lastUser = [...input.messages].reverse().find((m) => m.role === 'user')?.content || '';
    const content = `[SIMULATED RESPONSE — Evaluation/Load Test Mode] Received: "${lastUser.slice(0, 120)}". Tools available: ${(input.tools || []).map((t) => t.name).join(', ') || 'none'}.`;
    return {
      content,
      toolCalls: [],
      usage: normalizeProviderUsage({
        inputTokens: estimateTokensFromText(input.messages.map((m) => m.content).join(' ')),
        outputTokens: estimateTokensFromText(content),
        modelCalls: 1,
        estimationMethod: 'estimated',
      }),
      modelUsed: 'jarvis-sim-v1',
      deploymentUsed: config.deploymentName || 'simulator',
      ttftMs: 10,
      latencyMs: 25,
    };
  }
}

const azureAdapter = new AzureOpenAIAdapter();
const geminiAdapter = new GeminiAdapter();
const simulatorAdapter = new SimulatorAdapter();

export function getAdapter(providerType: ProviderType): AIProviderAdapter {
  switch (providerType) {
    case 'azure_openai':
      return azureAdapter;
    case 'gemini':
      return geminiAdapter;
    case 'simulator':
      return simulatorAdapter;
  }
}

export function loadProviderConfig(providerId: string, tenantId: string): ProviderConfigRecord | null {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM ai_providers WHERE id = ? AND tenant_id = ? LIMIT 1`)
    .get(providerId, tenantId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return hydrateProviderRow(row, tenantId);
}

export function resolveTenantDefaultProvider(
  tenantId: string,
  preferredProviderId?: string
): ProviderConfigRecord | null {
  const db = getDb();
  let row: Record<string, unknown> | undefined;

  if (preferredProviderId) {
    row = db
      .prepare(`SELECT * FROM ai_providers WHERE id = ? AND tenant_id = ? AND enabled = 1 LIMIT 1`)
      .get(preferredProviderId, tenantId) as Record<string, unknown> | undefined;
  }

  if (!row) {
    row = db
      .prepare(
        `SELECT * FROM ai_providers
         WHERE tenant_id = ? AND enabled = 1 AND provider_type != 'simulator'
         ORDER BY is_default DESC, priority ASC, updated_at DESC
         LIMIT 1`
      )
      .get(tenantId) as Record<string, unknown> | undefined;
  }

  if (!row) return null;
  return hydrateProviderRow(row, tenantId);
}

function hydrateProviderRow(row: Record<string, unknown>, tenantId: string): ProviderConfigRecord {
  const db = getDb();
  let apiKey = '';
  if (row.credential_id) {
    const cred = db
      .prepare(`SELECT * FROM encrypted_credentials WHERE id = ? AND tenant_id = ? LIMIT 1`)
      .get(String(row.credential_id), tenantId) as Record<string, unknown> | undefined;
    if (cred) {
      apiKey = decryptSecret({
        ciphertext: String(cred.ciphertext),
        iv: String(cred.iv),
        authTag: String(cred.auth_tag),
        keyVersion: Number(cred.key_version || 1),
      });
    }
  }

  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    name: String(row.name),
    providerType: String(row.provider_type) as ProviderType,
    endpoint: String(row.endpoint),
    apiKey,
    authMethod: String(row.auth_method || 'api_key') as AzureAuthMethod,
    deploymentName: String(row.deployment_name),
    apiVersion: String(row.api_version || '2025-01-01-preview'),
    apiMode: String(row.api_mode || 'chat_completions') as AzureApiMode,
    defaultChatModel: String(row.default_chat_model),
    embeddingDeployment: String(row.embedding_deployment || ''),
    reasoningModel: String(row.reasoning_model || ''),
    visionModel: String(row.vision_model || ''),
    fallbackModel: String(row.fallback_model || ''),
    contextWindow: Number(row.context_window || 128000),
    maxOutputTokens: Number(row.max_output_tokens || 4096),
    temperature: row.temperature !== null && row.temperature !== undefined ? Number(row.temperature) : null,
    reasoningEffort: String(row.reasoning_effort || ''),
    timeoutMs: Number(row.timeout_ms || 30000),
    retryCount: Number(row.retry_count || 2),
    streamingEnabled: Number(row.streaming_enabled ?? 1) === 1,
    autoRoutingEnabled: Number(row.auto_routing_enabled ?? 1) === 1,
  };
}

export interface RoutingDecision {
  tier: ModelTier;
  model: string;
  deployment: string;
  reason: string;
}

export function selectIntelligentModelRoute(params: {
  provider: ProviderConfigRecord;
  requestedTier?: string;
  userMessage: string;
  hasVisionAttachment?: boolean;
  availableToolsCount: number;
  remainingBudgetUsd?: number | null;
}): RoutingDecision {
  const { provider, requestedTier, userMessage, hasVisionAttachment, availableToolsCount, remainingBudgetUsd } = params;

  if (!provider.autoRoutingEnabled || (requestedTier && requestedTier !== 'auto')) {
    const explicit = requestedTier === 'reasoning' && provider.reasoningModel
      ? provider.reasoningModel
      : requestedTier === 'fast' && provider.fallbackModel
      ? provider.fallbackModel
      : provider.defaultChatModel;
    return {
      tier: (requestedTier && requestedTier !== 'auto' ? requestedTier : 'standard') as ModelTier,
      model: explicit,
      deployment: provider.deploymentName,
      reason: provider.autoRoutingEnabled ? `Explicit model tier requested (${requestedTier}).` : 'Automatic routing disabled by administrator.',
    };
  }

  if (hasVisionAttachment && provider.visionModel) {
    return {
      tier: 'vision',
      model: provider.visionModel,
      deployment: provider.visionModel,
      reason: 'Image/vision input detected.',
    };
  }

  const trimmed = userMessage.trim();
  const isShortGreeting = trimmed.length <= 24 && /^(hi|hello|halo|hai|pagi|siang|sore|malam|thanks|makasih|ok|oke)\b/i.test(trimmed);
  if (isShortGreeting && provider.fallbackModel) {
    return {
      tier: 'fast',
      model: provider.fallbackModel,
      deployment: provider.fallbackModel,
      reason: 'Lightweight greeting routed to fast/fallback model.',
    };
  }

  const lowBudget = remainingBudgetUsd !== null && remainingBudgetUsd !== undefined && remainingBudgetUsd < 0.25;
  const complexAnalysis =
    !lowBudget &&
    provider.reasoningModel &&
    (trimmed.length > 300 ||
      availableToolsCount >= 3 ||
      /\b(analy[sz]e|analisis|bandingkan|compare|rekap|laporan|report|audit|diagnos|calculate|hitung)\b/i.test(trimmed));

  if (complexAnalysis) {
    return {
      tier: 'reasoning',
      model: provider.reasoningModel,
      deployment: provider.deploymentName,
      reason: 'Multi-step analysis or tool orchestration routed to reasoning model.',
    };
  }

  return {
    tier: 'standard',
    model: provider.defaultChatModel,
    deployment: provider.deploymentName,
    reason: 'Standard operational task routed to primary chat deployment.',
  };
}
