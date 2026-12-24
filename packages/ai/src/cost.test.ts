import { describe, expect, it } from "vitest";
import { costMicroUsd, KNOWN_PRICES, readPrices } from "./cost.ts";

describe("costs", () => {
  it("prices Haiku 5.5 by its list prices", () => {
    const prices = readPrices("claude-haiku-5-5", {});
    if (!prices) throw new Error("expected prices");
    // 1,000 in at $0.10 and 1,000 out at $0.50 per million is $0.0006
    expect(
      costMicroUsd({ inputTokens: 1000, outputTokens: 1000 }, prices),
    ).toBe(600);
  });

  it("uses the higher prices past 100,000 prompt tokens", () => {
    const prices = readPrices("claude-haiku-5-5", {});
    if (!prices) throw new Error("expected prices");
    expect(
      costMicroUsd({ inputTokens: 100_001, outputTokens: 0 }, prices),
    ).toBe(50_001);
  });

  it("adds one cent for each web search", () => {
    const prices = KNOWN_PRICES["claude-haiku-5-5"];
    if (!prices) throw new Error("missing prices");
    expect(
      costMicroUsd({ inputTokens: 0, outputTokens: 0, webSearches: 5 }, prices),
    ).toBe(50_000);
  });

  it("rounds up, so a tiny call still counts", () => {
    expect(
      costMicroUsd(
        { inputTokens: 1, outputTokens: 0 },
        { input: 0.1, output: 0 },
      ),
    ).toBe(1);
  });

  it("takes prices from settings, and gives none for a model it doesn't know", () => {
    expect(
      readPrices("claude-sonnet-5-5", {
        AI_INPUT_USD_PER_MTOK: "2",
        AI_OUTPUT_USD_PER_MTOK: "10",
      }),
    ).toEqual({ input: 2, output: 10 });
    expect(readPrices("claude-sonnet-5-5", {})).toBeNull();
  });

  it("refuses prices that aren't numbers", () => {
    expect(() =>
      readPrices("x", {
        AI_INPUT_USD_PER_MTOK: "free",
        AI_OUTPUT_USD_PER_MTOK: "1",
      }),
    ).toThrow(/must be numbers/);
    expect(() =>
      readPrices("x", {
        AI_INPUT_USD_PER_MTOK: "-1",
        AI_OUTPUT_USD_PER_MTOK: "1",
      }),
    ).toThrow(/must be numbers/);
  });
});
