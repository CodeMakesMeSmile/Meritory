import { describe, expect, it } from "vitest";
import {
  AWAY_WEEKS_AHEAD,
  awayWeekProblem,
  type JudgedWeek,
  judgedWeeks,
  judgeRuns,
  learnerRecord,
  type PastRecordSettings,
  quarterOf,
  type RecordInput,
  type RecordSettings,
  runStart,
  settingsReader,
} from "./record.ts";

const at = (iso: string) => new Date(iso);
const TORONTO = "America/Toronto";
const TOKYO = "Asia/Tokyo";
const SETTINGS: RecordSettings = {
  timeZone: TORONTO,
  startHour: 4,
  goal: 3,
};

const week = (practiceDays: number, over: Partial<JudgedWeek> = {}) => ({
  practiceDays,
  goal: 3,
  away: false,
  finished: true,
  ...over,
});
const current = (practiceDays: number) =>
  week(practiceDays, { finished: false });

describe("judgeRuns", () => {
  it("adds the practice days of every week in the run", () => {
    expect(judgeRuns([week(3), week(4), current(1)])).toEqual({
      daysOnRecord: 8,
      bestRun: 8,
    });
  });

  it("never judges the week a run starts in", () => {
    expect(judgeRuns([week(0), week(1), week(3), current(0)])).toEqual({
      daysOnRecord: 4,
      bestRun: 4,
    });
  });

  it("ends the run at 0 when a finished week misses the goal, and keeps the best", () => {
    expect(judgeRuns([week(3), week(5), week(2), current(0)])).toEqual({
      daysOnRecord: 0,
      bestRun: 8,
    });
  });

  it("starts a new run in the next week with practice", () => {
    expect(judgeRuns([week(3), week(5), week(2), week(0), current(1)])).toEqual(
      { daysOnRecord: 1, bestRun: 8 },
    );
  });

  it("never ends a run in the current week", () => {
    expect(judgeRuns([week(3), week(3), current(0)])).toEqual({
      daysOnRecord: 6,
      bestRun: 6,
    });
  });

  it("judges each week by its own goal", () => {
    expect(
      judgeRuns([week(1, { goal: 1 }), week(1, { goal: 1 }), week(1)]),
    ).toEqual({ daysOnRecord: 0, bestRun: 2 });
    expect(judgeRuns([week(3), week(7, { goal: 7 }), current(0)])).toEqual({
      daysOnRecord: 10,
      bestRun: 10,
    });
  });

  it("counts Away weeks neither way", () => {
    // An empty Away week doesn't end the run, and practice in one doesn't add
    expect(
      judgeRuns([
        week(3),
        week(0, { away: true }),
        week(6, { away: true }),
        week(3),
        current(1),
      ]),
    ).toEqual({ daysOnRecord: 7, bestRun: 7 });
    // Nor does practice in one start a run
    expect(judgeRuns([week(4, { away: true }), week(0), current(0)])).toEqual({
      daysOnRecord: 0,
      bestRun: 0,
    });
  });

  it("gives 0 with no weeks of practice", () => {
    expect(judgeRuns([current(0)])).toEqual({ daysOnRecord: 0, bestRun: 0 });
  });
});

describe("runStart", () => {
  it("finds the week the current run began in", () => {
    expect(runStart([week(0), week(1), week(3), current(0)])).toBe(1);
  });

  it("moves on to the next week with practice after a run ends", () => {
    expect(runStart([week(3), week(2), week(0), current(1)])).toBe(3);
  });

  it("never starts a run in an Away week", () => {
    expect(runStart([week(4, { away: true }), week(3), current(0)])).toBe(1);
  });

  it("gives null with no run", () => {
    expect(runStart([week(3), week(1), current(0)])).toBeNull();
    expect(runStart([current(0)])).toBeNull();
  });
});

describe("settingsReader", () => {
  it("gives the settings in effect at each moment", () => {
    const past: PastRecordSettings[] = [
      { ...SETTINGS, timeZone: TOKYO, until: at("2026-12-01T00:00:00Z") },
      { ...SETTINGS, goal: 5, until: at("2026-12-10T00:00:00Z") },
    ];
    const read = settingsReader(past, SETTINGS);
    expect(read(at("2026-11-01T00:00:00Z")).timeZone).toBe(TOKYO);
    expect(read(at("2026-12-01T00:00:00Z")).goal).toBe(5);
    expect(read(at("2026-12-10T00:00:00Z"))).toBe(SETTINGS);
  });
});

describe("quarterOf", () => {
  it("gives the calendar quarter's first day and the next one's", () => {
    expect(quarterOf("2026-12-28")).toEqual({
      from: "2026-10-01",
      to: "2027-01-01",
    });
    expect(quarterOf("2027-01-04")).toEqual({
      from: "2027-01-01",
      to: "2027-04-01",
    });
    expect(quarterOf("2027-06-28")).toEqual({
      from: "2027-04-01",
      to: "2027-07-01",
    });
  });
});

describe("awayWeekProblem", () => {
  const THIS_WEEK = "2026-12-21";

  it("takes this week or a later Monday", () => {
    expect(awayWeekProblem(THIS_WEEK, THIS_WEEK)).toBeNull();
    expect(awayWeekProblem("2027-01-04", THIS_WEEK)).toBeNull();
  });

  it("refuses a day that isn't a Monday", () => {
    expect(awayWeekProblem("2026-12-22", THIS_WEEK)).toBe("not_monday");
    expect(awayWeekProblem("2026-02-30", THIS_WEEK)).toBe("not_monday");
    expect(awayWeekProblem("<script>", THIS_WEEK)).toBe("not_monday");
  });

  it("refuses a week that has passed", () => {
    expect(awayWeekProblem("2026-12-14", THIS_WEEK)).toBe("passed");
  });

  it("refuses a week too far ahead", () => {
    expect(awayWeekProblem("2027-12-20", THIS_WEEK)).toBeNull();
    expect(AWAY_WEEKS_AHEAD).toBe(52);
    expect(awayWeekProblem("2027-12-27", THIS_WEEK)).toBe("too_far");
  });
});

/** Noon on each date in Toronto, where it's UTC-5 in December */
const noon = (...dates: string[]) =>
  dates.map((date) => at(`${date}T17:00:00Z`));

// Wednesday 2026-12-23 at noon in Toronto, in the week of Monday 2026-12-21
const NOW = at("2026-12-23T17:00:00Z");

const record = (over: Partial<RecordInput>) =>
  learnerRecord({
    practiceTimes: [],
    past: [],
    current: SETTINGS,
    awayWeeks: [],
    now: NOW,
    ...over,
  });

describe("judgedWeeks", () => {
  it("dates each week and judges it by the goal it began with", () => {
    const weeks = judgedWeeks({
      practiceTimes: noon("2026-12-09", "2026-12-22"),
      past: [{ ...SETTINGS, goal: 2, until: at("2026-12-15T00:00:00Z") }],
      current: SETTINGS,
      awayWeeks: ["2026-12-14"],
      now: NOW,
    });
    expect(weeks).toEqual([
      {
        date: "2026-12-07",
        start: at("2026-12-07T09:00:00Z"),
        end: at("2026-12-14T09:00:00Z"),
        practiceDays: 1,
        goal: 2,
        away: false,
        finished: true,
      },
      {
        date: "2026-12-14",
        start: at("2026-12-14T09:00:00Z"),
        end: at("2026-12-21T09:00:00Z"),
        practiceDays: 0,
        goal: 2,
        away: true,
        finished: true,
      },
      {
        date: "2026-12-21",
        start: at("2026-12-21T09:00:00Z"),
        end: at("2026-12-28T09:00:00Z"),
        practiceDays: 1,
        goal: 3,
        away: false,
        finished: false,
      },
    ]);
  });
});

describe("learnerRecord", () => {
  const steady = noon(
    "2026-12-02",
    "2026-12-07",
    "2026-12-08",
    "2026-12-09",
    "2026-12-14",
    "2026-12-15",
    "2026-12-16",
    "2026-12-22",
  );

  it("counts practice days in the run from the first week with practice", () => {
    expect(record({ practiceTimes: steady })).toEqual({
      daysOnRecord: 8,
      bestRun: 8,
      thisWeek: {
        date: "2026-12-21",
        practiceDays: 1,
        goal: 3,
        away: false,
        todayCounts: false,
      },
      nextGoal: null,
      awayWeeksLeft: 2,
      upcomingAway: [],
    });
  });

  it("says whether today already counts, by the learner's own day", () => {
    const counts = (...times: string[]) =>
      record({ practiceTimes: times.map(at) }).thisWeek.todayCounts;
    expect(counts()).toBe(false);
    // Now is noon on the 23rd in Toronto, where the day starts at 4 a.m.
    expect(counts("2026-12-23T09:00:00Z")).toBe(true);
    expect(counts("2026-12-22T14:00:00Z", "2026-12-23T16:59:00Z")).toBe(true);
    // A minute before the day began, so it belongs to the 22nd
    expect(counts("2026-12-23T08:59:00Z")).toBe(false);
    expect(counts("2026-12-22T14:00:00Z")).toBe(false);
  });

  it("gives an empty record with no practice", () => {
    expect(record({})).toMatchObject({
      daysOnRecord: 0,
      bestRun: 0,
      thisWeek: { date: "2026-12-21", practiceDays: 0, goal: 3 },
    });
  });

  it("counts several marks on one day once", () => {
    const times = [
      at("2026-12-22T14:00:00Z"),
      at("2026-12-22T15:00:00Z"),
      at("2026-12-23T08:59:00Z"),
    ];
    expect(record({ practiceTimes: times }).thisWeek.practiceDays).toBe(1);
  });

  it("puts a review at 3:59 a.m. on Monday in the week that's ending", () => {
    // Two days in the week of 2026-12-14, then a third at 3:59 a.m. on Monday
    const times = [
      ...noon("2026-12-08", "2026-12-15", "2026-12-16"),
      at("2026-12-21T08:59:00Z"),
    ];
    expect(record({ practiceTimes: times })).toMatchObject({
      daysOnRecord: 4,
      thisWeek: { practiceDays: 0 },
    });
    // A minute later it's this week's, so last week misses and a new run starts
    const late = [...times.slice(0, 3), at("2026-12-21T09:00:00Z")];
    expect(record({ practiceTimes: late })).toMatchObject({
      daysOnRecord: 1,
      bestRun: 1,
      thisWeek: { practiceDays: 1 },
    });
  });

  it("ends the run when a finished week misses the goal, quietly and keeping the best", () => {
    const times = noon(
      "2026-12-02",
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-14",
      "2026-12-15",
    );
    expect(record({ practiceTimes: times })).toMatchObject({
      daysOnRecord: 0,
      bestRun: 4,
    });
  });

  it("ends the run after an empty finished week", () => {
    const times = noon("2026-12-02", "2026-12-09", "2026-12-22");
    expect(record({ practiceTimes: times })).toMatchObject({
      daysOnRecord: 1,
      bestRun: 1,
    });
  });

  it("applies a goal change from the next week", () => {
    // Lowered to 2 on Wednesday 2026-12-16, after that week began with a goal of 3
    const past = [{ ...SETTINGS, until: at("2026-12-16T17:00:00Z") }];
    const times = noon(
      "2026-12-08",
      "2026-12-14",
      "2026-12-15",
      "2026-12-22",
      "2026-12-23",
    );
    expect(
      record({ practiceTimes: times, past, current: { ...SETTINGS, goal: 2 } }),
    ).toMatchObject({
      daysOnRecord: 2,
      bestRun: 2,
      thisWeek: { goal: 2 },
      nextGoal: null,
    });
  });

  it("shows a goal changed this week as next week's", () => {
    const past = [{ ...SETTINGS, until: at("2026-12-22T17:00:00Z") }];
    expect(
      record({
        practiceTimes: steady,
        past,
        current: { ...SETTINGS, goal: 5 },
      }),
    ).toMatchObject({ thisWeek: { goal: 3 }, nextGoal: 5 });
  });

  it("judges a week by the zone it began in after a move", () => {
    // In Toronto until Wednesday 2026-12-16, then Tokyo
    const past = [{ ...SETTINGS, until: at("2026-12-16T17:00:00Z") }];
    const tokyo = { ...SETTINGS, timeZone: TOKYO };
    const times = [
      ...noon("2026-12-08", "2026-12-14", "2026-12-15"),
      // Monday 2026-12-21 at 2 p.m. in Tokyo, but still Sunday in Toronto
      at("2026-12-21T05:00:00Z"),
    ];
    // The week of 2026-12-14 began in Toronto, so it has 3 days and the run goes on
    expect(
      record({ practiceTimes: times, past, current: tokyo }),
    ).toMatchObject({
      daysOnRecord: 4,
      thisWeek: { date: "2026-12-21", practiceDays: 0 },
    });
    // Judged in Tokyo instead, that day falls in this week and last week misses
    expect(record({ practiceTimes: times, current: tokyo })).toMatchObject({
      daysOnRecord: 1,
      bestRun: 1,
      thisWeek: { date: "2026-12-21", practiceDays: 1 },
    });
  });

  it("counts Away weeks neither way and shows those left this quarter", () => {
    const times = noon(
      "2026-12-02",
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      // One day in an Away week, which neither ends the run nor adds to it
      "2026-12-15",
      "2026-12-22",
    );
    expect(
      record({
        practiceTimes: times,
        awayWeeks: ["2026-12-14", "2027-01-04"],
      }),
    ).toMatchObject({
      daysOnRecord: 5,
      bestRun: 5,
      awayWeeksLeft: 1,
      upcomingAway: ["2027-01-04"],
      thisWeek: { away: false },
    });
  });

  it("marks this week as Away and leaves its days out", () => {
    expect(
      record({
        practiceTimes: steady,
        awayWeeks: ["2026-12-28", "2026-12-21"],
      }),
    ).toMatchObject({
      daysOnRecord: 7,
      thisWeek: { away: true, practiceDays: 1 },
      awayWeeksLeft: 0,
      upcomingAway: ["2026-12-21", "2026-12-28"],
    });
  });
});
