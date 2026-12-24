import { describe, expect, it } from "vitest";
import { addDays } from "./interview.ts";
import type { DatedWeek, JudgedWeek } from "./record.ts";
import {
  BACK_ON_RECORD_GAP,
  backOnRecordWeeks,
  firstEntryStamp,
  rankStamps,
  recordStamps,
  retainedStamp,
  runWeeks,
} from "./stamps.ts";

const at = (iso: string) => new Date(iso);

const week = (practiceDays: number, over: Partial<JudgedWeek> = {}) => ({
  practiceDays,
  goal: 3,
  away: false,
  finished: true,
  ...over,
});
const current = (practiceDays: number) =>
  week(practiceDays, { finished: false });

/** Kept weeks, each meeting the goal of 3 */
const kept = (count: number) => Array.from({ length: count }, () => week(3));
/** Weeks with no practice */
const empty = (count: number) => Array.from({ length: count }, () => week(0));

/** Dates the weeks from Monday 2026-01-05, a week apart in UTC */
function dated(weeks: JudgedWeek[]): DatedWeek[] {
  return weeks.map((judged, i) => {
    const date = addDays("2026-01-05", 7 * i);
    return {
      ...judged,
      date,
      start: at(`${date}T09:00:00Z`),
      end: at(`${addDays(date, 7)}T09:00:00Z`),
    };
  });
}

describe("runWeeks", () => {
  it("counts from the run's first week through this one", () => {
    expect(runWeeks([week(1), week(3), current(0)])).toBe(3);
  });

  it("counts Away weeks inside the run, since the run lasted through them", () => {
    expect(runWeeks([week(3), week(0, { away: true }), current(1)])).toBe(3);
  });

  it("starts again after a run ends", () => {
    expect(runWeeks([...kept(5), week(1), week(0), current(2)])).toBe(1);
  });

  it("gives 0 with no run", () => {
    expect(runWeeks([current(0)])).toBe(0);
    expect(runWeeks([week(3), week(0), current(0)])).toBe(0);
  });
});

describe("backOnRecordWeeks", () => {
  it("finds the first kept week after a gap of 4 weeks", () => {
    const weeks = [...kept(2), ...empty(4), week(3), week(3), current(0)];
    expect(backOnRecordWeeks(weeks)).toEqual([weeks[6]]);
    expect(BACK_ON_RECORD_GAP).toBe(4);
  });

  it("needs the whole gap", () => {
    expect(backOnRecordWeeks([...kept(2), ...empty(3), week(3)])).toEqual([]);
  });

  it("counts weeks with practice that missed the goal as part of the gap", () => {
    const weeks = [week(3), week(1), week(2), week(0), week(1), week(4)];
    expect(backOnRecordWeeks(weeks)).toEqual([weeks[5]]);
  });

  it("needs the return week to meet its goal", () => {
    const weeks = [week(3), ...empty(4), week(1), week(3)];
    expect(backOnRecordWeeks(weeks)).toEqual([weeks[6]]);
  });

  it("waits until the return week is finished", () => {
    expect(backOnRecordWeeks([week(3), ...empty(4), current(5)])).toEqual([]);
  });

  it("counts Away weeks neither way", () => {
    const away = week(0, { away: true });
    // Away weeks don't add to the gap
    expect(
      backOnRecordWeeks([week(3), ...empty(3), away, away, week(3)]),
    ).toEqual([]);
    // Nor do they end one
    const weeks = [week(3), ...empty(2), away, ...empty(2), week(3)];
    expect(backOnRecordWeeks(weeks)).toEqual([weeks[6]]);
  });

  it("finds every return, once each", () => {
    const weeks = [
      ...kept(1),
      ...empty(4),
      week(3),
      week(3),
      ...empty(6),
      week(3),
      current(0),
    ];
    expect(backOnRecordWeeks(weeks)).toEqual([weeks[5], weeks[13]]);
  });

  it("never counts the weeks before the first practice", () => {
    expect(backOnRecordWeeks([week(3), week(3), current(0)])).toEqual([]);
  });
});

describe("recordStamps", () => {
  it("earns nothing before a run is 12 weeks long", () => {
    expect(recordStamps(dated([...kept(10), current(1)]))).toEqual([]);
  });

  it("stamps 12 weeks on record at the start of the run's 12th week", () => {
    const weeks = dated([...kept(11), current(1)]);
    expect(recordStamps(weeks)).toEqual([
      {
        kind: "on-record",
        key: "12",
        weeks: 12,
        earnedAt: weeks[11]?.start,
      },
    ]);
  });

  it("dates each length by the week the run reached it", () => {
    const weeks = dated([...empty(2), ...kept(52), current(0)]);
    expect(recordStamps(weeks)).toEqual([
      { kind: "on-record", key: "12", weeks: 12, earnedAt: weeks[13]?.start },
      { kind: "on-record", key: "52", weeks: 52, earnedAt: weeks[53]?.start },
    ]);
  });

  it("gives nothing for a run that ended", () => {
    expect(recordStamps(dated([...kept(20), week(0), current(0)]))).toEqual([]);
  });

  it("stamps Back on record keyed by its week and dated by the week's end", () => {
    const weeks = dated([...kept(2), ...empty(4), week(3), current(1)]);
    expect(recordStamps(weeks)).toEqual([
      {
        kind: "back-on-record",
        key: "2026-02-16",
        earnedAt: at("2026-02-23T09:00:00Z"),
      },
    ]);
  });

  it("gives each return its own key", () => {
    const weeks = dated([
      week(3),
      ...empty(4),
      week(3),
      ...empty(4),
      week(3),
      current(0),
    ]);
    expect(recordStamps(weeks).map((stamp) => stamp.key)).toEqual([
      "2026-02-09",
      "2026-03-16",
    ]);
  });
});

describe("rankStamps", () => {
  const NOW = at("2026-12-23T17:00:00Z");

  it("stamps Checked alone", () => {
    expect(rankStamps("dsa", "checked", NOW)).toEqual([
      {
        kind: "rank",
        key: "dsa/checked",
        trackId: "dsa",
        rank: "checked",
        earnedAt: NOW,
      },
    ]);
  });

  it("stamps each step a jump passed, with the same time", () => {
    expect(
      rankStamps("dsa", "signed-off", NOW).map(({ key, earnedAt }) => ({
        key,
        earnedAt,
      })),
    ).toEqual([
      { key: "dsa/checked", earnedAt: NOW },
      { key: "dsa/approved", earnedAt: NOW },
      { key: "dsa/signed-off", earnedAt: NOW },
    ]);
  });

  it("never stamps Draft", () => {
    expect(rankStamps("dsa", "draft", NOW)).toEqual([]);
  });
});

describe("one-off stamps", () => {
  const NOW = at("2026-12-23T17:00:00Z");

  it("keys Retained by its track and skill", () => {
    expect(retainedStamp("dsa", "two-pointers", NOW)).toEqual({
      kind: "retained",
      key: "dsa/two-pointers",
      trackId: "dsa",
      skillId: "two-pointers",
      earnedAt: NOW,
    });
  });

  it("keys First entry once", () => {
    expect(firstEntryStamp(NOW)).toEqual({
      kind: "first-entry",
      key: "first",
      earnedAt: NOW,
    });
  });
});
