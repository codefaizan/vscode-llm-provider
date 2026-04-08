import * as vscode from 'vscode';
import { OpenAIClient } from '../api/openaiClient';
import { ConfigManager } from '../storage/configManager';
import { SecretManager } from '../storage/secretManager';
import { LLMProviderModel, ProviderConfig } from '../types';
import { ProviderRegistry } from '../lm/providerRegistry';

export class ProviderWebviewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'codeLLMProvider.providersView';
  private view?: vscode.WebviewView;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly providerRegistry: ProviderRegistry
  ) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void | Thenable<void> {
    this.view = webviewView;
    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.html = this.getHtml(webviewView.webview);

    webviewView.webview.onDidReceiveMessage(async (message) => {
      switch (message.type) {
        case 'ready':
        case 'getProviders': {
          await this.sendProviders();
          break;
        }

        case 'testConnection': {
          const { baseUrl, apiKey, providerId } = message.data as { baseUrl: string; apiKey?: string; providerId?: string };
          const resolvedApiKey = await this.resolveApiKey(apiKey, providerId);
          if (!resolvedApiKey) {
            webviewView.webview.postMessage({
              type: 'connectionTestResult',
              data: { success: false, error: 'API key is required. For existing providers, load the provider first or enter a new key.' }
            });
            break;
          }

          const result = await OpenAIClient.testConnection(baseUrl, resolvedApiKey);
          webviewView.webview.postMessage({ type: 'connectionTestResult', data: result });
          break;
        }

        case 'discoverModels': {
          const { baseUrl, apiKey, providerId } = message.data as { baseUrl: string; apiKey?: string; providerId?: string };
          const resolvedApiKey = await this.resolveApiKey(apiKey, providerId);
          if (!resolvedApiKey) {
            webviewView.webview.postMessage({
              type: 'error',
              data: { message: 'API key is required. For existing providers, load the provider first or enter a new key.' }
            });
            break;
          }

          try {
            const models = await OpenAIClient.fetchModels(baseUrl, resolvedApiKey);
            webviewView.webview.postMessage({ type: 'modelsDiscovered', data: { models } });
          } catch (error) {
            webviewView.webview.postMessage({
              type: 'error',
              data: { message: error instanceof Error ? error.message : 'Failed to discover models' }
            });
          }
          break;
        }

        case 'saveProvider': {
          await this.saveProvider(message.data as {
            providerId?: string;
            name: string;
            baseUrl: string;
            apiKey?: string;
            modelIds: string[];
            discoveredModels: LLMProviderModel[];
            manualModels?: Array<{ id: string; contextLength?: number }>;
          });
          await this.sendProviders();
          webviewView.webview.postMessage({ type: 'success', data: { message: 'Provider saved successfully.' } });
          break;
        }

        case 'deleteProvider': {
          const providerId = String(message.data?.providerId ?? '');
          if (!providerId) {
            return;
          }

          this.providerRegistry.unregisterProvider(providerId);
          await SecretManager.deleteApiKey(this.context.secrets, providerId);
          await ConfigManager.deleteProvider(providerId);
          await this.sendProviders();
          webviewView.webview.postMessage({ type: 'success', data: { message: 'Provider deleted.' } });
          break;
        }

        case 'toggleActive': {
          const providerId = String(message.data?.providerId ?? '');
          const provider = ConfigManager.getProvider(providerId);
          if (!provider) {
            return;
          }

          provider.isActive = !provider.isActive;
          await ConfigManager.saveProvider(provider);

          if (provider.isActive) {
            this.providerRegistry.registerProvider(provider);
          } else {
            this.providerRegistry.unregisterProvider(provider.id);
          }

          await this.sendProviders();
          webviewView.webview.postMessage({
            type: 'success',
            data: { message: `Provider ${provider.isActive ? 'activated' : 'deactivated'}.` }
          });
          break;
        }
      }
    });
  }

  async refresh(): Promise<void> {
    if (!this.view) {
      return;
    }
    await this.sendProviders();
  }

  private async saveProvider(payload: {
    providerId?: string;
    name: string;
    baseUrl: string;
    apiKey?: string;
    modelIds: string[];
    discoveredModels: LLMProviderModel[];
    manualModels?: Array<{ id: string; contextLength?: number }>;
  }): Promise<void> {
    const providerId = payload.providerId || ConfigManager.generateProviderId();
    const existing = payload.providerId ? ConfigManager.getProvider(payload.providerId) : undefined;

    const selectedDiscovered = (payload.discoveredModels || []).filter((m) => payload.modelIds.includes(m.id));
    const manualModels: LLMProviderModel[] = (payload.manualModels || [])
      .filter((m) => m.id && m.id.trim().length > 0)
      .map((m) => ({
        id: m.id.trim(),
        name: m.id.trim(),
        contextLength: Number(m.contextLength) > 0 ? Number(m.contextLength) : 4096,
        capabilities: { streaming: true, functionCalling: true, vision: false },
        isManualEntry: true
      }));

    const models = [...selectedDiscovered, ...manualModels];

    const provider: ProviderConfig = {
      id: providerId,
      name: payload.name.trim(),
      baseUrl: payload.baseUrl.trim(),
      apiKeySecretKey: SecretManager.getSecretKey(providerId),
      isActive: existing?.isActive ?? true,
      createdAt: existing?.createdAt ?? Date.now(),
      models
    };

    if (payload.apiKey && payload.apiKey.trim().length > 0) {
      await SecretManager.storeApiKey(this.context.secrets, providerId, payload.apiKey.trim());
    }

    await ConfigManager.saveProvider(provider);

    if (provider.isActive) {
      this.providerRegistry.registerProvider(provider);
    }
  }

  private async sendProviders(): Promise<void> {
    if (!this.view) {
      return;
    }
    const providers = ConfigManager.getProviders();
    this.view.webview.postMessage({ type: 'providers', data: { providers } });
  }

  private async resolveApiKey(apiKey?: string, providerId?: string): Promise<string | undefined> {
    if (apiKey && apiKey.trim().length > 0) {
      return apiKey.trim();
    }

    if (providerId && providerId.trim().length > 0) {
      return SecretManager.getApiKey(this.context.secrets, providerId.trim());
    }

    return undefined;
  }

  private getHtml(webview: vscode.Webview): string {
    const nonce = String(Date.now());
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>LLM Providers</title>
  <style>
    body { font-family: var(--vscode-font-family); padding: 12px; color: var(--vscode-foreground); }
    h3 { margin: 8px 0; }
    .row { display: flex; gap: 8px; }
    input, button, select { width: 100%; margin: 4px 0; padding: 6px; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border); border-radius: 4px; box-sizing: border-box; }
    input { margin-right: 4px; }
    button { cursor: pointer; background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; }
    button.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
    button:disabled { opacity: 0.6; cursor: not-allowed; }
    .card { border: 1px solid var(--vscode-panel-border); border-radius: 6px; padding: 8px; margin-bottom: 8px; }
    .muted { opacity: .8; font-size: 12px; }
    .models { max-height: 140px; overflow: auto; border: 1px solid var(--vscode-panel-border); padding: 6px; margin-top: 6px; }
    .spacer { height: 10px; }
    .status { font-size: 12px; margin-top: 4px; }
    .error-text { color: var(--vscode-errorForeground); font-size: 12px; min-height: 16px; margin-top: 4px; }
    .ok-text { color: var(--vscode-testing-iconPassed); font-size: 12px; min-height: 16px; margin-top: 4px; }
    .toast-wrap { position: fixed; top: 10px; right: 10px; display: flex; flex-direction: column; gap: 8px; z-index: 1000; }
    .toast { padding: 8px 10px; border-radius: 6px; border: 1px solid var(--vscode-panel-border); background: var(--vscode-editorWidget-background); font-size: 12px; min-width: 220px; }
    .toast.success { border-left: 4px solid var(--vscode-testing-iconPassed); }
    .toast.error { border-left: 4px solid var(--vscode-errorForeground); }
    .section-title { margin: 8px 0 4px; font-weight: 600; }
    .mini-actions { display: flex; gap: 6px; margin-top: 4px; }
    .mini-actions button { width: auto; padding: 2px 8px; margin: 0; font-size: 11px; }
  </style>
</head>
<body>
  <div id="toasts" class="toast-wrap"></div>

  <h3>Providers</h3>
  <div id="providers"></div>

  <div class="spacer"></div>
  <h3>Add / Update Provider</h3>
  <input id="providerId" placeholder="Provider ID (optional for update)" readonly />
  <input id="name" placeholder="Provider name (e.g. Chutes)" />
  <input id="baseUrl" placeholder="Base URL (e.g. https://llm.chutes.ai)" />
  <input id="apiKey" placeholder="API Key (leave blank to keep existing)" type="password" />
  <div id="validation" class="error-text"></div>

  <div class="row">
    <button id="test" class="secondary">Test Connection</button>
    <button id="discover" class="secondary">Discover Models</button>
  </div>
  <div id="status" class="status muted"></div>

  <input id="modelSearch" placeholder="Search discovered models (name or id)" />
  <div class="mini-actions">
    <button id="selectAllModels" class="secondary">Select all</button>
    <button id="clearAllModels" class="secondary">Clear all</button>
  </div>
  <div id="modelSearchInfo" class="muted"></div>
  <div id="models" class="models muted">No models discovered yet.</div>

  <div class="spacer"></div>
  <div class="section-title">Manual models (optional)</div>
  <input id="manualModel" placeholder="Manual model ID (optional, comma-separated)" />
  <input id="manualCtx" placeholder="Manual context length (single value, optional, default 4096)" />
  <div class="row">
    <button id="save">Save Provider</button>
    <button id="clear" class="secondary">Clear Form</button>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    let discoveredModels = [];
    let selectedModelIds = new Set();
    let currentMode = 'create';

    const providersEl = document.getElementById('providers');
    const statusEl = document.getElementById('status');
    const modelsEl = document.getElementById('models');
    const modelSearchInfoEl = document.getElementById('modelSearchInfo');
    const selectAllModelsEl = document.getElementById('selectAllModels');
    const clearAllModelsEl = document.getElementById('clearAllModels');
    const validationEl = document.getElementById('validation');
    const toastsEl = document.getElementById('toasts');

    const val = (id) => document.getElementById(id).value.trim();

    const showToast = (message, type = 'success') => {
      const el = document.createElement('div');
      el.className = 'toast ' + type;
      el.textContent = message;
      toastsEl.appendChild(el);
      setTimeout(() => el.remove(), 2800);
    };

    const validate = () => {
      const name = val('name');
      const baseUrl = val('baseUrl');
      let error = '';

      if (!name) {
        error = 'Provider name is required.';
      } else if (!baseUrl) {
        error = 'Base URL is required.';
      } else {
        try {
          // eslint-disable-next-line no-new
          new URL(baseUrl);
        } catch {
          error = 'Base URL must be a valid URL.';
        }
      }

      validationEl.textContent = error;
      document.getElementById('save').disabled = Boolean(error);
      return !error;
    };

    const getFilteredModels = () => {
      const query = val('modelSearch').toLowerCase();
      return discoveredModels.filter((m) => {
        if (!query) {
          return true;
        }
        return m.name.toLowerCase().includes(query) || m.id.toLowerCase().includes(query);
      });
    };

    const renderModels = () => {
      if (!discoveredModels.length) {
        modelsEl.innerHTML = '<div class="muted">No models discovered yet. You can still add manual model IDs.</div>';
        modelSearchInfoEl.textContent = '';
        selectAllModelsEl.disabled = true;
        clearAllModelsEl.disabled = true;
        return;
      }

      const query = val('modelSearch').toLowerCase();
      const filtered = getFilteredModels();
      selectAllModelsEl.disabled = filtered.length === 0;
      clearAllModelsEl.disabled = filtered.length === 0;

      modelSearchInfoEl.textContent = query
        ? ('Showing ' + filtered.length + ' of ' + discoveredModels.length + ' discovered models')
        : ('Showing all ' + discoveredModels.length + ' discovered models');

      if (!filtered.length) {
        modelsEl.innerHTML = '<div class="muted">No models match your search.</div>';
        return;
      }

      modelsEl.innerHTML = filtered.map((m) => {
        const checked = selectedModelIds.has(m.id) ? 'checked' : '';
        return '<label style="display:block; margin:4px 0;">'
          + '<input type="checkbox" data-model-id="' + m.id + '" ' + checked + ' /> '
          + '<strong>' + m.name + '</strong> '
          + '<span class="muted">(' + m.id + ', ' + m.contextLength + ' ctx)</span>'
          + '</label>';
      }).join('');
    };

    const loadProviderIntoForm = (provider) => {
      currentMode = 'edit';
      document.getElementById('providerId').value = provider.id;
      document.getElementById('name').value = provider.name;
      document.getElementById('baseUrl').value = provider.baseUrl;
      document.getElementById('apiKey').value = '';

      const providerModels = provider.models || [];
      discoveredModels = providerModels.filter((m) => !m.isManualEntry);
      selectedModelIds = new Set(providerModels.map((m) => m.id));

      const manualIds = providerModels.filter((m) => m.isManualEntry).map((m) => m.id);
      document.getElementById('manualModel').value = manualIds.join(', ');
      const firstManual = providerModels.find((m) => m.isManualEntry);
      document.getElementById('manualCtx').value = firstManual ? String(firstManual.contextLength || 4096) : '';

      renderModels();
      statusEl.textContent = 'Edit mode: update fields and click Save Provider.';
      showToast('Loaded provider into form', 'success');
      validate();
    };

    const clearForm = () => {
      currentMode = 'create';
      document.getElementById('providerId').value = '';
      document.getElementById('name').value = '';
      document.getElementById('baseUrl').value = '';
      document.getElementById('apiKey').value = '';
      document.getElementById('manualModel').value = '';
      document.getElementById('manualCtx').value = '';
      document.getElementById('modelSearch').value = '';
      discoveredModels = [];
      selectedModelIds = new Set();
      renderModels();
      statusEl.textContent = 'Create mode: fill details to add a new provider.';
      validate();
    };

    const renderProviders = (providers) => {
      if (!providers.length) {
        providersEl.innerHTML = '<div class="muted">No providers configured.</div>';
        return;
      }
      providersEl.innerHTML = providers.map((p) => {
        const activeLabel = p.isActive ? '✅' : '⏸️';
        const toggleLabel = p.isActive ? 'Deactivate' : 'Activate';
        const modelCount = (p.models && p.models.length) ? p.models.length : 0;
        return '<div class="card">'
          + '<div><strong>' + p.name + '</strong> ' + activeLabel + '</div>'
          + '<div class="muted">' + p.baseUrl + '</div>'
          + '<div class="muted">' + modelCount + ' models</div>'
          + '<div class="row">'
          + '<button class="secondary" data-action="toggle" data-id="' + p.id + '">' + toggleLabel + '</button>'
          + '<button class="secondary" data-action="load" data-id="' + p.id + '">Load into Form</button>'
          + '<button data-action="delete" data-id="' + p.id + '">Delete</button>'
          + '</div>'
          + '</div>';
      }).join('');
    };

    document.addEventListener('click', (e) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      const action = target.dataset.action;
      const id = target.dataset.id;
      if (!action || !id) return;

      if (action === 'toggle') {
        vscode.postMessage({ type: 'toggleActive', data: { providerId: id } });
      }
      if (action === 'delete') {
        vscode.postMessage({ type: 'deleteProvider', data: { providerId: id } });
      }
      if (action === 'load') {
        const provider = window.__providers.find(p => p.id === id);
        if (!provider) return;
        loadProviderIntoForm(provider);
      }
    });

    document.addEventListener('change', (e) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      if (target.matches('input[data-model-id]')) {
        const id = target.getAttribute('data-model-id');
        if (!id) return;
        if (target.checked) {
          selectedModelIds.add(id);
        } else {
          selectedModelIds.delete(id);
        }
      }
    });

    ['name', 'baseUrl'].forEach((id) => {
      document.getElementById(id).addEventListener('input', validate);
    });

    document.getElementById('modelSearch').addEventListener('input', renderModels);

    selectAllModelsEl.addEventListener('click', () => {
      for (const model of getFilteredModels()) {
        selectedModelIds.add(model.id);
      }
      renderModels();
    });

    clearAllModelsEl.addEventListener('click', () => {
      for (const model of getFilteredModels()) {
        selectedModelIds.delete(model.id);
      }
      renderModels();
    });

    document.getElementById('test').addEventListener('click', () => {
      const baseUrl = val('baseUrl');
      const apiKey = val('apiKey');
      const providerId = val('providerId');
      if (!validate()) {
        return;
      }
      if (!baseUrl || (!apiKey && !providerId)) {
        showToast('Base URL and API key are required for new providers. Existing providers can use saved key.', 'error');
        return;
      }
      statusEl.textContent = 'Testing connection...';
      vscode.postMessage({ type: 'testConnection', data: { baseUrl, apiKey, providerId: providerId || undefined } });
    });

    document.getElementById('discover').addEventListener('click', () => {
      const baseUrl = val('baseUrl');
      const apiKey = val('apiKey');
      const providerId = val('providerId');
      if (!validate()) {
        return;
      }
      if (!baseUrl || (!apiKey && !providerId)) {
        showToast('Base URL and API key are required for new providers. Existing providers can use saved key.', 'error');
        return;
      }
      statusEl.textContent = 'Discovering models...';
      vscode.postMessage({ type: 'discoverModels', data: { baseUrl, apiKey, providerId: providerId || undefined } });
    });

    document.getElementById('save').addEventListener('click', () => {
      if (!validate()) {
        showToast('Please fix validation errors before saving.', 'error');
        return;
      }
      const providerId = val('providerId') || undefined;
      const name = val('name');
      const baseUrl = val('baseUrl');
      const apiKey = val('apiKey');

      const selected = Array.from(selectedModelIds);
      const manualModelIds = val('manualModel').split(',').map(s => s.trim()).filter(Boolean);
      const manualCtx = Number(val('manualCtx')) || 4096;
      const manualModels = manualModelIds.map(id => ({ id, contextLength: manualCtx }));

      vscode.postMessage({
        type: 'saveProvider',
        data: {
          providerId,
          name,
          baseUrl,
          apiKey,
          modelIds: selected,
          discoveredModels,
          manualModels
        }
      });
      statusEl.textContent = 'Saving provider...';
    });

    document.getElementById('clear').addEventListener('click', clearForm);

    window.addEventListener('message', (event) => {
      const msg = event.data;

      if (msg.type === 'providers') {
        window.__providers = msg.data.providers || [];
        renderProviders(window.__providers);
        return;
      }

      if (msg.type === 'connectionTestResult') {
        if (msg.data.success) {
          statusEl.textContent = '✅ Connection successful';
          showToast('Connection successful', 'success');
        } else {
          const err = msg.data.error || 'Connection failed';
          statusEl.textContent = '❌ ' + err;
          showToast(err, 'error');
        }
        return;
      }

      if (msg.type === 'modelsDiscovered') {
        discoveredModels = msg.data.models || [];
        if (!discoveredModels.length) {
          modelsEl.innerHTML = '<div class="muted">No models found.</div>';
          showToast('No models found for this provider.', 'error');
          return;
        }

        const discoveredIds = new Set(discoveredModels.map((m) => m.id));
        if (currentMode === 'create') {
          // New provider flow: nothing should be preselected after discovery.
          selectedModelIds = new Set();
        } else {
          // Edit flow: keep only still-valid existing selections.
          selectedModelIds = new Set(Array.from(selectedModelIds).filter((id) => discoveredIds.has(id)));
        }
        renderModels();
        statusEl.textContent = 'Discovered ' + discoveredModels.length + ' models';
        showToast('Discovered ' + discoveredModels.length + ' models', 'success');
        return;
      }

      if (msg.type === 'success') {
        statusEl.textContent = msg.data.message || 'Done';
        showToast(msg.data.message || 'Done', 'success');
        return;
      }

      if (msg.type === 'error') {
        const err = msg.data.message || 'Unexpected error';
        statusEl.textContent = '❌ ' + err;
        showToast(err, 'error');
      }
    });

    clearForm();
    vscode.postMessage({ type: 'ready' });
  </script>
</body>
</html>`;
  }
}
