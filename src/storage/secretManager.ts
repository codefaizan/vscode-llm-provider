import * as vscode from 'vscode';

/**
 * Secret manager for securely storing API keys
 */
export class SecretManager {
  private static readonly API_KEY_PREFIX = 'apiKey-';

  /**
   * Store an API key for a provider
   */
  static async storeApiKey(
    secrets: vscode.SecretStorage,
    providerId: string,
    apiKey: string
  ): Promise<void> {
    const key = this.getSecretKey(providerId);
    await secrets.store(key, apiKey);
  }

  /**
   * Retrieve an API key for a provider
   */
  static async getApiKey(
    secrets: vscode.SecretStorage,
    providerId: string
  ): Promise<string | undefined> {
    const key = this.getSecretKey(providerId);
    return await secrets.get(key);
  }

  /**
   * Delete an API key for a provider
   */
  static async deleteApiKey(
    secrets: vscode.SecretStorage,
    providerId: string
  ): Promise<void> {
    const key = this.getSecretKey(providerId);
    await secrets.delete(key);
  }

  /**
   * Generate the secret storage key for a provider's API key
   */
  static getSecretKey(providerId: string): string {
    return `${this.API_KEY_PREFIX}${providerId}`;
  }

  /**
   * Migrate API key from old storage location (if needed)
   */
  static async migrateApiKey(
    secrets: vscode.SecretStorage,
    oldKey: string,
    newProviderId: string
  ): Promise<void> {
    const apiKey = await secrets.get(oldKey);
    if (apiKey) {
      await this.storeApiKey(secrets, newProviderId, apiKey);
      await secrets.delete(oldKey);
    }
  }
}
