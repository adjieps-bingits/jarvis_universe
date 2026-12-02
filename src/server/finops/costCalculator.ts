import type { CostBreakdown, NormalizedUsage } from '../../shared/types';

export interface PricingRule {
  inputPricePerM: number;
  cachedInputPricePerM: number;
  outputPricePerM: number;
  embeddingPricePerM: number;
  currency: string;
  pricingVersion: string;
}

export function normalizeProviderUsage(raw: {
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  reasoningTokens?: number;
  embeddingTokens?: number;
  modelCalls?: number;
  toolCalls?: number;
  estimationMethod?: 'provider_reported' | 'estimated';
}): NormalizedUsage {
  const inputTokens = Math.max(0, Math.floor(raw.inputTokens ?? 0));
  const outputTokens = Math.max(0, Math.floor(raw.outputTokens ?? 0));
  // Cached input tokens are a subset of total input tokens in Azure OpenAI / OpenAI reporting.
  const cachedInputTokens = Math.min(inputTokens, Math.max(0, Math.floor(raw.cachedInputTokens ?? 0)));
  // Reasoning tokens are already included in output_tokens in OpenAI/Azure reporting; preserve separately without double-counting.
  const reasoningTokens = Math.min(outputTokens, Math.max(0, Math.floor(raw.reasoningTokens ?? 0)));
  const embeddingTokens = Math.max(0, Math.floor(raw.embeddingTokens ?? 0));

  return {
    inputTokens,
    outputTokens,
    cachedInputTokens,
    reasoningTokens,
    embeddingTokens,
    modelCalls: Math.max(0, Math.floor(raw.modelCalls ?? 1)),
    toolCalls: Math.max(0, Math.floor(raw.toolCalls ?? 0)),
    estimationMethod: raw.estimationMethod ?? 'provider_reported',
  };
}

export function calculateModelCost(
  usage: NormalizedUsage,
  pricing: PricingRule | null | undefined
): CostBreakdown {
  const uncachedInputTokens = Math.max(0, usage.inputTokens - usage.cachedInputTokens);

  if (!pricing) {
    return {
      uncachedInputTokens,
      cachedInputTokens: usage.cachedInputTokens,
      outputTokens: usage.outputTokens,
      embeddingTokens: usage.embeddingTokens,
      uncachedInputCost: null,
      cachedInputCost: null,
      outputCost: null,
      embeddingCost: null,
      totalEstimatedCost: null,
      currency: 'USD',
      pricingVersion: null,
      costStatus: 'unavailable',
    };
  }

  const uncachedInputCost = roundUsd((uncachedInputTokens / 1_000_000) * pricing.inputPricePerM);
  const cachedInputCost = roundUsd((usage.cachedInputTokens / 1_000_000) * pricing.cachedInputPricePerM);
  const outputCost = roundUsd((usage.outputTokens / 1_000_000) * pricing.outputPricePerM);
  const embeddingCost = roundUsd((usage.embeddingTokens / 1_000_000) * pricing.embeddingPricePerM);
  const totalEstimatedCost = roundUsd(uncachedInputCost + cachedInputCost + outputCost + embeddingCost);

  return {
    uncachedInputTokens,
    cachedInputTokens: usage.cachedInputTokens,
    outputTokens: usage.outputTokens,
    embeddingTokens: usage.embeddingTokens,
    uncachedInputCost,
    cachedInputCost,
    outputCost,
    embeddingCost,
    totalEstimatedCost,
    currency: pricing.currency || 'USD',
    pricingVersion: pricing.pricingVersion,
    costStatus: 'calculated',
  };
}

export function estimateTokensFromText(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function roundUsd(val: number): number {
  return Math.round(val * 1_000_000_000) / 1_000_000_000;
}
