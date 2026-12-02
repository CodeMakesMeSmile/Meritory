import { describe, expect, it } from "vitest";
import { clockMs, moveClock, startClock } from "./card-clock";

const T0 = Date.UTC(2026, 11, 2, 15, 0, 0);

describe("card clock", () => {
  it("counts while the app is in front", () => {
    expect(clockMs(startClock(T0, false), T0 + 8000)).toBe(8000);
  });

  it("stops while the app is in the background", () => {
    let clock = startClock(T0, false);
    clock = moveClock(clock, T0 + 5000, true);
    expect(clockMs(clock, T0 + 60_000)).toBe(5000);
    clock = moveClock(clock, T0 + 60_000, false);
    expect(clockMs(clock, T0 + 63_000)).toBe(8000);
  });

  it("ignores a second move the same way", () => {
    let clock = moveClock(startClock(T0, false), T0 + 1000, true);
    clock = moveClock(clock, T0 + 9000, true);
    clock = moveClock(clock, T0 + 10_000, false);
    clock = moveClock(clock, T0 + 11_000, false);
    expect(clockMs(clock, T0 + 12_000)).toBe(3000);
  });

  it("waits for the app to come to the front when it starts away", () => {
    const clock = startClock(T0, true);
    expect(clockMs(clock, T0 + 5000)).toBe(0);
    expect(clockMs(moveClock(clock, T0 + 5000, false), T0 + 7000)).toBe(2000);
  });
});
