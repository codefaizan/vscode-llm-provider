# VS Code API Reference

This extension uses the following VS Code APIs:

## Language Models API

- `vscode.lm.registerLanguageModelChatProvider()` - Register custom LLM providers
- `vscode.LanguageModelChatProvider` - Interface for implementing providers
- `vscode.LanguageModelChatInformation` - Model metadata structure

## SecretStorage API

- `vscode.ExtensionContext.secrets` - Secure storage for API keys
- `secrets.store()` - Store sensitive data
- `secrets.get()` - Retrieve sensitive data
- `secrets.delete()` - Delete sensitive data

## Commands API

- `vscode.commands.registerCommand()` - Register custom commands
- `vscode.commands.executeCommand()` - Execute commands

## Configuration API

- `vscode.workspace.getConfiguration()` - Read/write settings
- `vscode.workspace.onDidChangeConfiguration()` - Listen for config changes

## Progress API

- `vscode.window.withProgress()` - Show progress notifications

## QuickPick API

- `vscode.window.showQuickPick()` - Show selection dialogs
- `vscode.window.showInputBox()` - Show input dialogs

## See Also

- [VS Code Extension API](https://code.visualstudio.com/api)
- [Language Models API](https://code.visualstudio.com/api/extension-guides/language-model)
- [SecretStorage API](https://code.visualstudio.com/api/references/vscode-api#SecretStorage)
