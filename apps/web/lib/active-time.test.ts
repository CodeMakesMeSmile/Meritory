import { beforeEach, describe, expect, it, vi } from "vitest";
import { IDLE_MS, NO_TIME, readTime, tick, writeTime } from "./active-time";

const store = new Map<string, string>();
vi.stubGlobal("window", {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  },
});

const T0 = Date.UTC(2026, 11, 2, 15, 0, 0);

describe("tick", () => {
  it("counts while the page is in view and was used lately", () => {
    const time = tick(NO_TIME, T0, T0 + 1000, T0, true);
    expect(time.ms).toBe(1000);
  });

  it("stops when the page is hidden", () => {
    expect(tick(NO_TIME, T0, T0 + 1000, T0, false)).toBe(NO_TIME);
  });

  it("stops 15 minutes after the last typing or click", () => {
    expect(tick(NO_TIME, T0, T0 + IDLE_MS, T0, true).ms).toBe(5000);
    expect(tick(NO_TIME, T0, T0 + IDLE_MS + 1, T0, true)).toBe(NO_TIME);
  });

  it("adds at most 5 seconds a tick, so a sleeping laptop doesn't count", () => {
    expect(tick(NO_TIME, T0, T0 + 60 * 60_000, T0 + 60 * 60_000, true).ms).toBe(
      5000,
    );
  });
});

describe("stored time", () => {
  beforeEach(() => store.clear());

  it("keeps time per exercise and mode", () => {
    writeTime("dsa", "price-pair", "practice", { ms: 90_500, firstPass: 60 });
    expect(readTime("dsa", "price-pair", "practice")).toEqual({
      ms: 90_500,
      firstPass: 60,
    });
    expect(readTime("dsa", "price-pair", "rehearsal")).toEqual(NO_TIME);
  });

  it("drops a first pass later than the time counted, and anything else odd", () => {
    store.set(
      "meritory.active.dsa.price-pair.practice",
      JSON.stringify({ ms: 10_000, firstPass: 60 }),
    );
    expect(readTime("dsa", "price-pair", "practice")).toEqual({
      ms: 10_000,
      firstPass: null,
    });
    store.set(
      "meritory.active.dsa.price-pair.practice",
      JSON.stringify({ ms: -5, firstPass: "x" }),
    );
    expect(readTime("dsa", "price-pair", "practice")).toEqual(NO_TIME);
  });
});
