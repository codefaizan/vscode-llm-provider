import * as vscode from 'vscode';
import { 
  OpenAIModelsResponse, 
  OpenAIChatRequest, 
  OpenAIChatStreamChunk,
  LLMProviderModel,
  ModelCapabilities,
  OpenAITool
} from '../types';
import { storeOpenAIResponseId } from '../cache/metadataCache';

/**
 * Error class for API-related errors
 */
export class APIError extends Error {
  constructor(
    message: string,
    public statusCode?: number,
    public details?: string
  ) {
    super(message);
    this.name = 'APIError';
  }
}

/**
 * OpenAI-compatible API client
 */
export class OpenAIClient {
  /**
   * Fetch available models from the provider
   */
  static async fetchModels(baseUrl: string, apiKey: string): Promise<LLMProviderModel[]> {
    const url = this.normalizeUrl(baseUrl, '/models');
    
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        }
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new APIError(
          `Failed to fetch models: ${response.statusText}`,
          response.status,
          errorText
        );
      }

      const data = await response.json() as OpenAIModelsResponse;
      
      return data.data.map(model => this.parseModelMetadata(model));
    } catch (error) {
      if (error instanceof APIError) {
        throw error;
      }
      throw new APIError(
        `Network error while fetching models: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  /**
   * Test connection to the provider
   */
  static async testConnection(baseUrl: string, apiKey: string): Promise<{ success: boolean; error?: string }> {
    try {
      const url = this.normalizeUrl(baseUrl, '/models');
      
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        }
      });

      if (!response.ok) {
        const errorText = await response.text();
        return {
          success: false,
          error: `Connection failed: ${response.status} ${response.statusText}. ${errorText}`
        };
      }

      // Verify response is valid JSON and has expected structure
      const data = await response.json() as OpenAIModelsResponse;
      if (!data.data || !Array.isArray(data.data)) {
        return {
          success: false,
          error: 'Invalid API response format'
        };
      }

      return { success: true };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error occurred'
      };
    }
  }

  /**
   * Stream chat completion response
   */
  static async *streamChatCompletion(
    baseUrl: string,
    apiKey: string,
    request: OpenAIChatRequest,
    token?: vscode.CancellationToken
  ): AsyncGenerator<vscode.LanguageModelResponsePart, void, unknown> {
    const url = this.normalizeUrl(baseUrl, '/chat/completions');
    
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ ...request, stream: true })
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new APIError(
        `Chat completion failed: ${response.statusText}`,
        response.status,
        errorText
      );
    }

    if (!response.body) {
      throw new APIError('No response body received');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const nativeToolCallBuffers = new Map<number, { id?: string; name?: string; arguments: string }>();
    let legacyTextBuffer = '';
    let legacyCallCounter = 0;

    const emitLegacyFromBuffer = function* (final: boolean): Generator<vscode.LanguageModelResponsePart, void, unknown> {
      const marker = '<tool_call>';
      const markerHeadroom = marker.length - 1;

      while (legacyTextBuffer.length > 0) {
        const markerIndex = legacyTextBuffer.indexOf(marker);

        if (markerIndex < 0) {
          if (final) {
            yield new vscode.LanguageModelTextPart(legacyTextBuffer);
            legacyTextBuffer = '';
          } else if (legacyTextBuffer.length > markerHeadroom) {
            const safeText = legacyTextBuffer.slice(0, legacyTextBuffer.length - markerHeadroom);
            legacyTextBuffer = legacyTextBuffer.slice(legacyTextBuffer.length - markerHeadroom);
            if (safeText) {
              yield new vscode.LanguageModelTextPart(safeText);
            }
          }
          break;
        }

        if (markerIndex > 0) {
          const textBefore = legacyTextBuffer.slice(0, markerIndex);
          legacyTextBuffer = legacyTextBuffer.slice(markerIndex);
          if (textBefore) {
            yield new vscode.LanguageModelTextPart(textBefore);
          }
          continue;
        }

        const match = legacyTextBuffer.match(/^<tool_call>\s*([A-Za-z0-9_.:-]+)\(([^)]*)\)/);
        if (!match) {
          if (final) {
            yield new vscode.LanguageModelTextPart(legacyTextBuffer);
            legacyTextBuffer = '';
          }
          break;
        }

        const [fullMatch, toolName, rawArgs] = match;
        const input = this.parseLegacyToolInput(rawArgs);
        const callId = `legacy-${++legacyCallCounter}-${toolName}`;
        yield new vscode.LanguageModelToolCallPart(callId, toolName, input);
        legacyTextBuffer = legacyTextBuffer.slice(fullMatch.length);
      }
    }.bind(this);

    const flushNativeToolCalls = function* (): Generator<vscode.LanguageModelResponsePart, void, unknown> {
      for (const [index, call] of nativeToolCallBuffers.entries()) {
        const name = call.name?.trim();
        if (!name) {
          continue;
        }

        let input: object = {};
        if (call.arguments.trim()) {
          try {
            input = JSON.parse(call.arguments);
          } catch {
            input = { arguments: call.arguments };
          }
        }

        yield new vscode.LanguageModelToolCallPart(call.id ?? `tool-${index}`, name, input);
      }
      nativeToolCallBuffers.clear();
    };

    try {
      while (true) {
        if (token?.isCancellationRequested) {
          reader.cancel();
          break;
        }

        const { done, value } = await reader.read();
        
        if (done) {
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmedLine = line.trim();
          
          if (!trimmedLine || trimmedLine === 'data: [DONE]') {
            continue;
          }

          if (trimmedLine.startsWith('data: ')) {
            try {
              const jsonStr = trimmedLine.slice(6);
              const chunk: OpenAIChatStreamChunk = JSON.parse(jsonStr);
              if (chunk.id) {
                storeOpenAIResponseId(chunk.id);
              }
              
              const content = chunk.choices[0]?.delta?.content;
              if (content) {
                legacyTextBuffer += content;
                yield* emitLegacyFromBuffer(false);
              }

              const toolCalls = chunk.choices[0]?.delta?.tool_calls;
              if (Array.isArray(toolCalls)) {
                for (const toolCall of toolCalls) {
                  const existing = nativeToolCallBuffers.get(toolCall.index) ?? { arguments: '' };
                  if (toolCall.id) {
                    existing.id = toolCall.id;
                  }
                  const functionName = toolCall.function?.name;
                  if (functionName) {
                    existing.name = functionName;
                  }
                  const args = toolCall.function?.arguments;
                  if (args) {
                    existing.arguments += args;
                  }
                  nativeToolCallBuffers.set(toolCall.index, existing);
                }
              }

              if (chunk.choices[0]?.finish_reason === 'tool_calls') {
                yield* emitLegacyFromBuffer(true);
                yield* flushNativeToolCalls();
              }
            } catch (parseError) {
              // Skip malformed chunks
              console.error('Failed to parse streaming chunk:', parseError);
            }
          }
        }
      }
    } finally {
      yield* emitLegacyFromBuffer(true);
      if (nativeToolCallBuffers.size > 0) {
        yield* flushNativeToolCalls();
      }
      reader.releaseLock();
    }
  }

  /**
   * Parse model metadata from OpenAI API response
   */
  private static parseModelMetadata(model: { id: string; [key: string]: unknown }): LLMProviderModel {
    const modelId = model.id.toLowerCase();
    const supportedFeatures = this.extractSupportedFeatures(model);
    
    // Prefer provider metadata, fallback to model-ID heuristics
    const capabilities: ModelCapabilities = {
      streaming: true, // Assume all OpenAI-compatible models support streaming
      functionCalling: this.detectFunctionCalling(modelId, supportedFeatures),
      vision: this.detectVision(modelId, supportedFeatures)
    };

    // Prefer provider-supplied context length metadata, then fallback to heuristics
    const contextLength = this.extractContextLength(model) ?? this.estimateContextLength(modelId);
    const maxOutputLength = this.extractMaxOutputLength(model);

    return {
      id: model.id,
      name: this.formatModelName(model.id),
      contextLength,
      maxOutputLength,
      capabilities,
      isManualEntry: false
    };
  }

  /**
   * Extract context length from OpenAI-compatible model metadata when available.
   * Different providers expose this under different field names.
   */
  private static extractContextLength(model: { id: string; [key: string]: unknown }): number | undefined {
    const directNumericFields = [
      'max_model_len',
      'context_length',
      'max_context_length',
      'max_input_tokens',
      'max_tokens',
      'input_token_limit',
      'token_limit'
    ];

    for (const field of directNumericFields) {
      const value = model[field];
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        return value;
      }
    }

    // Some providers put limits under nested objects like `architecture` or `capabilities`
    const nestedCandidates = [model['architecture'], model['capabilities'], model['limits']];
    for (const candidate of nestedCandidates) {
      if (!candidate || typeof candidate !== 'object') {
        continue;
      }

      const obj = candidate as Record<string, unknown>;
      for (const field of directNumericFields) {
        const value = obj[field];
        if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
          return value;
        }
      }
    }

    return undefined;
  }

  /**
   * Extract model max output length from OpenAI-compatible model metadata when available.
   */
  private static extractMaxOutputLength(model: { id: string; [key: string]: unknown }): number | undefined {
    const outputFields = [
      'max_output_length',
      'max_output_tokens',
      'output_token_limit'
    ];

    for (const field of outputFields) {
      const value = model[field];
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        return value;
      }
    }

    const nestedCandidates = [model['architecture'], model['capabilities'], model['limits']];
    for (const candidate of nestedCandidates) {
      if (!candidate || typeof candidate !== 'object') {
        continue;
      }

      const obj = candidate as Record<string, unknown>;
      for (const field of outputFields) {
        const value = obj[field];
        if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
          return value;
        }
      }
    }

    return undefined;
  }

  /**
   * Extract supported features list from metadata when provided by the API.
   */
  private static extractSupportedFeatures(model: { id: string; [key: string]: unknown }): Set<string> {
    const featureFields = ['supported_features', 'features'];
    const normalized = (value: string) => value.trim().toLowerCase();

    for (const field of featureFields) {
      const raw = model[field];
      if (Array.isArray(raw)) {
        return new Set(raw.filter((v): v is string => typeof v === 'string').map(normalized));
      }
    }

    const nestedCandidates = [model['capabilities'], model['limits'], model['architecture']];
    for (const candidate of nestedCandidates) {
      if (!candidate || typeof candidate !== 'object') {
        continue;
      }

      const obj = candidate as Record<string, unknown>;
      for (const field of featureFields) {
        const raw = obj[field];
        if (Array.isArray(raw)) {
          return new Set(raw.filter((v): v is string => typeof v === 'string').map(normalized));
        }
      }
    }

    return new Set<string>();
  }

  /**
   * Detect if model supports function calling
   */
  private static detectFunctionCalling(modelId: string, supportedFeatures: Set<string>): boolean {
    if (supportedFeatures.size > 0) {
      return supportedFeatures.has('tools') || supportedFeatures.has('tool_calling') || supportedFeatures.has('function_calling');
    }

    // Conservative fallback when metadata is absent.
    return !/embedding|rerank|moderation|whisper|tts|transcription/.test(modelId);
  }

  /**
   * Detect if model supports vision/image input
   */
  private static detectVision(modelId: string, supportedFeatures: Set<string>): boolean {
    if (supportedFeatures.size > 0) {
      return supportedFeatures.has('vision') || supportedFeatures.has('image_input') || supportedFeatures.has('multimodal');
    }

    // Common patterns for vision models
    const visionPatterns = [
      /vision/,
      /gpt-4.*vision/,
      /gpt-4-turbo/,
      /claude-3/
    ];
    
    return visionPatterns.some(pattern => pattern.test(modelId));
  }

  /**
   * Estimate context length based on model ID
   */
  private static estimateContextLength(modelId: string): number {
    // Context length patterns
    if (modelId.includes('128k')) return 128000;
    if (modelId.includes('32k')) return 32768;
    if (modelId.includes('16k')) return 16384;
    
    // Model-specific defaults
    if (modelId.includes('gpt-4-turbo') || modelId.includes('gpt-4-1106')) return 128000;
    if (modelId.includes('gpt-4-32k')) return 32768;
    if (modelId.includes('gpt-4')) return 8192;
    if (modelId.includes('gpt-3.5-turbo-16k')) return 16384;
    if (modelId.includes('gpt-3.5')) return 4096;
    if (modelId.includes('claude-3-opus') || modelId.includes('claude-3-sonnet')) return 200000;
    if (modelId.includes('claude-2')) return 100000;
    if (modelId.includes('claude')) return 100000;
    if (modelId.includes('mistral') || modelId.includes('mixtral')) return 32768;
    
    // Default for unknown models
    return 4096;
  }

  /**
   * Format model name for display
   */
  private static formatModelName(modelId: string): string {
    // Replace hyphens and underscores with spaces, capitalize words
    return modelId
      .split(/[-_]/)
      .map(word => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  }

  /**
   * Normalize URL to ensure proper format
   */
  private static normalizeUrl(baseUrl: string, endpoint: string): string {
    let normalizedBase = baseUrl.replace(/\/+$/, ''); // Remove trailing slashes
    if (!normalizedBase.endsWith('/v1')) {
      normalizedBase += '/v1';
    }
    return `${normalizedBase}${endpoint}`;
  }

  private static parseLegacyToolInput(rawArgs: string): object {
    const trimmed = rawArgs.trim();
    if (!trimmed) {
      return {};
    }

    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        return JSON.parse(trimmed);
      } catch {
        // fall through to key/value parsing
      }
    }

    const result: Record<string, unknown> = {};
    const pairs = trimmed.split(/\s*,\s*/);
    for (const pair of pairs) {
      const match = pair.match(/^([A-Za-z0-9_.:-]+)\s*=\s*(.*)$/);
      if (!match) {
        continue;
      }

      const [, key, valueRaw] = match;
      const value = valueRaw.trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        result[key] = value.slice(1, -1);
      } else if (/^(true|false)$/i.test(value)) {
        result[key] = value.toLowerCase() === 'true';
      } else if (/^-?\d+(?:\.\d+)?$/.test(value)) {
        result[key] = Number(value);
      } else {
        result[key] = value;
      }
    }

    return Object.keys(result).length ? result : { arguments: trimmed };
  }
}
