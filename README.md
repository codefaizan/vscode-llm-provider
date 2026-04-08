# Code LLM Provider

A VS Code extension that allows you to add OpenAI-compatible LLM providers to VS Code's Language Models API. Configure custom providers with their base URLs and API keys, and they become available system-wide in VS Code's model picker.

## Features

- **Multiple Providers**: Configure multiple LLM providers simultaneously
- **Auto-Discovery**: Automatically fetch available models from provider's `/v1/models` endpoint
- **Secure Storage**: API keys are securely stored using VS Code's SecretStorage API
- **Connection Testing**: Validate provider credentials before saving
- **Model Metadata Detection**: Automatically detect context length and capabilities
- **Manual Model Entry**: Add custom models manually if auto-discovery fails

## Installation

### From VS Code Marketplace
*Coming soon*

### From Source
1. Clone the repository
2. Run `npm install`
3. Run `npm run compile`
4. Press `F5` to launch Extension Development Host

## Usage

### Adding a Provider

1. Open Command Palette (`Cmd+Shift+P` / `Ctrl+Shift+P`)
2. Run **"Code LLM Provider: Add LLM Provider"**
3. Enter provider details:
   - **Name**: Display name (e.g., "Chutes", "OpenRouter")
   - **Base URL**: API endpoint (e.g., `https://llm.chutes.ai/v1`)
   - **API Key**: Your authentication key
4. Select models from the discovered list
5. Provider is now available in VS Code's model picker!

### Example Provider Configurations

#### Chutes
```
Name: Chutes
Base URL: https://llm.chutes.ai/v1
API Key: [Your Chutes API key]
```

#### OpenAI
```
Name: OpenAI
Base URL: https://api.openai.com/v1
API Key: [Your OpenAI API key]
```

#### OpenRouter
```
Name: OpenRouter
Base URL: https://openrouter.ai/api/v1
API Key: [Your OpenRouter API key]
```

#### Local LLM (Ollama)
```
Name: Ollama Local
Base URL: http://localhost:11434/v1
API Key: ollama (or any placeholder)
```

### Managing Providers

- **Edit Provider**: Modify API key, base URL, or refresh models
- **Delete Provider**: Remove provider and associated API key
- **Test Connection**: Validate provider credentials
- **Refresh Providers**: Reload all providers from configuration

### Using Providers in Chat

Once configured, providers appear in VS Code's model picker:

1. Open Chat view (`Cmd+Shift+I` / `Ctrl+Shift+I`)
2. Click model dropdown
3. Select your custom provider's model
4. Start chatting!

## Supported API Formats

The extension supports any OpenAI-compatible API with these endpoints:

- `GET /v1/models` - List available models
- `POST /v1/chat/completions` - Chat completions (streaming supported)
- `GET /v1/models/{model}` - Get model details (optional)

### Response Format

Models endpoint should return:
```json
{
  "object": "list",
  "data": [
    {
      "id": "model-id",
      "object": "model",
      "created": 1234567890,
      "owned_by": "organization"
    }
  ]
}
```

## Configuration

Provider configurations are stored in VS Code settings:

```json
{
  "codeLLMProvider.providers": [
    {
      "id": "provider-123",
      "name": "Chutes",
      "baseUrl": "https://llm.chutes.ai/v1",
      "isActive": true,
      "createdAt": 1234567890,
      "models": [...]
    }
  ]
}
```

**Note**: API keys are stored securely in VS Code's SecretStorage and are never exposed in settings.

## Commands

| Command | Description |
|---------|-------------|
| `codeLLMProvider.addProvider` | Add a new LLM provider |
| `codeLLMProvider.editProvider` | Edit an existing provider |
| `codeLLMProvider.deleteProvider` | Delete a provider |
| `codeLLMProvider.refreshProviders` | Refresh all providers |
| `codeLLMProvider.testProvider` | Test provider connection |

## Security

- API keys are stored using VS Code's SecretStorage API
- Keys are encrypted and never exposed in settings or logs
- Keys are scoped to the extension and not accessible to other extensions

## Troubleshooting

### Connection Failed
- Verify base URL is correct (should end with `/v1`)
- Check API key is valid
- Ensure network connectivity
- Check provider's API status

### Models Not Detected
- Verify `/v1/models` endpoint is accessible
- Check API key has necessary permissions
- Try adding models manually

### Models Not Appearing in Picker
- Ensure provider is active (check settings)
- Refresh providers using command palette
- Restart VS Code

## Development

### Build
```bash
npm run compile
```

### Watch Mode
```bash
npm run watch
```

### Package
```bash
npm run package
```

## License

MIT License - see [LICENSE](LICENSE) file for details.

## Contributing

Contributions are welcome! Please open an issue or submit a pull request.

## Support

- [GitHub Issues](https://github.com/yourusername/code-llm-provider/issues)
- [Documentation](https://github.com/yourusername/code-llm-provider/wiki)

---

**Enjoy using custom LLM providers in VS Code!** 🚀
