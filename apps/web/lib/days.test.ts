import { describe, expect, it } from "vitest";
import { dayText, yearIn } from "./days";

describe("dayText", () => {
  it("leaves this year out and shows any other", () => {
    expect(dayText("2026-12-01", "2026")).toBe("December 1");
    expect(dayText("2025-12-01", "2026")).toBe("December 1, 2025");
  });
});

describe("yearIn", () => {
  it("is the learner's year, not the server's", () => {
    const now = new Date("2027-01-01T03:00:00Z");
    expect(yearIn("America/Toronto", now)).toBe("2026");
    expect(yearIn("Europe/Paris", now)).toBe("2027");
  });
});
