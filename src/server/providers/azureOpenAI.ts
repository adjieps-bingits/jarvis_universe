import type {
  AIProviderAdapter,
  ProviderConfigRecord,
  ProviderGenerateInput,
  ProviderGenerateResult,
  ProviderTestResult,
  ProviderToolCall,
} from './types';
import { estimateTokensFromText, normalizeProviderUsage } from '../finops/costCalculator';
import { redactSensitiveText } from '../security/crypto';

function normalizeEndpoint(endpoint: string): string {
  return endpoint.trim().replace(/\/+$/, '');
}

function buildAuthHeaders(config: ProviderConfigRecord): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (config.authMethod === 'entra_id' || config.authMethod === 'managed_identity') {
    if (config.apiKey) {
      headers['Authorization'] = config.apiKey.startsWith('Bearer ')
        ? config.apiKey
        : `Bearer ${config.apiKey}`;
    }
  } else if (config.apiKey) {
    headers['api-key'] = config.apiKey;
  }
  return headers;
}

function safeJsonParse(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return { raw };
  }
}

export class AzureOpenAIAdapter implements AIProviderAdapter {
  getCapabilities(config: ProviderConfigRecord): Record<string, boolean> {
    const modelLower = (config.defaultChatModel || '').toLowerCase();
    const isReasoning = modelLower.startsWith('o1') || modelLower.startsWith('o3') || modelLower.startsWith('o4') || modelLower.includes('gpt-5');
    return {
      chat: true,
      streaming: config.streamingEnabled,
      toolCalling: true,
      embeddings: Boolean(config.embeddingDeployment),
      vision: Boolean(config.visionModel) || modelLower.includes('4o') || modelLower.includes('4.1') || modelLower.includes('gpt-5'),
      responsesApi: config.apiMode === 'responses',
      reasoningEffort: isReasoning,
    };
  }

  async testConnection(
    config: ProviderConfigRecord,
    testType: ProviderTestResult['testType']
  ): Promise<ProviderTestResult> {
    const start = Date.now();
    try {
      if (!config.endpoint || (!config.apiKey && config.authMethod === 'api_key')) {
        return {
          success: false,
          testType,
          latencyMs: Date.now() - start,
          detail: 'Azure Endpoint and Credential are required before testing.',
        };
      }

      if (testType === 'embedding') {
        if (!config.embeddingDeployment) {
          return {
            success: false,
            testType,
            latencyMs: Date.now() - start,
            detail: 'Embedding Deployment name is not configured.',
          };
        }
        const res = await this.embed(config, ['JARVIS embedding health check']);
        return {
          success: res.embeddings.length > 0 && res.embeddings[0].length > 0,
          testType,
          latencyMs: Date.now() - start,
          httpStatus: 200,
          deployment: config.embeddingDeployment,
          detail: `Embedding vector returned (${res.embeddings[0]?.length ?? 0} dimensions, ${res.usage.embeddingTokens} tokens).`,
          capabilities: this.getCapabilities(config),
        };
      }

      if (testType === 'streaming') {
        let chunks = 0;
        const result = await this.stream(config, {
          messages: [{ role: 'user', content: 'Reply with OK in one word.' }],
          maxOutputTokens: 16,
          onDelta: () => {
            chunks += 1;
          },
        });
        return {
          success: true,
          testType,
          latencyMs: Date.now() - start,
          httpStatus: 200,
          model: result.modelUsed,
          deployment: result.deploymentUsed,
          detail: `Streaming succeeded (${chunks} chunks, TTFT ${result.ttftMs ?? result.latencyMs}ms, "${result.content.slice(0, 40)}").`,
          capabilities: this.getCapabilities(config),
        };
      }

      if (testType === 'tool_calling') {
        const result = await this.generate(config, {
          messages: [{ role: 'user', content: 'Call the ping tool with status="healthy".' }],
          tools: [
            {
              name: 'ping',
              description: 'Verify tool calling support',
              parameters: {
                type: 'object',
                properties: { status: { type: 'string' } },
                required: ['status'],
              },
            },
          ],
          maxOutputTokens: 64,
        });
        return {
          success: result.toolCalls.length > 0 || result.content.length > 0,
          testType,
          latencyMs: Date.now() - start,
          httpStatus: 200,
          model: result.modelUsed,
          deployment: result.deploymentUsed,
          detail:
            result.toolCalls.length > 0
              ? `Tool calling verified (${result.toolCalls[0].name} invoked).`
              : `Model responded without invoking tool: "${result.content.slice(0, 60)}"`,
          capabilities: this.getCapabilities(config),
        };
      }

      // connection or chat
      const result = await this.generate(config, {
        messages: [{ role: 'user', content: 'Respond with exactly: READY' }],
        maxOutputTokens: 16,
      });
      return {
        success: true,
        testType,
        latencyMs: Date.now() - start,
        httpStatus: 200,
        model: result.modelUsed,
        deployment: result.deploymentUsed,
        detail: `Connected to Azure OpenAI (${config.apiMode}). Response: "${result.content.slice(0, 50)}" (${result.usage.inputTokens} in / ${result.usage.outputTokens} out tokens).`,
        capabilities: this.getCapabilities(config),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        success: false,
        testType,
        latencyMs: Date.now() - start,
        detail: redactSensitiveText(msg),
      };
    }
  }

  async generate(
    config: ProviderConfigRecord,
    input: ProviderGenerateInput
  ): Promise<ProviderGenerateResult> {
    if (config.apiMode === 'responses') {
      return this.callResponsesApi(config, input, false);
    }
    return this.callChatCompletionsApi(config, input, false);
  }

  async stream(
    config: ProviderConfigRecord,
    input: ProviderGenerateInput
  ): Promise<ProviderGenerateResult> {
    if (!config.streamingEnabled) {
      const res = await this.generate(config, input);
      if (res.content && input.onDelta) input.onDelta(res.content);
      return res;
    }
    if (config.apiMode === 'responses') {
      return this.callResponsesApi(config, input, true);
    }
    return this.callChatCompletionsApi(config, input, true);
  }

  async embed(
    config: ProviderConfigRecord,
    texts: string[]
  ): Promise<{ embeddings: number[][]; usage: ReturnType<typeof normalizeProviderUsage> }> {
    const base = normalizeEndpoint(config.endpoint);
    const deployment = config.embeddingDeployment || config.deploymentName;
    const url = `${base}/openai/deployments/${encodeURIComponent(deployment)}/embeddings?api-version=${encodeURIComponent(config.apiVersion || '2024-06-01')}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs || 30000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: buildAuthHeaders(config),
        body: JSON.stringify({ input: texts }),
        signal: controller.signal,
      });

      const textBody = await res.text();
      if (!res.ok) {
        throw new Error(`Azure OpenAI Embeddings HTTP ${res.status}: ${redactSensitiveText(textBody.slice(0, 400))}`);
      }
      const data = JSON.parse(textBody) as {
        data: Array<{ embedding: number[]; index: number }>;
        usage?: { prompt_tokens?: number; total_tokens?: number };
      };
      const sorted = [...data.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
      const tokens = data.usage?.prompt_tokens ?? data.usage?.total_tokens ?? estimateTokensFromText(texts.join(' '));
      return {
        embeddings: sorted,
        usage: normalizeProviderUsage({
          embeddingTokens: tokens,
          modelCalls: 1,
          estimationMethod: data.usage ? 'provider_reported' : 'estimated',
        }),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async callChatCompletionsApi(
    config: ProviderConfigRecord,
    input: ProviderGenerateInput,
    useStream: boolean
  ): Promise<ProviderGenerateResult> {
    const start = Date.now();
    const base = normalizeEndpoint(config.endpoint);
    const deployment = input.deploymentOverride || config.deploymentName;
    const model = input.modelOverride || config.defaultChatModel || deployment;
    const apiVersion = config.apiVersion || '2025-01-01-preview';
    const url = `${base}/openai/deployments/${encodeURIComponent(deployment)}/chat/completions?api-version=${encodeURIComponent(apiVersion)}`;

    const formattedMessages = input.messages.map((m) => {
      if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length > 0) {
        return {
          role: 'assistant',
          content: m.content || null,
          tool_calls: m.tool_calls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
          })),
        };
      }
      if (m.role === 'tool') {
        return {
          role: 'tool',
          tool_call_id: m.tool_call_id,
          content: m.content,
        };
      }
      return { role: m.role, content: m.content };
    });

    const body: Record<string, unknown> = {
      messages: formattedMessages,
      stream: useStream,
    };

    if (useStream) {
      body.stream_options = { include_usage: true };
    }

    const maxTokens = input.maxOutputTokens ?? config.maxOutputTokens;
    const isReasoningModel =
      model.toLowerCase().startsWith('o1') ||
      model.toLowerCase().startsWith('o3') ||
      model.toLowerCase().startsWith('o4') ||
      model.toLowerCase().includes('gpt-5');

    if (isReasoningModel) {
      if (maxTokens) body.max_completion_tokens = maxTokens;
      const effort = input.reasoningEffort || config.reasoningEffort;
      if (effort) body.reasoning_effort = effort;
    } else {
      if (maxTokens) body.max_tokens = maxTokens;
      const temp = input.temperature ?? config.temperature;
      if (temp !== null && temp !== undefined) body.temperature = temp;
    }

    if (input.tools && input.tools.length > 0) {
      body.tools = input.tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      }));
      body.tool_choice = 'auto';
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs || 30000);
    const onAbort = () => controller.abort();
    input.signal?.addEventListener('abort', onAbort);

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: buildAuthHeaders(config),
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Azure OpenAI HTTP ${res.status}: ${redactSensitiveText(errText.slice(0, 500))}`);
      }

      const providerRequestId = res.headers.get('x-request-id') ?? res.headers.get('apim-request-id') ?? undefined;

      if (!useStream) {
        const data = (await res.json()) as {
          choices?: Array<{
            message?: {
              content?: string | null;
              tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>;
            };
          }>;
          usage?: {
            prompt_tokens?: number;
            completion_tokens?: number;
            prompt_tokens_details?: { cached_tokens?: number };
            completion_tokens_details?: { reasoning_tokens?: number };
          };
          model?: string;
        };
        const msg = data.choices?.[0]?.message;
        const content = msg?.content || '';
        const toolCalls: ProviderToolCall[] = (msg?.tool_calls || []).map((tc) => ({
          id: tc.id,
          name: tc.function.name,
          arguments: safeJsonParse(tc.function.arguments),
        }));

        const usage = normalizeProviderUsage({
          inputTokens: data.usage?.prompt_tokens ?? estimateTokensFromText(input.messages.map((m) => m.content).join('\n')),
          outputTokens: data.usage?.completion_tokens ?? estimateTokensFromText(content),
          cachedInputTokens: data.usage?.prompt_tokens_details?.cached_tokens ?? 0,
          reasoningTokens: data.usage?.completion_tokens_details?.reasoning_tokens ?? 0,
          modelCalls: 1,
          toolCalls: toolCalls.length,
          estimationMethod: data.usage ? 'provider_reported' : 'estimated',
        });

        return {
          content,
          toolCalls,
          usage,
          modelUsed: data.model || model,
          deploymentUsed: deployment,
          providerRequestId,
          latencyMs: Date.now() - start,
        };
      }

      // Parse SSE stream
      const reader = res.body?.getReader();
      if (!reader) throw new Error('Readable stream unavailable from Azure OpenAI.');

      const decoder = new TextDecoder();
      let buffer = '';
      let content = '';
      let ttftMs: number | undefined;
      let reportedModel = model;
      type AzureStreamUsage = {
        prompt_tokens?: number;
        completion_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number };
        completion_tokens_details?: { reasoning_tokens?: number };
      };
      let reportedUsage: AzureStreamUsage | null = null;
      const toolAccumulator = new Map<number, { id: string; name: string; argsRaw: string }>();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload) as {
              model?: string;
              choices?: Array<{
                delta?: {
                  content?: string | null;
                  tool_calls?: Array<{
                    index: number;
                    id?: string;
                    function?: { name?: string; arguments?: string };
                  }>;
                };
              }>;
              usage?: AzureStreamUsage;
            };
            if (parsed.model) reportedModel = parsed.model;
            if (parsed.usage) reportedUsage = parsed.usage;
            const delta = parsed.choices?.[0]?.delta;
            if (delta?.content) {
              if (ttftMs === undefined) ttftMs = Date.now() - start;
              content += delta.content;
              input.onDelta?.(delta.content);
            }
            if (delta?.tool_calls) {
              for (const tc of delta.tool_calls) {
                const idx = tc.index ?? 0;
                const existing = toolAccumulator.get(idx) ?? {
                  id: tc.id || `call_${idx}`,
                  name: '',
                  argsRaw: '',
                };
                if (tc.id) existing.id = tc.id;
                if (tc.function?.name) existing.name += tc.function.name;
                if (tc.function?.arguments) existing.argsRaw += tc.function.arguments;
                toolAccumulator.set(idx, existing);
              }
            }
          } catch {
            // ignore partial SSE line
          }
        }
      }

      const toolCalls: ProviderToolCall[] = Array.from(toolAccumulator.values()).map((tc) => ({
        id: tc.id,
        name: tc.name,
        arguments: safeJsonParse(tc.argsRaw || '{}'),
      }));

      const usage = normalizeProviderUsage({
        inputTokens:
          reportedUsage?.prompt_tokens ?? estimateTokensFromText(input.messages.map((m) => m.content).join('\n')),
        outputTokens: reportedUsage?.completion_tokens ?? estimateTokensFromText(content),
        cachedInputTokens: reportedUsage?.prompt_tokens_details?.cached_tokens ?? 0,
        reasoningTokens: reportedUsage?.completion_tokens_details?.reasoning_tokens ?? 0,
        modelCalls: 1,
        toolCalls: toolCalls.length,
        estimationMethod: reportedUsage ? 'provider_reported' : 'estimated',
      });

      return {
        content,
        toolCalls,
        usage,
        modelUsed: reportedModel,
        deploymentUsed: deployment,
        providerRequestId,
        ttftMs,
        latencyMs: Date.now() - start,
      };
    } finally {
      clearTimeout(timer);
      input.signal?.removeEventListener('abort', onAbort);
    }
  }

  private async callResponsesApi(
    config: ProviderConfigRecord,
    input: ProviderGenerateInput,
    useStream: boolean
  ): Promise<ProviderGenerateResult> {
    const start = Date.now();
    const base = normalizeEndpoint(config.endpoint);
    const deployment = input.deploymentOverride || config.deploymentName;
    const apiVersion = config.apiVersion || '2025-03-01-preview';
    const url = `${base}/openai/v1/responses?api-version=${encodeURIComponent(apiVersion)}`;

    const systemMsg = input.messages.find((m) => m.role === 'system')?.content;
    const responseInput = input.messages
      .filter((m) => m.role !== 'system')
      .map((m) => {
        if (m.role === 'tool') {
          return {
            type: 'function_call_output',
            call_id: m.tool_call_id || 'call_0',
            output: m.content,
          };
        }
        return {
          role: m.role,
          content: m.content,
        };
      });

    const body: Record<string, unknown> = {
      model: deployment,
      input: responseInput,
      stream: useStream,
    };
    if (systemMsg) body.instructions = systemMsg;
    if (input.maxOutputTokens ?? config.maxOutputTokens) {
      body.max_output_tokens = input.maxOutputTokens ?? config.maxOutputTokens;
    }
    if (input.tools && input.tools.length > 0) {
      body.tools = input.tools.map((t) => ({
        type: 'function',
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      }));
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs || 30000);
    const onAbort = () => controller.abort();
    input.signal?.addEventListener('abort', onAbort);

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: buildAuthHeaders(config),
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Azure Responses API HTTP ${res.status}: ${redactSensitiveText(errText.slice(0, 500))}`);
      }

      if (!useStream) {
        const data = (await res.json()) as {
          id?: string;
          model?: string;
          output_text?: string;
          output?: Array<{
            type: string;
            call_id?: string;
            name?: string;
            arguments?: string;
            content?: Array<{ type: string; text?: string }>;
          }>;
          usage?: {
            input_tokens?: number;
            output_tokens?: number;
            input_tokens_details?: { cached_tokens?: number };
            output_tokens_details?: { reasoning_tokens?: number };
          };
        };

        let content = data.output_text || '';
        const toolCalls: ProviderToolCall[] = [];
        for (const item of data.output || []) {
          if (item.type === 'message' && !content && item.content) {
            content += item.content.map((c) => c.text || '').join('');
          } else if (item.type === 'function_call' && item.name) {
            toolCalls.push({
              id: item.call_id || `call_${toolCalls.length}`,
              name: item.name,
              arguments: safeJsonParse(item.arguments || '{}'),
            });
          }
        }

        const usage = normalizeProviderUsage({
          inputTokens: data.usage?.input_tokens ?? estimateTokensFromText(input.messages.map((m) => m.content).join('\n')),
          outputTokens: data.usage?.output_tokens ?? estimateTokensFromText(content),
          cachedInputTokens: data.usage?.input_tokens_details?.cached_tokens ?? 0,
          reasoningTokens: data.usage?.output_tokens_details?.reasoning_tokens ?? 0,
          modelCalls: 1,
          toolCalls: toolCalls.length,
          estimationMethod: data.usage ? 'provider_reported' : 'estimated',
        });

        return {
          content,
          toolCalls,
          usage,
          modelUsed: data.model || config.defaultChatModel || deployment,
          deploymentUsed: deployment,
          providerRequestId: data.id,
          latencyMs: Date.now() - start,
        };
      }

      // Responses API SSE parsing
      const reader = res.body?.getReader();
      if (!reader) throw new Error('Readable stream unavailable from Azure Responses API.');
      const decoder = new TextDecoder();
      let buffer = '';
      let content = '';
      let ttftMs: number | undefined;
      const toolCalls: ProviderToolCall[] = [];
      let finalUsage: Record<string, unknown> | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const ev = JSON.parse(payload) as Record<string, unknown>;
            if (ev.type === 'response.output_text.delta' && typeof ev.delta === 'string') {
              if (ttftMs === undefined) ttftMs = Date.now() - start;
              content += ev.delta;
              input.onDelta?.(ev.delta);
            } else if (ev.type === 'response.output_item.done') {
              const item = ev.item as Record<string, unknown> | undefined;
              if (item?.type === 'function_call' && typeof item.name === 'string') {
                toolCalls.push({
                  id: String(item.call_id || `call_${toolCalls.length}`),
                  name: item.name,
                  arguments: safeJsonParse(String(item.arguments || '{}')),
                });
              }
            } else if (ev.type === 'response.completed') {
              const resp = ev.response as Record<string, unknown> | undefined;
              if (resp?.usage) finalUsage = resp.usage as Record<string, unknown>;
            }
          } catch {
            // ignore
          }
        }
      }

      const usage = normalizeProviderUsage({
        inputTokens: Number(finalUsage?.input_tokens ?? estimateTokensFromText(input.messages.map((m) => m.content).join('\n'))),
        outputTokens: Number(finalUsage?.output_tokens ?? estimateTokensFromText(content)),
        cachedInputTokens: Number((finalUsage?.input_tokens_details as Record<string, unknown> | undefined)?.cached_tokens ?? 0),
        reasoningTokens: Number((finalUsage?.output_tokens_details as Record<string, unknown> | undefined)?.reasoning_tokens ?? 0),
        modelCalls: 1,
        toolCalls: toolCalls.length,
        estimationMethod: finalUsage ? 'provider_reported' : 'estimated',
      });

      return {
        content,
        toolCalls,
        usage,
        modelUsed: config.defaultChatModel || deployment,
        deploymentUsed: deployment,
        ttftMs,
        latencyMs: Date.now() - start,
      };
    } finally {
      clearTimeout(timer);
      input.signal?.removeEventListener('abort', onAbort);
    }
  }
}
