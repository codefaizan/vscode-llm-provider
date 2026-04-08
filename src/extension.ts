import * as vscode from 'vscode';
import { ConfigManager } from './storage/configManager';
import { SecretManager } from './storage/secretManager';
import { ProviderRegistry } from './lm/providerRegistry';
import { ProviderConfig, ProviderStatusInfo } from './types';
import { OpenAIClient } from './api/openaiClient';
import { ProviderWebviewProvider } from './webview/providerWebview';
import { CacheRegistry } from './cache/metadataCache';

/**
 * Extension activation and main entry point
 */
export async function activate(context: vscode.ExtensionContext): Promise<void> {
  console.log('Code LLM Provider extension is activating...');

  CacheRegistry.initialize(context.workspaceState);

  // Initialize provider registry
  const providerRegistry = new ProviderRegistry(context.secrets);

  // Load and register all saved providers
  await loadProviders(providerRegistry);

  // Register sidebar webview UI
  const webviewProvider = new ProviderWebviewProvider(context, providerRegistry);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(ProviderWebviewProvider.viewType, webviewProvider)
  );

  // Register configuration change listener
  const configChangeListener = vscode.workspace.onDidChangeConfiguration(async (e) => {
    if (e.affectsConfiguration('codeLLMProvider.providers')) {
      console.log('Provider configuration changed, reloading...');
      await loadProviders(providerRegistry);
    }
  });

  // Register commands
  const addProviderCommand = vscode.commands.registerCommand(
    'codeLLMProvider.addProvider',
    async () => {
      await addProvider(context, providerRegistry);
      await webviewProvider.refresh();
    }
  );

  const editProviderCommand = vscode.commands.registerCommand(
    'codeLLMProvider.editProvider',
    async () => {
      await editProvider(context, providerRegistry);
      await webviewProvider.refresh();
    }
  );

  const deleteProviderCommand = vscode.commands.registerCommand(
    'codeLLMProvider.deleteProvider',
    async () => {
      await deleteProvider(context, providerRegistry);
      await webviewProvider.refresh();
    }
  );

  const refreshProvidersCommand = vscode.commands.registerCommand(
    'codeLLMProvider.refreshProviders',
    async () => {
      await loadProviders(providerRegistry);
      await webviewProvider.refresh();
      vscode.window.showInformationMessage('LLM providers refreshed');
    }
  );

  const testProviderCommand = vscode.commands.registerCommand(
    'codeLLMProvider.testProvider',
    async () => {
      await testProvider(context);
      await webviewProvider.refresh();
    }
  );

  // Add to subscriptions
  context.subscriptions.push(
    configChangeListener,
    addProviderCommand,
    editProviderCommand,
    deleteProviderCommand,
    refreshProvidersCommand,
    testProviderCommand,
    providerRegistry
  );

  console.log('Code LLM Provider extension activated successfully');
}

/**
 * Load all saved providers and register them
 */
async function loadProviders(providerRegistry: ProviderRegistry): Promise<void> {
  providerRegistry.refreshAll();
}

/**
 * Add a new provider
 */
async function addProvider(
  context: vscode.ExtensionContext,
  providerRegistry: ProviderRegistry
): Promise<void> {
  // Get provider name
  const name = await vscode.window.showInputBox({
    prompt: 'Enter provider name',
    placeHolder: 'e.g., Chutes, OpenRouter, Local LLM',
    validateInput: (value) => {
      if (!value.trim()) {
        return 'Provider name is required';
      }
      if (ConfigManager.providerNameExists(value)) {
        return 'A provider with this name already exists';
      }
      return null;
    }
  });

  if (!name) return;

  // Get base URL
  const baseUrl = await vscode.window.showInputBox({
    prompt: 'Enter API base URL',
    placeHolder: 'https://api.example.com/v1',
    validateInput: (value) => {
      if (!value.trim()) {
        return 'Base URL is required';
      }
      try {
        new URL(value);
      } catch {
        return 'Invalid URL format';
      }
      return null;
    }
  });

  if (!baseUrl) return;

  // Get API key
  const apiKey = await vscode.window.showInputBox({
    prompt: 'Enter API key',
    password: true,
    validateInput: (value) => {
      if (!value.trim()) {
        return 'API key is required';
      }
      return null;
    }
  });

  if (!apiKey) return;

  // Test connection
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'Testing connection...',
      cancellable: false
    },
    async () => {
      const result = await OpenAIClient.testConnection(baseUrl, apiKey);
      
      if (!result.success) {
        vscode.window.showErrorMessage(`Connection failed: ${result.error}`);
        return;
      }
    }
  );

  // Fetch models
  let models: any[] = [];
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'Fetching available models...',
      cancellable: false
    },
    async () => {
      try {
        models = await OpenAIClient.fetchModels(baseUrl, apiKey);
      } catch (error) {
        vscode.window.showWarningMessage(
          'Failed to fetch models. You can add models manually later.'
        );
      }
    }
  );

  // Let user select models
  const selectedModels = await vscode.window.showQuickPick(
    models.map(m => ({
      label: m.name,
      description: `Context: ${m.contextLength} tokens`,
      detail: `ID: ${m.id}`,
      model: m
    })),
    {
      canPickMany: true,
      placeHolder: 'Select models to enable',
      matchOnDescription: true,
      matchOnDetail: true
    }
  );

  if (!selectedModels || selectedModels.length === 0) {
    vscode.window.showWarningMessage('No models selected. Provider will be created without models.');
  }

  // Create provider configuration
  const providerId = ConfigManager.generateProviderId();
  const providerConfig: ProviderConfig = {
    id: providerId,
    name: name.trim(),
    baseUrl: baseUrl.trim(),
    apiKeySecretKey: SecretManager.getSecretKey(providerId),
    isActive: true,
    createdAt: Date.now(),
    models: selectedModels?.map(item => item.model) || []
  };

  // Save API key
  await SecretManager.storeApiKey(context.secrets, providerId, apiKey);

  // Save provider configuration
  await ConfigManager.saveProvider(providerConfig);

  // Register provider
  providerRegistry.registerProvider(providerConfig);

  vscode.window.showInformationMessage(
    `Successfully added provider "${name}" with ${providerConfig.models.length} models`
  );
}

/**
 * Edit an existing provider
 */
async function editProvider(
  context: vscode.ExtensionContext,
  providerRegistry: ProviderRegistry
): Promise<void> {
  const providers = ConfigManager.getProviders();
  
  if (providers.length === 0) {
    vscode.window.showWarningMessage('No providers configured');
    return;
  }

  // Select provider to edit
  const selected = await vscode.window.showQuickPick(
    providers.map(p => ({
      label: p.name,
      description: p.baseUrl,
      detail: `${p.models.length} models`,
      provider: p
    })),
    { placeHolder: 'Select provider to edit' }
  );

  if (!selected) return;

  const provider = selected.provider;

  // Edit options
  const action = await vscode.window.showQuickPick(
    [
      { label: 'Change API Key', action: 'apiKey' },
      { label: 'Change Base URL', action: 'baseUrl' },
      { label: 'Refresh Models', action: 'models' },
      { label: 'Toggle Active Status', action: 'toggleActive' }
    ],
    { placeHolder: 'What would you like to edit?' }
  );

  if (!action) return;

  switch (action.action) {
    case 'apiKey': {
      const newApiKey = await vscode.window.showInputBox({
        prompt: 'Enter new API key',
        password: true
      });
      
      if (newApiKey) {
        await SecretManager.storeApiKey(context.secrets, provider.id, newApiKey);
        vscode.window.showInformationMessage('API key updated');
      }
      break;
    }

    case 'baseUrl': {
      const newBaseUrl = await vscode.window.showInputBox({
        prompt: 'Enter new base URL',
        value: provider.baseUrl,
        validateInput: (value) => {
          try {
            new URL(value);
            return null;
          } catch {
            return 'Invalid URL format';
          }
        }
      });

      if (newBaseUrl) {
        provider.baseUrl = newBaseUrl.trim();
        await ConfigManager.saveProvider(provider);
        providerRegistry.refreshProvider(provider);
        vscode.window.showInformationMessage('Base URL updated');
      }
      break;
    }

    case 'models': {
      const apiKey = await SecretManager.getApiKey(context.secrets, provider.id);
      
      if (!apiKey) {
        vscode.window.showErrorMessage('API key not found');
        return;
      }

      const models = await OpenAIClient.fetchModels(provider.baseUrl, apiKey);
      
      const selectedModels = await vscode.window.showQuickPick(
        models.map(m => ({
          label: m.name,
          description: `Context: ${m.contextLength} tokens`,
          detail: `ID: ${m.id}`,
          model: m,
          picked: provider.models.some(pm => pm.id === m.id)
        })),
        {
          canPickMany: true,
          placeHolder: 'Select models to enable'
        }
      );

      if (selectedModels) {
        provider.models = selectedModels.map(item => item.model);
        await ConfigManager.saveProvider(provider);
        providerRegistry.refreshProvider(provider);
        vscode.window.showInformationMessage(
          `Updated models: ${provider.models.length} models selected`
        );
      }
      break;
    }

    case 'toggleActive': {
      provider.isActive = !provider.isActive;
      await ConfigManager.saveProvider(provider);
      
      if (provider.isActive) {
        providerRegistry.registerProvider(provider);
      } else {
        providerRegistry.unregisterProvider(provider.id);
      }
      
      vscode.window.showInformationMessage(
        `Provider ${provider.isActive ? 'activated' : 'deactivated'}`
      );
      break;
    }
  }
}

/**
 * Delete a provider
 */
async function deleteProvider(
  context: vscode.ExtensionContext,
  providerRegistry: ProviderRegistry
): Promise<void> {
  const providers = ConfigManager.getProviders();
  
  if (providers.length === 0) {
    vscode.window.showWarningMessage('No providers configured');
    return;
  }

  // Select provider to delete
  const selected = await vscode.window.showQuickPick(
    providers.map(p => ({
      label: p.name,
      description: p.baseUrl,
      provider: p
    })),
    { placeHolder: 'Select provider to delete' }
  );

  if (!selected) return;

  const provider = selected.provider;

  // Confirm deletion
  const confirm = await vscode.window.showWarningMessage(
    `Are you sure you want to delete provider "${provider.name}"?`,
    { modal: true },
    'Delete'
  );

  if (confirm !== 'Delete') return;

  // Unregister provider
  providerRegistry.unregisterProvider(provider.id);

  // Delete API key
  await SecretManager.deleteApiKey(context.secrets, provider.id);

  // Delete provider configuration
  await ConfigManager.deleteProvider(provider.id);

  vscode.window.showInformationMessage(`Provider "${provider.name}" deleted`);
}

/**
 * Test a provider connection
 */
async function testProvider(context: vscode.ExtensionContext): Promise<void> {
  const providers = ConfigManager.getProviders();
  
  if (providers.length === 0) {
    vscode.window.showWarningMessage('No providers configured');
    return;
  }

  // Select provider to test
  const selected = await vscode.window.showQuickPick(
    providers.map(p => ({
      label: p.name,
      description: p.baseUrl,
      provider: p
    })),
    { placeHolder: 'Select provider to test' }
  );

  if (!selected) return;

  const provider = selected.provider;
  const apiKey = await SecretManager.getApiKey(context.secrets, provider.id);

  if (!apiKey) {
    vscode.window.showErrorMessage('API key not found');
    return;
  }

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `Testing connection to ${provider.name}...`,
      cancellable: false
    },
    async () => {
      const result = await OpenAIClient.testConnection(provider.baseUrl, apiKey);
      
      if (result.success) {
        vscode.window.showInformationMessage(
          `✓ Connection successful for ${provider.name}`
        );
      } else {
        vscode.window.showErrorMessage(
          `✗ Connection failed: ${result.error}`
        );
      }
    }
  );
}

/**
 * Extension deactivation
 */
export function deactivate(): void {
  console.log('Code LLM Provider extension deactivated');
  void CacheRegistry.persistAll();
}
