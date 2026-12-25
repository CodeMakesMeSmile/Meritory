import type { RecordResponse } from "@meritory/contracts";
import { describe, expect, it } from "vitest";
import {
  awayAsk,
  bestRunText,
  goalHint,
  rankSpoken,
  recordNote,
  todayRecordLine,
  weekWithPending,
} from "./record";

const record = (change: Partial<RecordResponse> = {}): RecordResponse => ({
  daysOnRecord: 23,
  bestRun: 41,
  goal: 3,
  nextGoal: null,
  thisWeek: { start: "2026-12-21", practiceDays: 2, goal: 3, away: false },
  awayWeeksLeft: 2,
  awayWeeks: [],
  weeklySummary: false,
  reminderDay: null,
  ...change,
});

const fresh = record({
  daysOnRecord: 0,
  bestRun: 0,
  thisWeek: { start: "2026-12-21", practiceDays: 0, goal: 3, away: false },
});
const ended = record({
  daysOnRecord: 0,
  thisWeek: { start: "2026-12-21", practiceDays: 0, goal: 3, away: false },
});
const away = record({
  thisWeek: { start: "2026-12-21", practiceDays: 1, goal: 3, away: true },
  awayWeeksLeft: 1,
  awayWeeks: ["2026-12-21"],
});

describe("Today's record line", () => {
  it("shows the week and the days on record", () => {
    expect(todayRecordLine(record())).toBe(
      "2 of 3 days this week. 23 days on record.",
    );
  });

  it("shows only the week before any checked work", () => {
    expect(todayRecordLine(fresh)).toBe("0 of 3 days this week.");
  });

  it("shows the best run after a run ended, and nothing about it ending", () => {
    const line = todayRecordLine(ended);
    expect(line).toBe("0 of 3 days this week. Best run 41 days.");
    expect(line).not.toMatch(/ended|lost|broke|reset|miss/i);
  });

  it("says an Away week plainly", () => {
    expect(todayRecordLine(away)).toBe("This week is Away. 23 days on record.");
  });
});

describe("week squares", () => {
  it("draws the saved days and leaves the rest of the goal empty", () => {
    expect(weekWithPending(record().thisWeek, false)).toEqual({
      filled: 2,
      pending: 0,
      total: 3,
    });
  });

  it("adds today's waiting square after the saved ones, not into them", () => {
    expect(weekWithPending(record().thisWeek, true)).toEqual({
      filled: 2,
      pending: 1,
      total: 3,
    });
  });

  it("draws no waiting square for a today the server already counts", () => {
    const counted = record({
      thisWeek: {
        start: "2026-12-21",
        practiceDays: 2,
        goal: 3,
        away: false,
        todayCounts: true,
      },
    });
    expect(weekWithPending(counted.thisWeek, true)).toEqual({
      filled: 2,
      pending: 0,
      total: 3,
    });
    // An API from before the field says nothing, so the square still shows
    expect(weekWithPending(record().thisWeek, true)?.pending).toBe(1);
  });

  it("grows past the goal for a waiting square, so it never hides", () => {
    const met = record({
      thisWeek: { start: "2026-12-21", practiceDays: 3, goal: 3, away: false },
    });
    expect(weekWithPending(met.thisWeek, true)).toEqual({
      filled: 3,
      pending: 1,
      total: 4,
    });
  });

  const days = (practiceDays: number, goal: number) =>
    record({
      thisWeek: { start: "2026-12-21", practiceDays, goal, away: false },
    }).thisWeek;

  it("never draws more than 7 squares", () => {
    expect(weekWithPending(days(6, 7), true)).toEqual({
      filled: 6,
      pending: 1,
      total: 7,
    });
    expect(weekWithPending(days(6, 3), true)).toEqual({
      filled: 6,
      pending: 1,
      total: 7,
    });
    for (const goal of [1, 3, 7]) {
      for (const pending of [false, true]) {
        for (let practiceDays = 0; practiceDays <= 7; practiceDays += 1) {
          const squares = weekWithPending(days(practiceDays, goal), pending);
          expect(squares?.total).toBeLessThanOrEqual(7);
          expect(
            (squares?.filled ?? 0) + (squares?.pending ?? 0),
          ).toBeLessThanOrEqual(7);
        }
      }
    }
  });

  it("adds no waiting square to a full week, since today already counts", () => {
    expect(weekWithPending(days(7, 7), true)).toEqual({
      filled: 7,
      pending: 0,
      total: 7,
    });
    expect(weekWithPending(days(7, 3), true)).toEqual({
      filled: 7,
      pending: 0,
      total: 7,
    });
  });

  it("draws nothing in an Away week, which counts neither way", () => {
    expect(weekWithPending(away.thisWeek, true)).toBeNull();
  });
});

describe("Progress record", () => {
  it("says None yet before the first practice day", () => {
    expect(bestRunText(0)).toBe("None yet");
    expect(bestRunText(1)).toBe("1 day");
    expect(bestRunText(41)).toBe("41 days");
  });

  it("matches the new person state", () => {
    expect(recordNote(fresh)).toBe(
      "Goal: 3 days a week. Your record starts with your first checked work.",
    );
  });

  it("looks ahead after a run ended, with no loss message", () => {
    const note = recordNote(ended);
    expect(note).toBe(
      "Goal: 3 days a week. A new run starts with your next practice day.",
    );
    expect(note).not.toMatch(/ended|lost|broke|reset|miss/i);
  });

  it("explains an Away week", () => {
    expect(recordNote(away)).toBe(
      "Goal: 3 days a week. This week is Away, so it counts neither way.",
    );
  });

  it("says rest days are fine during a run", () => {
    expect(recordNote(record())).toBe(
      "Goal: 3 days a week. Rest days inside your goal never end a run.",
    );
  });
});

describe("practice goal", () => {
  it("says when a changed goal starts", () => {
    expect(goalHint(record())).toBeNull();
    expect(goalHint(record({ nextGoal: 5 }))).toBe(
      "This week's goal stays at 3 days. 5 days a week starts next Monday.",
    );
  });

  it("says what an Away week uses before it's taken", () => {
    expect(awayAsk(2)).toBe(
      "This week will count neither way on your record. It uses 1 of the 2 Away weeks you have left this quarter, and it can't be taken back.",
    );
    expect(awayAsk(1)).toContain("It's your last Away week this quarter");
    expect(awayAsk(2, 2)).toBe(
      "This week will count neither way on your record. Your 2 practice days from this week won't count either. It uses 1 of the 2 Away weeks you have left this quarter, and it can't be taken back.",
    );
    expect(awayAsk(2, 1)).toContain(
      "Your practice day from this week won't count either.",
    );
  });
});

describe("rank rows", () => {
  it("reads out a rank, and a recheck when skills fell below it", () => {
    const row = {
      trackId: "dsa",
      name: "DSA",
      rank: "approved" as const,
      recheckDue: false,
    };
    expect(rankSpoken(row)).toBe("DSA: Approved");
    expect(rankSpoken({ ...row, recheckDue: true })).toBe(
      "DSA: Approved, recheck due",
    );
  });
});
