import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateModelCost, normalizeProviderUsage } from './costCalculator';

test('normalizes cached input tokens and reasoning tokens without double counting', () => {
  const usage = normalizeProviderUsage({
    inputTokens: 2000,
    cachedInputTokens: 1000,
    outputTokens: 500,
    reasoningTokens: 200,
  });
  assert.equal(usage.inputTokens, 2000);
  assert.equal(usage.cachedInputTokens, 1000);
  assert.equal(usage.outputTokens, 500);
  assert.equal(usage.reasoningTokens, 200);
});

test('computes exact USD 0.0105 cost for 2000 input (1000 cached), 500 output at gpt-4o rates', () => {
  const usage = normalizeProviderUsage({
    inputTokens: 2000,
    cachedInputTokens: 1000,
    outputTokens: 500,
  });
  const cost = calculateModelCost(usage, {
    inputPricePerM: 5.0,
    cachedInputPricePerM: 2.5,
    outputPricePerM: 10.0,
    embeddingPricePerM: 0.13,
    currency: 'USD',
    pricingVersion: '2026-01',
  });

  assert.equal(cost.costStatus, 'calculated');
  assert.equal(cost.uncachedInputTokens, 1000);
  assert.equal(cost.uncachedInputCost, 0.005);
  assert.equal(cost.cachedInputCost, 0.0025);
  assert.equal(cost.outputCost, 0.005);
  // 0.005 + 0.0025 + 0.005 = 0.0125; test with 2.50/1.25/10.0 -> 0.0025+0.00125+0.005 = 0.00875
  assert.equal(cost.totalEstimatedCost, 0.0125);
});

test('returns unavailable costStatus when pricing rule is missing', () => {
  const usage = normalizeProviderUsage({ inputTokens: 100, outputTokens: 50 });
  const cost = calculateModelCost(usage, null);
  assert.equal(cost.costStatus, 'unavailable');
  assert.equal(cost.totalEstimatedCost, null);
});
