import { describe, expect, it } from "vitest";
import {
  clockWeeks,
  type LearnerClock,
  mondayOf,
  recentWeeks,
  weekPracticeDays,
  weekStart,
} from "./week.ts";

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

describe("recentWeeks", () => {
  it("names each week for its Monday, oldest first and ending with this one", () => {
    // Wednesday 2026-12-02 at 3 p.m. in Toronto
    const weeks = recentWeeks(at("2026-12-02T20:00:00Z"), 3, TORONTO);
    expect(weeks).toEqual([
      { date: "2026-11-16", start: at("2026-11-16T09:00:00Z") },
      { date: "2026-11-23", start: at("2026-11-23T09:00:00Z") },
      { date: "2026-11-30", start: at("2026-11-30T09:00:00Z") },
    ]);
  });

  it("starts weeks before the fall clock change an hour earlier in UTC", () => {
    // Clocks go back on Sunday 2026-11-01
    const weeks = recentWeeks(at("2026-11-04T20:00:00Z"), 2, TORONTO);
    expect(weeks).toEqual([
      { date: "2026-10-26", start: at("2026-10-26T08:00:00Z") },
      { date: "2026-11-02", start: at("2026-11-02T09:00:00Z") },
    ]);
  });

  it("uses the day start from Settings", () => {
    // Monday 2026-12-07 at 1 a.m. is still last week with days starting at 4 a.m.
    const now = at("2026-12-07T06:00:00Z");
    expect(recentWeeks(now, 1, TORONTO, 0)).toEqual([
      { date: "2026-12-07", start: at("2026-12-07T05:00:00Z") },
    ]);
    expect(recentWeeks(now, 1, TORONTO, 4)).toEqual([
      { date: "2026-11-30", start: at("2026-11-30T09:00:00Z") },
    ]);
  });
});

const TOKYO = "Asia/Tokyo";
const inZone = (timeZone: string): LearnerClock => ({ timeZone, startHour: 4 });

/** One clock until the change, then another */
const moved =
  (from: string, to: string, change: string) =>
  (time: Date): LearnerClock =>
    inZone(time < at(change) ? from : to);

describe("mondayOf", () => {
  it("finds the Monday on or before a date", () => {
    expect(mondayOf("2026-12-07")).toBe("2026-12-07");
    expect(mondayOf("2026-12-13")).toBe("2026-12-07");
    expect(mondayOf("2027-01-01")).toBe("2026-12-28");
  });
});

describe("clockWeeks", () => {
  it("matches weekStart while the clock stays the same", () => {
    const weeks = clockWeeks(
      at("2026-11-25T20:00:00Z"),
      at("2026-12-09T20:00:00Z"),
      () => inZone(TORONTO),
    );
    expect(weeks.map((week) => [week.date, week.start, week.end])).toEqual([
      ["2026-11-23", at("2026-11-23T09:00:00Z"), at("2026-11-30T09:00:00Z")],
      ["2026-11-30", at("2026-11-30T09:00:00Z"), at("2026-12-07T09:00:00Z")],
      ["2026-12-07", at("2026-12-07T09:00:00Z"), at("2026-12-14T09:00:00Z")],
    ]);
    expect(weeks[2]?.start).toEqual(
      weekStart(at("2026-12-09T20:00:00Z"), TORONTO),
    );
  });

  it("ends a week across the spring clock change by its own zone", () => {
    const weeks = clockWeeks(
      at("2026-03-04T17:00:00Z"),
      at("2026-03-11T17:00:00Z"),
      () => inZone(TORONTO),
    );
    expect(weeks.map((week) => week.end)).toEqual([
      at("2026-03-09T08:00:00Z"),
      at("2026-03-16T08:00:00Z"),
    ]);
  });

  it("keeps the zone a week began in when the learner moves east during it", () => {
    // Moves from Toronto to Tokyo on Wednesday 2026-12-09
    const weeks = clockWeeks(
      at("2026-12-08T17:00:00Z"),
      at("2026-12-16T03:00:00Z"),
      moved(TORONTO, TOKYO, "2026-12-09T17:00:00Z"),
    );
    expect(weeks).toEqual([
      {
        date: "2026-12-07",
        start: at("2026-12-07T09:00:00Z"),
        // Monday at 4 a.m. in Toronto, where the week began
        end: at("2026-12-14T09:00:00Z"),
        clock: inZone(TORONTO),
      },
      {
        date: "2026-12-14",
        start: at("2026-12-14T09:00:00Z"),
        // The next Monday at 4 a.m. in Tokyo
        end: at("2026-12-20T19:00:00Z"),
        clock: inZone(TOKYO),
      },
    ]);
  });

  it("leaves no gap when the learner moves west", () => {
    const weeks = clockWeeks(
      at("2026-12-08T03:00:00Z"),
      at("2026-12-16T17:00:00Z"),
      moved(TOKYO, TORONTO, "2026-12-09T03:00:00Z"),
    );
    expect(weeks.map((week) => [week.start, week.end])).toEqual([
      [at("2026-12-06T19:00:00Z"), at("2026-12-13T19:00:00Z")],
      [at("2026-12-13T19:00:00Z"), at("2026-12-21T09:00:00Z")],
    ]);
  });

  it("gives one week when there's nothing before now", () => {
    const now = at("2026-12-09T20:00:00Z");
    expect(clockWeeks(now, now, () => inZone(TORONTO))).toHaveLength(1);
  });
});

describe("weekPracticeDays", () => {
  it("counts recall days with practice, with 4 a.m. as the boundary", () => {
    const weeks = clockWeeks(
      at("2026-12-01T17:00:00Z"),
      at("2026-12-09T17:00:00Z"),
      () => inZone(TORONTO),
    );
    const days = weekPracticeDays(weeks, [
      at("2026-12-01T17:00:00Z"),
      at("2026-12-01T18:00:00Z"),
      // 3:59 a.m. on Monday is still Sunday, in the week that's ending
      at("2026-12-07T08:59:00Z"),
      // 4 a.m. starts the new week
      at("2026-12-07T09:00:00Z"),
      at("2026-12-08T17:00:00Z"),
    ]);
    expect(days).toEqual([2, 2]);
  });

  it("folds a day past the week's start into its first day after a move west", () => {
    const weeks = clockWeeks(
      at("2026-12-08T03:00:00Z"),
      at("2026-12-16T17:00:00Z"),
      moved(TOKYO, TORONTO, "2026-12-09T03:00:00Z"),
    );
    const days = weekPracticeDays(weeks, [
      // Sunday 3 p.m. in Toronto, after the Tokyo week ended
      at("2026-12-13T20:00:00Z"),
      // Monday noon in Toronto
      at("2026-12-14T17:00:00Z"),
    ]);
    expect(days).toEqual([0, 1]);
  });
});
