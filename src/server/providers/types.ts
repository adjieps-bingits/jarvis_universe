import type { AzureApiMode, AzureAuthMethod, NormalizedUsage, ProviderType } from '../../shared/types';

export interface ProviderMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_call_id?: string;
  name?: string;
  tool_calls?: ProviderToolCall[];
}

export interface ProviderToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ProviderToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ProviderConfigRecord {
  id: string;
  tenantId: string;
  name: string;
  providerType: ProviderType;
  endpoint: string;
  apiKey?: string;
  authMethod: AzureAuthMethod;
  deploymentName: string;
  apiVersion: string;
  apiMode: AzureApiMode;
  defaultChatModel: string;
  embeddingDeployment: string;
  reasoningModel: string;
  visionModel: string;
  fallbackModel: string;
  contextWindow: number;
  maxOutputTokens: number;
  temperature: number | null;
  reasoningEffort: string;
  timeoutMs: number;
  retryCount: number;
  streamingEnabled: boolean;
  autoRoutingEnabled: boolean;
}

export interface ProviderGenerateInput {
  messages: ProviderMessage[];
  tools?: ProviderToolDefinition[];
  modelOverride?: string;
  deploymentOverride?: string;
  temperature?: number | null;
  maxOutputTokens?: number;
  reasoningEffort?: string;
  signal?: AbortSignal;
  onDelta?: (deltaText: string) => void;
}

export interface ProviderGenerateResult {
  content: string;
  toolCalls: ProviderToolCall[];
  usage: NormalizedUsage;
  modelUsed: string;
  deploymentUsed: string;
  providerRequestId?: string;
  ttftMs?: number;
  latencyMs: number;
}

export interface ProviderTestResult {
  success: boolean;
  testType: 'connection' | 'chat' | 'embedding' | 'streaming' | 'tool_calling';
  latencyMs: number;
  httpStatus?: number;
  model?: string;
  deployment?: string;
  detail: string;
  capabilities?: Record<string, boolean>;
}

export interface AIProviderAdapter {
  testConnection(config: ProviderConfigRecord, testType: ProviderTestResult['testType']): Promise<ProviderTestResult>;
  getCapabilities(config: ProviderConfigRecord): Record<string, boolean>;
  generate(config: ProviderConfigRecord, input: ProviderGenerateInput): Promise<ProviderGenerateResult>;
  stream(config: ProviderConfigRecord, input: ProviderGenerateInput): Promise<ProviderGenerateResult>;
  embed(config: ProviderConfigRecord, texts: string[]): Promise<{ embeddings: number[][]; usage: NormalizedUsage }>;
}
