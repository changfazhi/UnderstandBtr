import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import type { LlmProvider } from '../types/graph.js';

export type ModelTier = 'fast' | 'strong';

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

const MODEL_MAP: Record<LlmProvider, Record<ModelTier, string>> = {
  openai: {
    fast: 'gpt-4o-mini',
    strong: 'gpt-4o'
  },
  anthropic: {
    fast: 'claude-3-5-haiku-latest',
    strong: 'claude-3-5-sonnet-latest'
  },
  google: {
    fast: 'gemini-2.0-flash',
    strong: 'gemini-2.5-pro'
  }
};

/**
 * Returns the model identifier for a given BYOK provider and capability tier.
 */
export function getModelId(provider: LlmProvider, tier: ModelTier): string {
  return MODEL_MAP[provider][tier];
}

/**
 * Unified BYOK provider factory returning a Vercel AI SDK LanguageModel
 * configured with the user's API key.
 */
export function getLanguageModel(
  provider: LlmProvider,
  apiKey: string,
  tier: ModelTier
): LanguageModel {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new Error(`Missing API key for provider "${provider}".`);
  }

  const modelId = getModelId(provider, tier);

  switch (provider) {
    case 'openai': {
      const openai = createOpenAI({ apiKey: trimmedKey });
      return openai(modelId);
    }
    case 'anthropic': {
      const anthropic = createAnthropic({ apiKey: trimmedKey });
      return anthropic(modelId);
    }
    case 'google': {
      const google = createGoogleGenerativeAI({ apiKey: trimmedKey });
      return google(modelId);
    }
    default: {
      const exhaustive: never = provider;
      throw new Error(`Unsupported LLM provider: ${String(exhaustive)}`);
    }
  }
}

/**
 * Safely normalizes AI SDK v4 usage objects (guarding against undefined or NaN).
 */
export function normalizeUsage(usage?: {
  promptTokens?: number;
  completionTokens?: number;
}): TokenUsage {
  const inputTokens =
    typeof usage?.promptTokens === 'number' && Number.isFinite(usage.promptTokens)
      ? Math.max(0, Math.round(usage.promptTokens))
      : 0;
  const outputTokens =
    typeof usage?.completionTokens === 'number' && Number.isFinite(usage.completionTokens)
      ? Math.max(0, Math.round(usage.completionTokens))
      : 0;
  return { inputTokens, outputTokens };
}
