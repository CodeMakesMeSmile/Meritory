import type { RecordResponse, Stamp } from "@meritory/contracts";
import { describe, expect, it } from "vitest";
import {
  awayLine,
  daysOnRecordText,
  goalText,
  marksEarnedText,
  marksNote,
  marksPercent,
  type NamedTrack,
  newStamps,
  rankSteps,
  ranksNote,
  recordLine,
  stampName,
  stampRings,
  thisWeekText,
  weekSquares,
} from "./record.ts";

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

const week = (practiceDays: number, away = false) => ({
  start: "2026-12-21",
  practiceDays,
  goal: 3,
  away,
});

const tracks: NamedTrack[] = [
  { id: "dsa", title: "Data structures", chapters: [] },
  {
    id: "design",
    title: "System design",
    chapters: [{ skills: [{ id: "hashing", name: "Consistent hashing" }] }],
  },
];

const at = "2026-11-03T15:00:00.000Z";

/** Words that would make a quiet reset read as a loss */
const LOSS = /\b(lost|lose|broke|broken|missed your|streak|failed)\b/i;

describe("record copy", () => {
  it("counts days and the goal in words", () => {
    expect(daysOnRecordText(1)).toBe("1 day on record");
    expect(daysOnRecordText(23)).toBe("23 days on record");
    expect(goalText(1)).toBe("Goal: 1 day a week");
    expect(goalText(3)).toBe("Goal: 3 days a week");
  });

  it.each([
    [
      "a new person",
      record({ daysOnRecord: 0, bestRun: 0 }),
      "Your record starts with your first checked work.",
    ],
    [
      "an ended run",
      record({ daysOnRecord: 0 }),
      "Best run: 41 days. A new run starts with your next practice day.",
    ],
    [
      "an Away week",
      record({ thisWeek: week(0, true) }),
      "Best run: 41 days. This week is Away, so it counts neither way.",
    ],
    [
      "a run going on",
      record(),
      "Best run: 41 days. Rest days inside your goal never end a run.",
    ],
  ])(
    "says what the record means for %s, with no loss message",
    (_, given, line) => {
      expect(recordLine(given)).toBe(line);
      expect(recordLine(given)).not.toMatch(LOSS);
    },
  );

  it("draws this week as squares, except in an Away week", () => {
    expect(weekSquares(week(2))).toEqual({ filled: 2, total: 3 });
    expect(weekSquares(week(5))).toEqual({ filled: 5, total: 5 });
    expect(weekSquares(week(0, true))).toBeNull();
    expect(thisWeekText(week(2))).toBe("2 of 3 days");
    expect(thisWeekText(week(5))).toBe("5 days");
    expect(thisWeekText(week(0, true))).toBe("Away");
  });

  it("fills the marks scale against the person's own average, up to full", () => {
    const marks = (thisWeek: number, average: number) => ({
      weeks: [],
      thisWeek,
      average,
    });
    expect(marksPercent(marks(36, 45))).toBe(80);
    expect(marksPercent(marks(90, 45))).toBe(100);
    expect(marksPercent(marks(12, 0))).toBe(0);
    expect(marksNote(marks(0, 0))).toContain("Once you have a few weeks");
    expect(marksNote(marks(3, 4.4))).toBe(
      "The scale compares this week with your 8-week average of 4.4 marks.",
    );
    expect(marksEarnedText(1)).toBe("+1 mark");
    expect(marksEarnedText(5)).toBe("+5 marks");
  });

  it("names each Away week state", () => {
    expect(awayLine(record())).toBe(
      "2 left this quarter. An Away week never ends a run.",
    );
    expect(awayLine(record({ awayWeeksLeft: 0 }))).toBe(
      "None left this quarter. An Away week never ends a run.",
    );
    expect(
      awayLine(record({ thisWeek: week(0, true), awayWeeksLeft: 1 })),
    ).toBe("This week is Away. 1 left this quarter.");
  });
});

describe("rank copy", () => {
  it("fills one step for Draft up to four for Signed off", () => {
    expect(rankSteps("draft")).toBe(1);
    expect(rankSteps("checked")).toBe(2);
    expect(rankSteps("approved")).toBe(3);
    expect(rankSteps("signed-off")).toBe(4);
  });

  it("names every track due a recheck, with an Oxford comma", () => {
    const row = (name: string, rank: "checked" | "approved", due: boolean) => ({
      trackId: name,
      name,
      rank,
      recheckDue: due,
    });
    expect(ranksNote([row("DSA", "approved", false)])).toBe(
      "Ranks come from skill levels. A rank never drops.",
    );
    expect(
      ranksNote([
        row("DSA", "approved", true),
        row("Design", "checked", true),
        row("Practical", "checked", true),
      ]),
    ).toBe(
      "Some DSA skills fell below Approved, Design skills fell below Checked, and Practical skills fell below Checked. Review them to clear the rechecks. The rank never drops.",
    );
  });
});

describe("stamp copy", () => {
  it.each([
    [{ kind: "first-entry", earnedAt: at }, "First entry"],
    [{ kind: "first-mock-loop", earnedAt: at }, "First mock loop"],
    [
      { kind: "retained", trackId: "design", skillId: "hashing", earnedAt: at },
      "Consistent hashing retained",
    ],
    [
      { kind: "rank", trackId: "design", rank: "signed-off", earnedAt: at },
      "System design track signed off",
    ],
    [{ kind: "on-record", weeks: 52, earnedAt: at }, "On record for 52 weeks"],
    [{ kind: "back-on-record", earnedAt: at }, "Back on record"],
  ] as [Stamp, string][])("names %j as %s", (stamp, name) => {
    expect(stampName(stamp, tracks)).toBe(name);
  });

  it("letters the rings with the milestone and what it was earned on", () => {
    expect(
      stampRings(
        { kind: "rank", trackId: "dsa", rank: "approved", earnedAt: at },
        tracks,
      ),
    ).toEqual({ top: "Approved", bottom: "DSA track" });
    expect(
      stampRings({ kind: "on-record", weeks: 12, earnedAt: at }, tracks),
    ).toEqual({
      top: "On record",
      bottom: "twelve weeks",
    });
  });

  it("finds the stamps a save added", () => {
    const entry: Stamp = { kind: "first-entry", earnedAt: at };
    const rank: Stamp = {
      kind: "rank",
      trackId: "dsa",
      rank: "checked",
      earnedAt: at,
    };
    expect(newStamps([entry], [rank, entry])).toEqual([rank]);
    expect(newStamps([entry, rank], [rank, entry])).toEqual([]);
  });
});
