import type { Usage } from "./provider.ts";

/** Dollars per million tokens, for prompts up to the first price step */
export interface Prices {
  input: number;
  output: number;
  /** Prompts longer than this many tokens are billed at the higher prices */
  stepAt?: number;
  above?: { input: number; output: number };
}

/**
 * Anthropic's list prices, checked 2026-12-23. A model not listed here needs
 * AI_INPUT_USD_PER_MTOK and AI_OUTPUT_USD_PER_MTOK, so the cap never guesses.
 */
export const KNOWN_PRICES: Readonly<Record<string, Prices>> = {
  "claude-haiku-5-5": {
    input: 0.1,
    output: 0.5,
    stepAt: 100_000,
    above: { input: 0.5, output: 2.5 },
  },
};

const number = (value: string | undefined) => {
  if (value === undefined || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : Number.NaN;
};

/** Prices from settings when both are set, or else the known list prices for the model */
export function readPrices(
  model: string,
  env: Record<string, string | undefined>,
): Prices | null {
  const input = number(env.AI_INPUT_USD_PER_MTOK);
  const output = number(env.AI_OUTPUT_USD_PER_MTOK);
  if (Number.isNaN(input) || Number.isNaN(output)) {
    throw new Error("AI prices must be numbers of dollars, 0 or more");
  }
  if (input !== null && output !== null) return { input, output };
  return KNOWN_PRICES[model] ?? null;
}

/** Anthropic's price for one web search, $10 per 1,000, checked 2026-12-23 */
export const WEB_SEARCH_MICRO_USD = 10_000;

/** What a call cost, in millionths of a dollar, rounded up so the cap never under-counts */
export function costMicroUsd(usage: Usage, prices: Prices): number {
  const rate =
    prices.above &&
    prices.stepAt !== undefined &&
    usage.inputTokens > prices.stepAt
      ? prices.above
      : prices;
  // Dollars per million tokens is the same number as millionths of a dollar per token
  return Math.ceil(
    usage.inputTokens * rate.input +
      usage.outputTokens * rate.output +
      (usage.webSearches ?? 0) * WEB_SEARCH_MICRO_USD,
  );
}
