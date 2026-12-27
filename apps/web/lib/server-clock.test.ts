import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clockAhead,
  forgetServerClock,
  hearServerClock,
  readClockAhead,
  serverNow,
} from "./server-clock";

const SENT = "Tue, 15 Dec 2026 15:00:00 GMT";
const at = (iso: string) => Date.parse(iso);

function storage(start: Record<string, string> = {}) {
  const kept = new Map(Object.entries(start));
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, value),
      removeItem: (key: string) => kept.delete(key),
    },
  });
  return kept;
}

afterEach(() => {
  vi.unstubAllGlobals();
  forgetServerClock();
});

describe("clockAhead", () => {
  it("is how far the device's clock is ahead of the reply's Date", () => {
    expect(clockAhead(SENT, at("2026-12-15T15:05:00Z"))).toBe(5 * 60_000);
    expect(clockAhead(SENT, at("2026-12-15T14:57:00Z"))).toBe(-3 * 60_000);
    expect(clockAhead(SENT, at("2026-12-15T15:00:00.400Z"))).toBe(400);
  });

  it("says nothing for a reply with no Date it can use", () => {
    expect(clockAhead(null, 0)).toBeUndefined();
    expect(clockAhead("", 0)).toBeUndefined();
    expect(clockAhead("not a date", 0)).toBeUndefined();
    // More than a year apart is a broken header, not a clock
    expect(clockAhead(SENT, at("2028-01-01T00:00:00Z"))).toBeUndefined();
    expect(
      clockAhead("Thu, 01 Jan 1970 00:00:00 GMT", at(SENT)),
    ).toBeUndefined();
  });
});

describe("serverNow", () => {
  const device = at("2026-12-15T15:05:00Z");

  it("is the device's own clock until a reply says otherwise", () => {
    storage();
    expect(serverNow(device)).toBe(device);
  });

  it("takes a fast clock back and a slow one forward", () => {
    storage();
    hearServerClock(SENT, device);
    expect(serverNow(device)).toBe(at("2026-12-15T15:00:00Z"));
    hearServerClock("Tue, 15 Dec 2026 15:08:00 GMT", device);
    expect(serverNow(device)).toBe(at("2026-12-15T15:08:00Z"));
  });

  it("keeps the last reading when a reply has no usable Date", () => {
    storage();
    hearServerClock(SENT, device);
    hearServerClock(null, device);
    hearServerClock("not a date", device);
    expect(serverNow(device)).toBe(at("2026-12-15T15:00:00Z"));
  });

  it("counts by the server's clock from the first tick after a reload", () => {
    const kept = storage();
    hearServerClock(SENT, device);
    expect(kept.get("meritory.clock-ahead")).toBe("300000");
    // A reload forgets what the page held, and the kept reading stands in
    forgetServerClock();
    expect(serverNow(device)).toBe(at("2026-12-15T15:00:00Z"));
  });
});

describe("the kept clock", () => {
  it("is the device's own clock when nothing usable is kept", () => {
    storage();
    expect(readClockAhead()).toBe(0);
    for (const junk of ["", "soon", "NaN", "Infinity", "1e99", "{}"]) {
      storage({ "meritory.clock-ahead": junk });
      expect(readClockAhead(), junk).toBe(0);
    }
  });

  it("is the device's own clock where there's no storage", () => {
    vi.stubGlobal("window", undefined);
    expect(readClockAhead()).toBe(0);
    expect(() => hearServerClock(SENT, at(SENT))).not.toThrow();
    expect(serverNow(at(SENT))).toBe(at(SENT));
  });
});
