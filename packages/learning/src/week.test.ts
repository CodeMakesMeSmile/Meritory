import { describe, expect, it } from "vitest";
import { weekStart } from "./week.ts";

const at = (iso: string) => new Date(iso);
const TORONTO = "America/Toronto";

describe("weekStart", () => {
  it("starts the week on Monday at 4 a.m. local time", () => {
    // Wednesday 2026-12-02 at 3 p.m. in Toronto
    expect(weekStart(at("2026-12-02T20:00:00Z"), TORONTO)).toEqual(
      at("2026-11-30T09:00:00Z"),
    );
  });

  it("keeps late Sunday night in the week that's ending", () => {
    // 3 a.m. on Monday 2026-12-07 is still Sunday's recall day
    expect(weekStart(at("2026-12-07T08:00:00Z"), TORONTO)).toEqual(
      at("2026-11-30T09:00:00Z"),
    );
    // 4 a.m. starts the new week
    expect(weekStart(at("2026-12-07T09:00:00Z"), TORONTO)).toEqual(
      at("2026-12-07T09:00:00Z"),
    );
  });

  it("uses the day start from Settings", () => {
    // Monday 2026-12-07 at 1 a.m. with days starting at midnight
    expect(weekStart(at("2026-12-07T06:00:00Z"), TORONTO, 0)).toEqual(
      at("2026-12-07T05:00:00Z"),
    );
    // The same moment with days starting at 4 a.m.
    expect(weekStart(at("2026-12-07T06:00:00Z"), TORONTO, 4)).toEqual(
      at("2026-11-30T09:00:00Z"),
    );
  });

  it("follows the clock change in spring and fall", () => {
    // Clocks go forward on Sunday 2026-03-08, so Wednesday is UTC-4
    expect(weekStart(at("2026-03-11T14:00:00Z"), TORONTO)).toEqual(
      at("2026-03-09T08:00:00Z"),
    );
    // Clocks go back on Sunday 2026-11-01, while the week began in UTC-4
    expect(weekStart(at("2026-11-02T01:00:00Z"), TORONTO)).toEqual(
      at("2026-10-26T08:00:00Z"),
    );
  });

  it("works in the learner's own time zone", () => {
    // Monday 2026-12-07 at 9 a.m. in Tokyo is still Sunday in Toronto
    const now = at("2026-12-07T00:00:00Z");
    expect(weekStart(now, "Asia/Tokyo")).toEqual(at("2026-12-06T19:00:00Z"));
    expect(weekStart(now, TORONTO)).toEqual(at("2026-11-30T09:00:00Z"));
  });
});
