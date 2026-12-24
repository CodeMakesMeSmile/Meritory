import type { Stamp } from "@meritory/contracts";
import { describe, expect, it } from "vitest";
import { gainsBetween, NO_GAINS, type Standing } from "./gains";

const entry: Stamp = {
  kind: "first-entry",
  earnedAt: "2026-11-03T15:00:00.000Z",
};
const rank: Stamp = {
  kind: "rank",
  trackId: "dsa",
  rank: "checked",
  earnedAt: "2026-11-03T15:00:00.000Z",
};

const standing = (change: Partial<Standing> = {}): Standing => ({
  week: "2026-11-02",
  marks: 10,
  stamps: [],
  ...change,
});

describe("gains between two reads", () => {
  it("counts the marks and stamps that came with the save", () => {
    expect(
      gainsBetween(
        standing({ stamps: [entry] }),
        standing({ marks: 15, stamps: [rank, entry] }),
      ),
    ).toEqual({ marks: 5, stamps: [rank] });
  });

  it("counts every mark of a week that started between the reads", () => {
    expect(
      gainsBetween(standing(), standing({ week: "2026-11-09", marks: 5 })),
    ).toEqual({ marks: 5, stamps: [] });
  });

  it("never shows fewer than no marks", () => {
    expect(gainsBetween(standing(), standing({ marks: 8 })).marks).toBe(0);
  });

  it("claims nothing when either read failed", () => {
    expect(gainsBetween(null, standing({ marks: 15 }))).toEqual(NO_GAINS);
    expect(gainsBetween(standing(), null)).toEqual(NO_GAINS);
  });
});
