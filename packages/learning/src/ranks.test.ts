import { describe, expect, it } from "vitest";
import { rankFor, ranksBelow, trackRank } from "./ranks.ts";
import type { SkillLevel } from "./skills.ts";

/** Skills at each level, in that order */
const levels = (counts: Partial<Record<SkillLevel, number>>): SkillLevel[] =>
  (["unseen", "learning", "independent", "retained"] as const).flatMap(
    (level) => Array<SkillLevel>(counts[level] ?? 0).fill(level),
  );

describe("rankFor", () => {
  it("keeps a track with no skills at Draft", () => {
    expect(rankFor([])).toBe("draft");
  });

  it("starts every track at Draft", () => {
    expect(rankFor(levels({ unseen: 4 }))).toBe("draft");
  });

  describe("Checked", () => {
    it("needs exactly half the skills at Learning or higher", () => {
      expect(rankFor(levels({ unseen: 2, learning: 2 }))).toBe("checked");
    });

    it("stays at Draft just under half", () => {
      expect(rankFor(levels({ unseen: 3, learning: 2 }))).toBe("draft");
    });

    it("counts Independent and Retained skills toward Learning or higher", () => {
      expect(rankFor(levels({ unseen: 2, independent: 1, retained: 1 }))).toBe(
        "checked",
      );
    });
  });

  describe("Approved", () => {
    it("needs exactly half at Independent or higher, and none Unseen", () => {
      expect(rankFor(levels({ learning: 2, independent: 2 }))).toBe("approved");
      expect(rankFor(levels({ learning: 2, retained: 2 }))).toBe("approved");
    });

    it("stays at Checked just under half", () => {
      expect(rankFor(levels({ learning: 3, independent: 2 }))).toBe("checked");
    });

    it("stays at Checked while any skill is Unseen", () => {
      expect(rankFor(levels({ unseen: 1, independent: 9 }))).toBe("checked");
    });
  });

  describe("Signed off", () => {
    it("needs exactly 80% Retained and the rest Independent", () => {
      expect(rankFor(levels({ independent: 1, retained: 4 }))).toBe(
        "signed-off",
      );
      expect(rankFor(levels({ retained: 5 }))).toBe("signed-off");
    });

    it("stays at Approved just under 80%", () => {
      expect(rankFor(levels({ independent: 4, retained: 16 }))).toBe(
        "signed-off",
      );
      // 15 of 19 is about 79%
      expect(rankFor(levels({ independent: 4, retained: 15 }))).toBe(
        "approved",
      );
    });

    it("stays at Approved when a skill that isn't Retained is Learning", () => {
      expect(rankFor(levels({ learning: 1, retained: 9 }))).toBe("approved");
    });

    it("stays below Signed off when a skill is Unseen", () => {
      expect(rankFor(levels({ unseen: 1, retained: 9 }))).toBe("checked");
    });
  });
});

describe("trackRank", () => {
  it("shows Draft before any rank is reached", () => {
    expect(trackRank("draft", null)).toEqual({
      rank: "draft",
      recheckDue: false,
    });
  });

  it("shows the current rank once it reaches the highest one", () => {
    expect(trackRank("approved", "checked")).toEqual({
      rank: "approved",
      recheckDue: false,
    });
    expect(trackRank("checked", "checked")).toEqual({
      rank: "checked",
      recheckDue: false,
    });
  });

  it("keeps the highest rank and flags a recheck when skills fall below its bar", () => {
    expect(trackRank("checked", "signed-off")).toEqual({
      rank: "signed-off",
      recheckDue: true,
    });
    expect(trackRank("draft", "checked")).toEqual({
      rank: "checked",
      recheckDue: true,
    });
  });

  it("flags a recheck when curriculum adds skills to a track", () => {
    const before = rankFor(levels({ learning: 2, independent: 2 }));
    expect(before).toBe("approved");
    // Two new skills start Unseen, so the track no longer meets Approved
    const after = rankFor(levels({ unseen: 2, learning: 2, independent: 2 }));
    expect(trackRank(after, before)).toEqual({
      rank: "approved",
      recheckDue: true,
    });
    // Back above the bar once the new skills are worked on
    const back = rankFor(levels({ learning: 3, independent: 3 }));
    expect(trackRank(back, before)).toEqual({
      rank: "approved",
      recheckDue: false,
    });
  });
});

describe("ranksBelow", () => {
  it("lists the lower ranks, lowest first", () => {
    expect(ranksBelow("draft")).toEqual([]);
    expect(ranksBelow("approved")).toEqual(["draft", "checked"]);
  });
});
