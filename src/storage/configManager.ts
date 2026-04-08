import * as vscode from 'vscode';
import { ProviderConfig } from '../types';

/**
 * Configuration manager for storing and retrieving provider configurations
 */
export class ConfigManager {
  private static readonly CONFIG_KEY = 'providers';

  /**
   * Get all configured providers
   */
  static getProviders(): ProviderConfig[] {
    const config = vscode.workspace.getConfiguration('codeLLMProvider');
    const providers = config.get<ProviderConfig[]>(this.CONFIG_KEY, []);
    return providers;
  }

  /**
   * Get a specific provider by ID
   */
  static getProvider(providerId: string): ProviderConfig | undefined {
    const providers = this.getProviders();
    return providers.find(p => p.id === providerId);
  }

  /**
   * Save a provider configuration
   */
  static async saveProvider(provider: ProviderConfig): Promise<void> {
    const providers = this.getProviders();
    const existingIndex = providers.findIndex(p => p.id === provider.id);
    
    if (existingIndex >= 0) {
      providers[existingIndex] = provider;
    } else {
      providers.push(provider);
    }

    await this.updateProviders(providers);
  }

  /**
   * Delete a provider configuration
   */
  static async deleteProvider(providerId: string): Promise<void> {
    const providers = this.getProviders();
    const filteredProviders = providers.filter(p => p.id !== providerId);
    await this.updateProviders(filteredProviders);
  }

  /**
   * Update all providers in configuration
   */
  private static async updateProviders(providers: ProviderConfig[]): Promise<void> {
    const config = vscode.workspace.getConfiguration('codeLLMProvider');
    await config.update(
      this.CONFIG_KEY,
      providers,
      vscode.ConfigurationTarget.Global
    );
  }

  /**
   * Check if a provider name already exists
   */
  static providerNameExists(name: string, excludeId?: string): boolean {
    const providers = this.getProviders();
    return providers.some(p => 
      p.name.toLowerCase() === name.toLowerCase() && p.id !== excludeId
    );
  }

  /**
   * Generate a unique provider ID
   */
  static generateProviderId(): string {
    return `provider-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  }
}
