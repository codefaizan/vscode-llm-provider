import * as vscode from 'vscode';
import { ProviderConfig } from '../types';
import { MultiProviderChatProvider } from './multiProviderChatProvider';

/**
 * Provider registry to manage LLM providers registered with VS Code
 */
export class ProviderRegistry {
  private registration?: vscode.Disposable;
  private readonly chatProvider: MultiProviderChatProvider;
  private readonly secrets: vscode.SecretStorage;

  constructor(secrets: vscode.SecretStorage) {
    this.secrets = secrets;
    this.chatProvider = new MultiProviderChatProvider(this.secrets);
    this.ensureRegistered();
  }

  /**
   * Register a provider with VS Code Language Models API
   */
  registerProvider(config: ProviderConfig): void {
    this.ensureRegistered();
    this.chatProvider.fireDidChange();
    console.log(`[ProviderRegistry] Refreshed provider registration for: ${config.name}`);
  }

  /**
   * Unregister a provider from VS Code Language Models API
   */
  unregisterProvider(providerId: string): void {
    this.chatProvider.fireDidChange();
    console.log(`Unregistered provider: ${providerId}`);
  }

  /**
   * Refresh a provider (re-register with new configuration)
   */
  refreshProvider(config: ProviderConfig): void {
    this.ensureRegistered();
    this.chatProvider.fireDidChange();
  }

  /**
   * Get a chat provider by ID
   */
  refreshAll(): void {
    this.ensureRegistered();
    this.chatProvider.fireDidChange();
  }

  /**
   * Dispose all registered providers
   */
  dispose(): void {
    this.registration?.dispose();
    this.registration = undefined;
    this.chatProvider.dispose();

    console.log('All providers unregistered');
  }

  private ensureRegistered(): void {
    if (this.registration) {
      return;
    }

    const vendorId = 'code-llm-provider';
    this.registration = vscode.lm.registerLanguageModelChatProvider(vendorId, this.chatProvider);
    console.log(`[ProviderRegistry] Registered vendor: ${vendorId}`);
  }
}
