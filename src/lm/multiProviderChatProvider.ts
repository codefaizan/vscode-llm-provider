import * as vscode from 'vscode';
import { OpenAIClient } from '../api/openaiClient';
import { ConfigManager } from '../storage/configManager';
import { SecretManager } from '../storage/secretManager';
import { CustomModelInfo, OpenAIChatMessage, ProviderConfig } from '../types';
import { storeToolCallMetadata } from '../cache/metadataCache';

export class MultiProviderChatProvider implements vscode.LanguageModelChatProvider<CustomModelInfo> {
  private readonly onDidChangeEmitter = new vscode.EventEmitter<void>();
  private readonly modelLookup = new Map<string, { provider: ProviderConfig; model: ProviderConfig['models'][number] }>();
  private readonly output = vscode.window.createOutputChannel('Code LLM Provider');

  constructor(private readonly secrets: vscode.SecretStorage) {}

  readonly onDidChangeLanguageModelChatInformation = this.onDidChangeEmitter.event;

  async provideLanguageModelChatInformation(
    options: vscode.PrepareLanguageModelChatModelOptions,
    token: vscode.CancellationToken
  ): Promise<CustomModelInfo[]> {
    console.log('[MultiProviderChatProvider] provideLanguageModelChatInformation called', {
      silent: (options as { silent?: boolean }).silent
    });
    this.trace('provideLanguageModelChatInformation', {
      silent: (options as { silent?: boolean }).silent
    });
    const providers = ConfigManager.getProviders().filter((p) => p.isActive);
    console.log('[MultiProviderChatProvider] active providers:', providers.map((p) => ({ id: p.id, name: p.name, models: p.models.length })));

    this.modelLookup.clear();

    const models = providers.flatMap((provider) =>
      provider.models.map((model) => {
        const maxOutputTokens = this.calculateMaxOutputTokens(model.contextLength, model.maxOutputLength);
        return {
          id: model.id,
          family: provider.name,
          name: model.name,
          version: '1.0.0',
          maxInputTokens: Math.max(1, model.contextLength - maxOutputTokens),
          maxOutputTokens,
          providerId: provider.id,
          modelId: model.id,
          capabilities: {
            imageInput: model.capabilities.vision,
              toolCalling: model.capabilities.functionCalling
          },
          detail: `${provider.name} • ${model.id}`,
          tooltip: `${provider.name} • ${model.id} • ${model.contextLength} ctx`
        };
      })
    );

    providers.forEach((provider) => {
      provider.models.forEach((model) => {
        this.modelLookup.set(model.id, { provider, model });
      });
    });

    console.log('[MultiProviderChatProvider] returning models:', models.map((m) => ({ id: m.id, name: m.name, family: m.family })));
    this.trace('returning model list', {
      providerCount: providers.length,
      modelCount: models.length
    });
    return models;
  }

  async provideLanguageModelChatResponse(
    model: CustomModelInfo,
    messages: readonly vscode.LanguageModelChatRequestMessage[],
    options: vscode.ProvideLanguageModelChatResponseOptions,
    progress: vscode.Progress<vscode.LanguageModelResponsePart>,
    token: vscode.CancellationToken
  ): Promise<void> {
    const lookup = this.modelLookup.get(model.modelId ?? model.id);
    const provider = lookup?.provider ?? this.getProvider(model.providerId);
    const selectedModel = lookup?.model;
    if (!provider) {
      throw new Error(`Provider not found for model ${model.id}`);
    }

    const apiKey = await SecretManager.getApiKey(this.secrets, provider.id);
    if (!apiKey) {
      throw new Error(`API key not found for provider ${provider.name}`);
    }

    console.log('[MultiProviderChatProvider] provideLanguageModelChatResponse', {
      providerId: provider.id,
      modelId: selectedModel?.id ?? model.modelId ?? model.id,
      messageCount: messages.length,
      toolCount: options.tools?.length ?? 0,
      maxTokens: options.modelOptions?.maxTokens
    });
    this.trace('provideLanguageModelChatResponse', {
      providerId: provider.id,
      modelId: selectedModel?.id ?? model.modelId ?? model.id,
      messageCount: messages.length,
      toolCount: options.tools?.length ?? 0,
      maxTokens: options.modelOptions?.maxTokens,
      toolMode: (options as { toolMode?: unknown }).toolMode
    });

    const openAIMessages: OpenAIChatMessage[] = messages.flatMap((msg) => this.mapRequestMessage(msg));

    const openAITools = options.tools?.map((tool) => ({
      type: 'function' as const,
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema ?? { type: 'object', properties: {} }
      }
    }));
    const toolMode = (options as { toolMode?: number }).toolMode;

    const stream = OpenAIClient.streamChatCompletion(
      provider.baseUrl,
      apiKey,
      {
        model: selectedModel?.id ?? model.modelId ?? model.id,
        messages: openAIMessages,
        temperature: options.modelOptions?.temperature,
        max_tokens: this.resolveMaxTokens(
          options.modelOptions?.maxTokens,
          selectedModel?.maxOutputLength,
          model.maxOutputTokens
        ),
        tools: openAITools,
        tool_choice: openAITools && openAITools.length > 0
          ? (toolMode === 2 ? 'required' : 'auto')
          : undefined
      },
      token
    );

    for await (const chunk of stream) {
      if (token.isCancellationRequested) {
        break;
      }
      if (chunk instanceof vscode.LanguageModelToolCallPart) {
        console.log('[MultiProviderChatProvider] tool call emitted', {
          callId: chunk.callId,
          name: chunk.name
        });
        storeToolCallMetadata(chunk.callId, {
          providerId: provider.id,
          modelId: selectedModel?.id ?? model.modelId ?? model.id,
          toolName: chunk.name,
          input: chunk.input
        });
        this.trace('tool call emitted', {
          callId: chunk.callId,
          name: chunk.name
        });
      }
      progress.report(chunk);
    }
  }

  async provideTokenCount(
    model: CustomModelInfo,
    text: string | vscode.LanguageModelChatRequestMessage,
    token: vscode.CancellationToken
  ): Promise<number> {
    if (typeof text === 'string') {
      return Math.ceil(text.length / 4);
    }

    let total = 0;
    for (const part of text.content) {
      if (part instanceof vscode.LanguageModelTextPart) {
        total += part.value.length;
      } else if (typeof part === 'string') {
        total += part.length;
      }
    }

    return Math.ceil(total / 4);
  }

  fireDidChange(): void {
    this.onDidChangeEmitter.fire();
  }

  dispose(): void {
    this.onDidChangeEmitter.dispose();
    this.output.dispose();
  }

  private getProvider(providerId: string): ProviderConfig | undefined {
    return ConfigManager.getProviders().find((provider) => provider.id === providerId);
  }

  private calculateMaxOutputTokens(contextLength: number, explicitMaxOutputLength?: number): number {
    if (typeof explicitMaxOutputLength === 'number' && Number.isFinite(explicitMaxOutputLength) && explicitMaxOutputLength > 0) {
      const explicit = Math.floor(explicitMaxOutputLength);
      // Some providers expose a default generation length rather than a hard model cap.
      // Avoid extremely tiny values that can truncate normal chat responses.
      if (explicit >= 256) {
        return Math.max(1, Math.min(explicit, contextLength));
      }
    }

    return Math.min(Math.floor(contextLength * 0.25), 4096);
  }

  private resolveMaxTokens(
    requestedMaxTokens: number | undefined,
    modelDeclaredMaxOutput: number | undefined,
    modelInfoMaxOutput: number
  ): number | undefined {
    const declared =
      typeof modelDeclaredMaxOutput === 'number' && Number.isFinite(modelDeclaredMaxOutput) && modelDeclaredMaxOutput > 0
        ? Math.floor(modelDeclaredMaxOutput)
        : undefined;

    const effectiveModelMax = declared ?? Math.max(1, Math.floor(modelInfoMaxOutput));

    if (typeof requestedMaxTokens !== 'number' || !Number.isFinite(requestedMaxTokens) || requestedMaxTokens <= 0) {
      return effectiveModelMax;
    }

    const requested = Math.floor(requestedMaxTokens);

    // Guard against tiny host-requested budgets that can clip responses to a few words.
    if (requested < 256 && effectiveModelMax >= 512) {
      return Math.min(effectiveModelMax, 1024);
    }

    return Math.min(requested, effectiveModelMax);
  }

  private trace(label: string, data?: Record<string, unknown>): void {
    const line = data ? `[${label}] ${JSON.stringify(data)}` : `[${label}]`;
    this.output.appendLine(line);
  }

  private mapRequestMessage(message: vscode.LanguageModelChatRequestMessage): OpenAIChatMessage[] {
    let role: 'system' | 'user' | 'assistant' = 'user';
    const roleText = String((message as { role: unknown }).role).toLowerCase();
    if (roleText === 'assistant') {
      role = 'assistant';
    } else if (roleText === 'system') {
      role = 'system';
    }

    const parts = message.content as readonly unknown[];
    const textContent: string[] = [];
    const toolCalls: Array<{ callId: string; name: string; input: object }> = [];
    const toolResults: Array<{ callId: string; content: string }> = [];

    for (const part of parts) {
      if (part instanceof vscode.LanguageModelTextPart) {
        textContent.push(part.value);
        continue;
      }

      if (part instanceof vscode.LanguageModelToolCallPart) {
        toolCalls.push({ callId: part.callId, name: part.name, input: part.input });
        continue;
      }

      if (part instanceof vscode.LanguageModelToolResultPart) {
        const content = part.content
          .map((item: unknown) => {
            if (item instanceof vscode.LanguageModelTextPart) {
              return item.value;
            }
            if (typeof item === 'string') {
              return item;
            }
            if (typeof item === 'object' && item !== null && 'value' in item) {
              return String((item as { value: unknown }).value ?? '');
            }
            return String(item ?? '');
          })
          .join('');
        toolResults.push({ callId: part.callId, content });
        continue;
      }

      if (typeof part === 'string') {
        textContent.push(part);
        continue;
      }

      if (typeof part === 'object' && part !== null && 'value' in part) {
        textContent.push(String((part as { value: unknown }).value ?? ''));
      }
    }

    if (role === 'assistant' && toolCalls.length > 0) {
      return [
        {
          role,
          content: textContent.join('') || undefined,
          tool_calls: toolCalls.map((toolCall, index) => ({
            index,
            id: toolCall.callId,
            type: 'function' as const,
            function: {
              name: toolCall.name,
              arguments: JSON.stringify(toolCall.input ?? {})
            }
          }))
        }
      ];
    }

    if (role === 'user' && toolResults.length > 0) {
      const resultMessages = toolResults.map((toolResult) => ({
        role: 'tool' as const,
        tool_call_id: toolResult.callId,
        content: toolResult.content
      }));

      const userText = textContent.join('');
      if (userText.trim().length > 0) {
        return [{ role: 'user' as const, content: userText }, ...resultMessages];
      }

      return resultMessages;
    }

    return [{ role, content: textContent.join('') }];
  }
}
