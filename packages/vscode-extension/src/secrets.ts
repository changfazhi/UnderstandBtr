import * as vscode from 'vscode';
import type { LlmProvider } from '@arch-swarm/core';

export const ALL_LLM_PROVIDERS: readonly LlmProvider[] = ['openai', 'anthropic', 'google'] as const;

const PROVIDER_LABELS: Record<LlmProvider, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google Gemini'
};

const PROVIDER_PLACEHOLDERS: Record<LlmProvider, string> = {
  openai: 'sk-...',
  anthropic: 'sk-ant-...',
  google: 'AIza...'
};

const ACTIVE_PROVIDER_KEY = 'archSwarm.activeProvider';

function secretKeyFor(provider: LlmProvider): string {
  return `archSwarm.apiKey.${provider}`;
}

function isLlmProvider(value: unknown): value is LlmProvider {
  return typeof value === 'string' && (ALL_LLM_PROVIDERS as readonly string[]).includes(value);
}

export class SecretKeyManager {
  constructor(private readonly context: vscode.ExtensionContext) {}

  public async getApiKey(provider: LlmProvider): Promise<string | undefined> {
    const value = await this.context.secrets.get(secretKeyFor(provider));
    return value && value.trim().length > 0 ? value.trim() : undefined;
  }

  public async setApiKey(provider: LlmProvider, apiKey: string): Promise<void> {
    const trimmed = apiKey.trim();
    if (!trimmed) {
      await this.deleteApiKey(provider);
      return;
    }
    await this.context.secrets.store(secretKeyFor(provider), trimmed);
  }

  public async deleteApiKey(provider: LlmProvider): Promise<void> {
    await this.context.secrets.delete(secretKeyFor(provider));
  }

  public async getConfiguredProviders(): Promise<LlmProvider[]> {
    const results = await Promise.all(
      ALL_LLM_PROVIDERS.map(async (provider) => {
        const key = await this.getApiKey(provider);
        return key ? provider : null;
      })
    );
    return results.filter((p): p is LlmProvider => p !== null);
  }

  public getActiveProvider(): LlmProvider {
    const stored = this.context.globalState.get<unknown>(ACTIVE_PROVIDER_KEY);
    return isLlmProvider(stored) ? stored : 'openai';
  }

  public async setActiveProvider(provider: LlmProvider): Promise<void> {
    await this.context.globalState.update(ACTIVE_PROVIDER_KEY, provider);
  }

  public getProviderLabel(provider: LlmProvider): string {
    return PROVIDER_LABELS[provider];
  }

  public async promptConfigureApiKey(
    preselectedProvider?: LlmProvider
  ): Promise<{ provider: LlmProvider; action: 'saved' | 'deleted' } | undefined> {
    let provider = preselectedProvider;

    if (!provider) {
      const configured = new Set(await this.getConfiguredProviders());
      const active = this.getActiveProvider();

      const picked = await vscode.window.showQuickPick(
        ALL_LLM_PROVIDERS.map((p) => ({
          label: PROVIDER_LABELS[p],
          description: [
            configured.has(p) ? 'Configured' : 'Not configured',
            p === active ? 'Active' : undefined
          ]
            .filter(Boolean)
            .join(' · '),
          provider: p
        })),
        {
          title: 'UnderstandBtr: Configure LLM API Key',
          placeHolder: 'Select an LLM provider to configure its BYOK API key'
        }
      );

      if (!picked) {
        return undefined;
      }
      provider = picked.provider;
    }

    const existing = await this.getApiKey(provider);
    const input = await vscode.window.showInputBox({
      title: `UnderstandBtr: ${PROVIDER_LABELS[provider]} API Key`,
      prompt: existing
        ? `Enter a new ${PROVIDER_LABELS[provider]} API key (leave empty to remove the stored key)`
        : `Enter your ${PROVIDER_LABELS[provider]} API key (stored encrypted in VS Code SecretStorage)`,
      placeHolder: PROVIDER_PLACEHOLDERS[provider],
      password: true,
      ignoreFocusOut: true
    });

    if (input === undefined) {
      return undefined;
    }

    const trimmed = input.trim();
    if (!trimmed) {
      await this.deleteApiKey(provider);
      void vscode.window.showInformationMessage(
        `UnderstandBtr: Removed stored ${PROVIDER_LABELS[provider]} API key.`
      );
      return { provider, action: 'deleted' };
    }

    await this.setApiKey(provider, trimmed);
    void vscode.window.showInformationMessage(
      `UnderstandBtr: Saved ${PROVIDER_LABELS[provider]} API key securely.`
    );
    return { provider, action: 'saved' };
  }

  public async promptSelectProvider(): Promise<LlmProvider | undefined> {
    const configured = new Set(await this.getConfiguredProviders());
    const active = this.getActiveProvider();

    const picked = await vscode.window.showQuickPick(
      ALL_LLM_PROVIDERS.map((p) => ({
        label: PROVIDER_LABELS[p],
        description: [
          p === active ? 'Current' : undefined,
          configured.has(p) ? 'API key configured' : 'No API key'
        ]
          .filter(Boolean)
          .join(' · '),
        provider: p
      })),
      {
        title: 'UnderstandBtr: Select Active LLM Provider',
        placeHolder: 'Choose which LLM provider to use for architecture analysis'
      }
    );

    if (!picked) {
      return undefined;
    }

    await this.setActiveProvider(picked.provider);
    void vscode.window.showInformationMessage(
      `UnderstandBtr: Active LLM provider set to ${PROVIDER_LABELS[picked.provider]}.`
    );
    return picked.provider;
  }
}
