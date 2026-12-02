export type PlatformRole =
  | 'platform_owner'
  | 'platform_admin'
  | 'platform_finance'
  | 'platform_support'
  | 'platform_auditor';

export type TenantRole =
  | 'tenant_owner'
  | 'tenant_admin'
  | 'agent_builder'
  | 'knowledge_manager'
  | 'integration_manager'
  | 'supervisor'
  | 'human_support_agent'
  | 'analyst'
  | 'end_user'
  | 'api_service_account';

export type ApiScope =
  | 'agent:read'
  | 'conversation:create'
  | 'conversation:read'
  | 'message:create'
  | 'execution:approve'
  | 'knowledge:read'
  | 'knowledge:write'
  | 'usage:read'
  | 'admin:manage';

export type ProviderType = 'azure_openai' | 'gemini' | 'simulator';
export type AzureApiMode = 'chat_completions' | 'responses';
export type AzureAuthMethod = 'api_key' | 'entra_id' | 'managed_identity';
export type ModelTier = 'fast' | 'standard' | 'reasoning' | 'vision' | 'embedding';

export type RiskLevel = 0 | 1 | 2 | 3 | 4;

export type AgentStatus = 'draft' | 'development' | 'uat' | 'published' | 'archived';

export type SSEEventType =
  | 'request.started'
  | 'agent.status'
  | 'context.loaded'
  | 'knowledge.search.started'
  | 'knowledge.search.completed'
  | 'tool.started'
  | 'tool.completed'
  | 'tool.failed'
  | 'approval.required'
  | 'approval.completed'
  | 'response.delta'
  | 'response.completed'
  | 'response.failed'
  | 'usage.completed'
  | 'request.cancelled';

export interface SSEEventPayload {
  eventId: string;
  type: SSEEventType;
  timestamp: string;
  correlationId: string;
  executionId?: string;
  conversationId?: string;
  label?: string;
  detail?: string;
  data?: Record<string, unknown>;
}

export interface CitationItem {
  sourceId: string;
  sourceTitle: string;
  chunkId: string;
  section?: string;
  pageOrRow?: string;
  snippet: string;
  score: number;
  authority?: string;
  version?: number;
}

export interface ApprovalRequestItem {
  id: string;
  executionId: string;
  conversationId: string;
  toolId: string;
  toolName: string;
  riskLevel: RiskLevel;
  proposedAction: string;
  destination?: string;
  affectedRecords?: string;
  expectedImpact?: string;
  arguments: Record<string, unknown>;
  argumentsHash: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'invalidated';
  createdAt: string;
  decidedAt?: string;
  decidedBy?: string;
}

export interface ArtifactItem {
  id: string;
  tenantId: string;
  conversationId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  downloadUrl: string;
  createdAt: string;
}

export interface ActivityStep {
  id: string;
  type: SSEEventType;
  label: string;
  detail?: string;
  timestamp: string;
  status: 'running' | 'completed' | 'failed' | 'waiting';
}

export interface NormalizedUsage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  reasoningTokens: number;
  embeddingTokens: number;
  modelCalls: number;
  toolCalls: number;
  estimationMethod: 'provider_reported' | 'estimated';
}

export interface CostBreakdown {
  uncachedInputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  embeddingTokens: number;
  uncachedInputCost: number | null;
  cachedInputCost: number | null;
  outputCost: number | null;
  embeddingCost: number | null;
  totalEstimatedCost: number | null;
  currency: string;
  pricingVersion: string | null;
  costStatus: 'calculated' | 'unavailable';
}

export interface AuthSessionUser {
  id: string;
  email: string;
  name: string;
  platformRole: PlatformRole | null;
  tenantId: string;
  tenantName: string;
  workspaceId: string;
  workspaceName: string;
  tenantRole: TenantRole;
  isDemo: boolean;
}
