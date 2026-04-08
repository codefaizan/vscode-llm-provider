# Changelog

All notable changes to the "Code LLM Provider" extension will be documented in this file.

## [Unreleased]

### Added
- Initial implementation of Code LLM Provider extension
- Support for adding OpenAI-compatible LLM providers
- Auto-discovery of models from `/v1/models` endpoint
- Secure API key storage using VS Code SecretStorage
- Connection testing before saving providers
- Multiple provider support simultaneously
- Model metadata detection (context length, capabilities)
- Commands for provider management:
  - Add LLM Provider
  - Edit LLM Provider
  - Delete LLM Provider
  - Refresh LLM Providers
  - Test LLM Provider Connection
- Integration with VS Code Language Models API
- Streaming chat completion support
- Token counting estimation
- Configuration persistence across sessions

### Features
- **Provider Management**: Add, edit, delete, and test LLM providers
- **Model Selection**: Auto-discover or manually add models
- **Secure Storage**: API keys encrypted in SecretStorage
- **Connection Testing**: Validate credentials before saving
- **Multi-Provider Support**: Configure multiple providers at once
- **Capability Detection**: Auto-detect function calling, vision support
- **Context Length Detection**: Parse metadata for token limits

### Technical Details
- Built with TypeScript
- Uses VS Code Language Models API (v1.75.0+)
- Bundled with esbuild
- Supports OpenAI-compatible API format
- Streaming responses via async generators

## Future Plans

### Webview UI (Phase 3)
- Rich provider management interface
- Visual provider list with status indicators
- Interactive model selection
- Real-time connection testing feedback

### Enhanced Features
- Rate limiting tracking
- Usage statistics
- Model parameter configuration
- Provider-specific request customization
- Non-streaming fallback support

---

## Version History

- **0.0.1** - Initial release with core functionality
