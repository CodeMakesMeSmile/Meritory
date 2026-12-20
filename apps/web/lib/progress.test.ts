import type { ProgressResponse, TrackProgress } from "@meritory/contracts";
import { describe, expect, it } from "vitest";
import type { Track } from "./content";
import {
  dueLine,
  evidenceLine,
  missedLine,
  practiceRows,
  recalledPercent,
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
