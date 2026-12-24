import { emptyRecord, recordText } from "@meritory/contracts";
import { describe, expect, it } from "vitest";
import {
  factDay,
  metLine,
  readRecord,
  reviewChecks,
  scoringGaps,
} from "./decision-record.ts";

const criterion = (id: string, name: string) => ({
  id,
  name,
  scoredBy: "self" as const,
  levels: [
    `${name}: level 1`,
    `${name}: level 2`,
    `${name}: level 3`,
    `${name}: level 4`,
  ],
});

const CRITERIA = [
  criterion("limits", "The limits are named"),
  criterion("jobs-first", "The jobs come before the tool"),
  criterion("already-there", "What is already there was tried"),
  criterion("pick-fits", "The pick does every job"),
  criterion("downsides", "The downsides are written down"),
  criterion("upkeep", "Upkeep is counted"),
];

describe("reading a draft's record", () => {
  it("gives an empty record for an empty or unreadable draft", () => {
    expect(readRecord("")).toEqual(emptyRecord());
    expect(readRecord("An old free-text answer")).toEqual(emptyRecord());
  });

  it("gives back a saved record", () => {
    const record = { ...emptyRecord(), decision: "We will wait." };
    expect(readRecord(recordText(record))).toEqual(record);
  });
});

describe("the review's checks", () => {
  it.each(CRITERIA.map((c) => c.id))(
    "shows %s as Fix below level 3 and Met from level 3, with that level's sentence",
    (id) => {
      const name = CRITERIA.find((c) => c.id === id)?.name;
      for (const [level, met] of [
        [1, false],
        [2, false],
        [3, true],
        [4, true],
      ] as const) {
        expect(reviewChecks(CRITERIA, { [id]: level })).toEqual([
          { id, name, met, level, reason: `${name}: level ${level}` },
        ]);
      }
    },
  );

  it("keeps the rubric's order and counts what's met", () => {
    const checks = reviewChecks(CRITERIA, {
      upkeep: 2,
      limits: 4,
      "jobs-first": 3,
      "already-there": 1,
      "pick-fits": 3,
      downsides: 4,
    });
    expect(checks.map((check) => check.id)).toEqual(CRITERIA.map((c) => c.id));
    expect(metLine(checks)).toBe("4 of 6 met");
  });

  it("marks a pick that misses an access pattern as Fix, whatever else is met", () => {
    const scores = Object.fromEntries(CRITERIA.map((c) => [c.id, 4]));
    const checks = reviewChecks(CRITERIA, {
      ...scores,
      "pick-fits": 1,
    });
    expect(checks.find((c) => c.id === "pick-fits")).toMatchObject({
      met: false,
      reason: "The pick does every job: level 1",
    });
    expect(metLine(checks)).toBe("5 of 6 met");
  });

  it("leaves out a check that isn't scored yet, or scored off the scale", () => {
    expect(reviewChecks(CRITERIA, { limits: 3, downsides: 7 })).toEqual([
      expect.objectContaining({ id: "limits" }),
    ]);
  });
});

describe("what stops scoring", () => {
  const patterns = [{ id: "lend-a-tool" }, { id: "overdue-list" }];

  it("lists the record's gaps", () => {
    expect(scoringGaps(emptyRecord(), patterns).map((gap) => gap.kind)).toEqual(
      ["options", "pick", "part", "part", "part"],
    );
  });

  it("adds a gap when the saved text would be too long", () => {
    const quotes = '"'.repeat(2000);
    const record = {
      ...emptyRecord(),
      decision: quotes,
      consequences: quotes,
      revisit: quotes,
      options: emptyRecord().options.map((option) => ({
        ...option,
        cells: Object.fromEntries(
          [
            "lend-a-tool",
            "overdue-list",
            "who-knows-it",
            "monthly-cost",
            "new-things",
          ].map((row) => [row, '"'.repeat(300)]),
        ),
      })),
    };
    expect(scoringGaps(record, patterns).at(-1)).toEqual({ kind: "long" });
  });
});

describe("factDay", () => {
  it("writes the day the same in every time zone", () => {
    expect(factDay("2026-11-02")).toBe("Nov 2, 2026");
    expect(factDay("2026-12-31")).toBe("Dec 31, 2026");
  });
});
