import { createAnthropicClient, createAnthropicProvider } from "./anthropic.ts";
import { type Prices, readPrices } from "./cost.ts";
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

/** Whether the provider has what it needs to be created, without reading any of it */
export function providerReady(
  config: AiConfig,
  env: Record<string, string | undefined> = {},
): boolean {
  return config.provider !== "anthropic" || Boolean(env.ANTHROPIC_API_KEY);
}

/** The mock costs nothing. A real model needs known prices, so the cap never guesses. */
export function providerPrices(
  config: AiConfig,
  env: Record<string, string | undefined> = {},
): Prices {
  if (config.provider === "mock") return { input: 0, output: 0 };
  const prices = readPrices(config.model, env);
  if (!prices) {
    throw new Error(
      `No prices known for ${config.model}. Set AI_INPUT_USD_PER_MTOK and AI_OUTPUT_USD_PER_MTOK.`,
    );
  }
  return prices;
}
