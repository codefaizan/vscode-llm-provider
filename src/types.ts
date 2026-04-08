import * as vscode from 'vscode';

/**
 * Model capabilities supported by the provider
 */
export interface ModelCapabilities {
  /** Whether the model supports streaming responses */
  streaming: boolean;
  /** Whether the model supports function/tool calling */
  functionCalling: boolean;
  /** Whether the model supports vision/image input */
  vision: boolean;
}

/**
 * Represents a model available from an LLM provider
 */
export interface LLMProviderModel {
  /** Unique model identifier (e.g., 'gpt-4', 'claude-3-opus') */
  id: string;
  /** Human-readable model name */
  name: string;
  /** Maximum context length in tokens */
  contextLength: number;
  /** Maximum output length in tokens if provided by the model metadata */
  maxOutputLength?: number;
  /** Model capabilities */
  capabilities: ModelCapabilities;
  /** Whether this model was manually entered by the user */
  isManualEntry: boolean;
}

/**
 * Represents a configured LLM provider
 */
export interface LLMProvider {
  /** Unique provider identifier */
  id: string;
  /** Human-readable provider name */
  name: string;
  /** API base URL (e.g., 'https://api.openai.com/v1') */
  baseUrl: string;
  /** Reference to SecretStorage key for API key */
  apiKeySecretKey: string;
  /** Whether the provider is active and available for use */
  isActive: boolean;
  /** Timestamp of provider creation */
  createdAt: number;
}

/**
 * Complete provider configuration including models
 */
export interface ProviderConfig extends LLMProvider {
  /** Models available from this provider */
  models: LLMProviderModel[];
}

/**
 * Provider connection status
 */
export type ProviderStatus = 'connected' | 'error' | 'unconfigured';

/**
 * Provider status with metadata
 */
export interface ProviderStatusInfo {
  providerId: string;
  status: ProviderStatus;
  error?: string;
  lastChecked?: number;
}

/**
 * Message from webview to extension
 */
export type WebviewMessage =
  | { type: 'addProvider'; data: Omit<ProviderConfig, 'id' | 'createdAt' | 'apiKeySecretKey'> & { apiKey: string } }
  | { type: 'updateProvider'; data: { providerId: string; updates: Partial<ProviderConfig> & { apiKey?: string } } }
  | { type: 'deleteProvider'; data: { providerId: string } }
  | { type: 'testConnection'; data: { baseUrl: string; apiKey: string } }
  | { type: 'fetchModels'; data: { baseUrl: string; apiKey: string } }
  | { type: 'refreshProviders' }
  | { type: 'getProviderList' };

/**
 * Message from extension to webview
 */
export type ExtensionMessage =
  | { type: 'providerList'; data: { providers: ProviderConfig[]; statuses: Record<string, ProviderStatusInfo> } }
  | { type: 'modelList'; data: { models: LLMProviderModel[] } }
  | { type: 'connectionTest'; data: { success: boolean; error?: string } }
  | { type: 'error'; data: { message: string } }
  | { type: 'success'; data: { message: string } };

/**
 * Custom model info for LanguageModelChatProvider
 */
export interface CustomModelInfo extends vscode.LanguageModelChatInformation {
  /** Provider ID this model belongs to */
  providerId: string;
  /** Model ID from the provider */
  modelId: string;
  /** Maximum output tokens */
  maxOutputTokens: number;
}

/**
 * OpenAI API model response format
 */
export interface OpenAIModel {
  [key: string]: unknown;
  id: string;
  object: string;
  created?: number;
  owned_by?: string;
  permission?: any[];
  root?: string;
  parent?: string;
}

/**
 * OpenAI API models list response
 */
export interface OpenAIModelsResponse {
  object: string;
  data: OpenAIModel[];
}

/**
 * OpenAI chat completion message
 */
export interface OpenAIChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content?: string;
  name?: string;
  tool_call_id?: string;
  tool_calls?: OpenAIToolCall[];
}

/**
 * OpenAI tool schema sent to chat completions.
 */
export interface OpenAITool {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters?: object;
  };
}

/**
 * OpenAI tool call returned by chat completions.
 */
export interface OpenAIToolCall {
  index: number;
  id?: string;
  type?: 'function';
  function?: {
    name?: string;
    arguments?: string;
  };
}

/**
 * OpenAI chat completion request
 */
export interface OpenAIChatRequest {
  model: string;
  messages: OpenAIChatMessage[];
  temperature?: number;
  max_tokens?: number;
  stream?: boolean;
  tools?: OpenAITool[];
  tool_choice?: 'auto' | 'required';
}

/**
 * OpenAI chat completion response chunk (for streaming)
 */
export interface OpenAIChatStreamChunk {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: {
    index: number;
    delta: {
      role?: string;
      content?: string;
      tool_calls?: OpenAIToolCall[];
    };
    finish_reason: string | null;
  }[];
}
