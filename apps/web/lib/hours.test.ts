import { describe, expect, it } from "vitest";
import { hoursText, weekMinutes } from "./hours";

describe("hoursText", () => {
  it("writes hours and minutes the way the frames do", () => {
    expect(hoursText(400)).toBe("6 h 40 min");
    expect(hoursText(40)).toBe("40 min");
    expect(hoursText(0)).toBe("0 min");
    expect(hoursText(120)).toBe("2 h");
  });
});

describe("weekMinutes", () => {
  it("rounds each part down, so the total always adds up", () => {
    expect(
      weekMinutes({
        weekStart: "2026-11-30T09:00:00.000Z",
        practiceSeconds: 250 * 60 + 59,
        recallSeconds: 150 * 60 + 59,
      }),
    ).toEqual({ practice: 250, recall: 150, total: 400 });
  });
});
