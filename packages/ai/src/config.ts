import { createAnthropicClient, createAnthropicProvider } from "./anthropic.ts";
import { createMockProvider } from "./mock.ts";
import type { AiProvider } from "./provider.ts";

export interface AiConfig {
  provider: string;
  model: string;
}

export function readAiConfig(
  env: Record<string, string | undefined>,
): AiConfig {
  return {
    provider: env.AI_PROVIDER || "mock",
    model: env.AI_MODEL || "claude-haiku-5-5",
  };
}

/** Only the worker calls this with a real provider, since only it is given the key */
export function createProvider(
  config: AiConfig,
  env: Record<string, string | undefined> = {},
): AiProvider {
  switch (config.provider) {
    case "mock":
      return createMockProvider();
    case "anthropic": {
      const key = env.ANTHROPIC_API_KEY;
      if (!key)
        throw new Error(
          "AI_PROVIDER is anthropic, but ANTHROPIC_API_KEY is not set",
        );
      return createAnthropicProvider({
        model: config.model,
        client: createAnthropicClient(key),
      });
    }
    default:
      throw new Error(`Unknown AI_PROVIDER "${config.provider}"`);
  }
}
