import { GoogleGenAI, Type, type FunctionDeclaration } from '@google/genai';
import type {
  AIProviderAdapter,
  ProviderConfigRecord,
  ProviderGenerateInput,
  ProviderGenerateResult,
  ProviderTestResult,
  ProviderToolCall,
} from './types';
import { estimateTokensFromText, normalizeProviderUsage } from '../finops/costCalculator';

function mapJsonSchemaToGenAi(schema: Record<string, unknown>): Record<string, unknown> {
  const typeVal = String(schema.type || 'object').toUpperCase();
  const mapped: Record<string, unknown> = {
    type:
      typeVal === 'STRING'
        ? Type.STRING
        : typeVal === 'NUMBER'
        ? Type.NUMBER
        : typeVal === 'INTEGER'
        ? Type.INTEGER
        : typeVal === 'BOOLEAN'
        ? Type.BOOLEAN
        : typeVal === 'ARRAY'
        ? Type.ARRAY
        : Type.OBJECT,
  };
  if (schema.description) mapped.description = String(schema.description);
  if (Array.isArray(schema.enum)) mapped.enum = schema.enum;
  if (schema.properties && typeof schema.properties === 'object') {
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(schema.properties as Record<string, unknown>)) {
      props[k] = mapJsonSchemaToGenAi((v || {}) as Record<string, unknown>);
    }
    mapped.properties = props;
  }
  if (Array.isArray(schema.required)) {
    mapped.required = schema.required;
  }
  if (schema.items && typeof schema.items === 'object') {
    mapped.items = mapJsonSchemaToGenAi(schema.items as Record<string, unknown>);
  }
  return mapped;
}

export class GeminiAdapter implements AIProviderAdapter {
  getCapabilities(config: ProviderConfigRecord): Record<string, boolean> {
    return {
      chat: true,
      streaming: config.streamingEnabled,
      toolCalling: true,
      embeddings: false,
      vision: true,
    };
  }

  private getClient(config: ProviderConfigRecord): GoogleGenAI {
    const apiKey = config.apiKey || process.env.GEMINI_API_KEY || '';
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      throw new Error('Gemini API key is not configured.');
    }
    return new GoogleGenAI({ apiKey });
  }

  async testConnection(
    config: ProviderConfigRecord,
    testType: ProviderTestResult['testType']
  ): Promise<ProviderTestResult> {
    const start = Date.now();
    try {
      const res = await this.generate(config, {
        messages: [{ role: 'user', content: 'Respond with READY' }],
        maxOutputTokens: 16,
      });
      return {
        success: true,
        testType,
        latencyMs: Date.now() - start,
        httpStatus: 200,
        model: res.modelUsed,
        deployment: res.deploymentUsed,
        detail: `Connected to Gemini (${res.modelUsed}). Response: "${res.content.slice(0, 40)}"`,
        capabilities: this.getCapabilities(config),
      };
    } catch (err) {
      return {
        success: false,
        testType,
        latencyMs: Date.now() - start,
        detail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async generate(
    config: ProviderConfigRecord,
    input: ProviderGenerateInput
  ): Promise<ProviderGenerateResult> {
    return this.runGenAi(config, input, false);
  }

  async stream(
    config: ProviderConfigRecord,
    input: ProviderGenerateInput
  ): Promise<ProviderGenerateResult> {
    return this.runGenAi(config, input, config.streamingEnabled);
  }

  async embed(): Promise<never> {
    throw new Error('Embeddings are handled by Azure OpenAI or local lexical hybrid index.');
  }

  private async runGenAi(
    config: ProviderConfigRecord,
    input: ProviderGenerateInput,
    useStream: boolean
  ): Promise<ProviderGenerateResult> {
    const start = Date.now();
    const ai = this.getClient(config);
    const model = input.modelOverride || config.defaultChatModel || 'gemini-2.5-flash';

    const systemInstruction = input.messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n');

    const contents = input.messages
      .filter((m) => m.role !== 'system')
      .map((m) => {
        if (m.role === 'tool') {
          return {
            role: 'user',
            parts: [{ text: `[TOOL_OUTPUT ${m.name || ''}]: ${m.content}` }],
          };
        }
        return {
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        };
      });

    const functionDeclarations: FunctionDeclaration[] = (input.tools || []).map((t) => ({
      name: t.name,
      description: t.description,
      parameters: mapJsonSchemaToGenAi(t.parameters) as unknown as FunctionDeclaration['parameters'],
    }));

    const genConfig: Record<string, unknown> = {};
    if (systemInstruction) genConfig.systemInstruction = systemInstruction;
    if (input.temperature ?? config.temperature) genConfig.temperature = input.temperature ?? config.temperature;
    if (input.maxOutputTokens ?? config.maxOutputTokens) {
      genConfig.maxOutputTokens = input.maxOutputTokens ?? config.maxOutputTokens;
    }
    if (functionDeclarations.length > 0) {
      genConfig.tools = [{ functionDeclarations }];
    }

    if (!useStream) {
      const response = await ai.models.generateContent({
        model,
        contents,
        config: genConfig,
      });
      const content = response.text || '';
      const toolCalls: ProviderToolCall[] = (response.functionCalls || []).map((fc, idx) => ({
        id: `gemini_call_${Date.now()}_${idx}`,
        name: fc.name || 'unknown',
        arguments: (fc.args || {}) as Record<string, unknown>,
      }));

      const usage = normalizeProviderUsage({
        inputTokens: response.usageMetadata?.promptTokenCount ?? estimateTokensFromText(input.messages.map((m) => m.content).join('\n')),
        outputTokens: response.usageMetadata?.candidatesTokenCount ?? estimateTokensFromText(content),
        cachedInputTokens: response.usageMetadata?.cachedContentTokenCount ?? 0,
        modelCalls: 1,
        toolCalls: toolCalls.length,
        estimationMethod: response.usageMetadata ? 'provider_reported' : 'estimated',
      });

      return {
        content,
        toolCalls,
        usage,
        modelUsed: model,
        deploymentUsed: model,
        latencyMs: Date.now() - start,
      };
    }

    const streamResp = await ai.models.generateContentStream({
      model,
      contents,
      config: genConfig,
    });

    let content = '';
    let ttftMs: number | undefined;
    const toolCalls: ProviderToolCall[] = [];
    let promptTokens = 0;
    let outputTokens = 0;

    for await (const chunk of streamResp) {
      if (input.signal?.aborted) break;
      const chunkText = chunk.text || '';
      if (chunkText) {
        if (ttftMs === undefined) ttftMs = Date.now() - start;
        content += chunkText;
        input.onDelta?.(chunkText);
      }
      if (chunk.functionCalls && chunk.functionCalls.length > 0) {
        chunk.functionCalls.forEach((fc, idx) => {
          toolCalls.push({
            id: `gemini_call_${Date.now()}_${idx}`,
            name: fc.name || 'unknown',
            arguments: (fc.args || {}) as Record<string, unknown>,
          });
        });
      }
      if (chunk.usageMetadata) {
        promptTokens = chunk.usageMetadata.promptTokenCount ?? promptTokens;
        outputTokens = chunk.usageMetadata.candidatesTokenCount ?? outputTokens;
      }
    }

    const usage = normalizeProviderUsage({
      inputTokens: promptTokens || estimateTokensFromText(input.messages.map((m) => m.content).join('\n')),
      outputTokens: outputTokens || estimateTokensFromText(content),
      modelCalls: 1,
      toolCalls: toolCalls.length,
      estimationMethod: promptTokens > 0 ? 'provider_reported' : 'estimated',
    });

    return {
      content,
      toolCalls,
      usage,
      modelUsed: model,
      deploymentUsed: model,
      ttftMs,
      latencyMs: Date.now() - start,
    };
  }
}
