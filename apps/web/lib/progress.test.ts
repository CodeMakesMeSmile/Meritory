import type {
  ProgressResponse,
  RehearsalResult,
  TrackProgress,
} from "@meritory/contracts";
import { describe, expect, it } from "vitest";
import type { Track } from "./content";
import {
  dueLine,
  evidenceLine,
  missedLine,
  practiceRows,
  recalledPercent,
  rehearsalRows,
} from "./progress";

const recall = (
  change: Partial<ProgressResponse["recall"]> = {},
): ProgressResponse["recall"] => ({
  answered: 46,
  recalled: 37,
  missedThisWeek: 5,
  dueToday: 14,
  target: 90,
  ...change,
});

describe("recall lines", () => {
  it.each([
    [46, 37, 80],
    [0, 0, 0],
    // Just short of 90% and of 100%, so neither is claimed
    [1000, 899, 89],
    [1000, 999, 99],
    [3, 3, 100],
    // A plain division gives 28.999999999999996
    [100, 29, 29],
  ])("of %i answers with %i recalled is %i%%", (answered, recalled, share) => {
    expect(recalledPercent(recall({ answered, recalled }))).toBe(share);
  });

  it("words each count for none, one, and many", () => {
    expect(evidenceLine(recall())).toBe(
      "From 46 answers. Only your first answer to a card each day counts.",
    );
    expect(evidenceLine(recall({ answered: 1 }))).toContain("From 1 answer.");
    expect(dueLine(recall())).toBe("14 cards due today");
    expect(dueLine(recall({ dueToday: 1 }))).toBe("1 card due today");
    expect(dueLine(recall({ dueToday: 0 }))).toBe("No cards due today");
    expect(missedLine(recall())).toBe("5 missed this week");
    expect(missedLine(recall({ missedThisWeek: 0 }))).toBe(
      "None missed this week",
    );
  });
});

describe("practiceRows", () => {
  const tracks = [
    { id: "dsa", title: "Data structures and algorithms" },
    { id: "system-design", title: "System design" },
  ] as Track[];
  const result = (
    trackId: string,
    change: Partial<TrackProgress> = {},
  ): TrackProgress => ({
    trackId,
    exercises: { finished: 14, passed: 9 },
    transferChecks: { finished: 3, passed: 2 },
    scoredBy: "tests",
    ...change,
  });

  it("gives a row to each track with results, in the order given", () => {
    expect(
      practiceRows(tracks, [
        result("dsa"),
        result("system-design", {
          exercises: { finished: 2, passed: 0 },
          transferChecks: { finished: 0, passed: 0 },
          scoredBy: "self",
        }),
      ]),
    ).toEqual([
      { id: "dsa", name: "DSA", values: ["9 of 14", "2 of 3", "Tests"] },
      {
        id: "system-design",
        name: "System design",
        values: ["0 of 2", "None yet", "You"],
      },
    ]);
  });

  it("names both when tests and the learner scored a track", () => {
    const [row] = practiceRows(tracks, [result("dsa", { scoredBy: "both" })]);
    expect(row?.values[2]).toBe("Tests and you");
  });

  it("skips a track the content no longer has", () => {
    expect(practiceRows(tracks, [result("retired")])).toEqual([]);
  });
});

describe("rehearsalRows", () => {
  const tracks = [
    {
      id: "system-design",
      title: "System design",
      chapters: [
        {
          id: "webhooks",
          exercises: [
            { id: "webhook-service", title: "A webhook delivery service" },
          ],
        },
      ],
    },
  ] as unknown as Track[];
  const rehearsal = (
    change: Partial<RehearsalResult> = {},
  ): RehearsalResult => ({
    trackId: "system-design",
    chapterId: "webhooks",
    exerciseId: "webhook-service",
    finishedAt: "2026-12-15T15:50:00.000Z",
    passed: true,
    total: 7,
    max: 8,
    ranOut: false,
    secondsLeft: 360,
    ...change,
  });
  const rows = (...rehearsals: RehearsalResult[]) =>
    rehearsalRows(tracks, rehearsals, "America/Toronto");

  it("gives each rehearsal a row, in the order given", () => {
    expect(
      rows(
        rehearsal(),
        rehearsal({
          finishedAt: "2026-12-01T15:50:00.000Z",
          passed: false,
          total: 4,
          ranOut: true,
          secondsLeft: 0,
        }),
      ),
    ).toEqual([
      {
        id: "system-design/webhook-service/2026-12-15T15:50:00.000Z",
        title: "A webhook delivery service",
        date: "Dec 15",
        result: "Pass, 7 of 8",
        time: "Finished with 6 minutes left",
      },
      {
        id: "system-design/webhook-service/2026-12-01T15:50:00.000Z",
        title: "A webhook delivery service",
        date: "Dec 1",
        result: "Not a pass yet, 4 of 8",
        time: "Ran out of time",
      },
    ]);
  });

  it("dates a rehearsal on the learner's own day", () => {
    // 11:30 p.m. on December 14 in Toronto
    const late = rehearsal({ finishedAt: "2026-12-15T04:30:00.000Z" });
    expect(rows(late)[0]?.date).toBe("Dec 14");
    expect(rehearsalRows(tracks, [late], "Europe/London")[0]?.date).toBe(
      "Dec 15",
    );
  });

  it.each([
    [2700, "Finished with 45 minutes left"],
    [419, "Finished with 6 minutes left"],
    [119, "Finished with 1 minute left"],
    [60, "Finished with 1 minute left"],
    [59, "Finished with under a minute left"],
    [1, "Finished with under a minute left"],
  ])("with %i seconds left says %j", (secondsLeft, time) => {
    expect(rows(rehearsal({ secondsLeft }))[0]?.time).toBe(time);
  });

  it("says the rubric changed in place of a pass mark", () => {
    expect(rows(rehearsal({ passed: null }))[0]?.result).toBe(
      "Rubric changed since, 7 of 8",
    );
  });

  it("keeps a result whose exercise the lessons no longer have, without its title", () => {
    const gone = rows(
      rehearsal({ exerciseId: "retired" }),
      rehearsal({ chapterId: "retired" }),
      rehearsal({ trackId: "retired" }),
    );
    expect(gone.map(({ title }) => title)).toEqual([
      "An exercise that's no longer in your lessons",
      "An exercise that's no longer in your lessons",
      "An exercise that's no longer in your lessons",
    ]);
    expect(gone[0]?.result).toBe(rows(rehearsal())[0]?.result);
  });
});
