import { describe, expect, it } from "vitest";
import {
  afterRecall,
  checkAgain,
  checkExercise,
  firstRecall,
  isKnowledgeGap,
} from "./mistakes.ts";

describe("isKnowledgeGap", () => {
  it("leaves out running out of time and freezing", () => {
    for (const cause of [
      "unknown-approach",
      "wrong-invariant",
      "code-bug",
      "missed-edge-case",
      "unsure-language",
      "cant-explain",
    ]) {
      expect(isKnowledgeGap(cause), cause).toBe(true);
    }
    for (const cause of ["out-of-time", "froze", null, undefined]) {
      expect(isKnowledgeGap(cause), String(cause)).toBe(false);
    }
  });
});

describe("a mistake's days", () => {
  it("comes back on days 1, 3, and 7 when every step is on time", () => {
    const first = firstRecall("2026-12-02");
    expect(first).toEqual({ step: "recall-1", dueOn: "2026-12-03" });
    const second = afterRecall("recall-1", first.dueOn);
    expect(second).toEqual({ step: "recall-2", dueOn: "2026-12-05" });
    expect(afterRecall("recall-2", second.dueOn)).toEqual({
      step: "check",
      dueOn: "2026-12-09",
    });
  });

  it("dates each step from the day the one before was done", () => {
    // Recall 1 was due on December 3 and done a week late
    expect(afterRecall("recall-1", "2026-12-10").dueOn).toBe("2026-12-12");
  });

  it("crosses months, years, and leap days", () => {
    expect(firstRecall("2026-12-31").dueOn).toBe("2027-01-01");
    expect(afterRecall("recall-1", "2028-02-27").dueOn).toBe("2028-02-29");
    expect(afterRecall("recall-2", "2028-02-27").dueOn).toBe("2028-03-02");
  });

  it("asks the check again 3 days later", () => {
    expect(checkAgain("2026-12-09")).toEqual({
      step: "check",
      dueOn: "2026-12-12",
    });
  });
});

describe("checkExercise", () => {
  const missed = { id: "missed", sibling: "sibling", related: ["a", "b"] };
  const solved = (...ids: string[]) => new Set(ids);

  it("tries the sibling, then others on the skill, then the same one again", () => {
    expect(checkExercise(missed, solved())).toBe("sibling");
    expect(checkExercise(missed, solved("sibling"))).toBe("a");
    expect(checkExercise(missed, solved("sibling", "a"))).toBe("b");
    expect(checkExercise(missed, solved("sibling", "a", "b"))).toBe("missed");
  });

  it("gives nothing once all of them are solved", () => {
    expect(
      checkExercise(missed, solved("sibling", "a", "b", "missed")),
    ).toBeNull();
  });

  it("works without a sibling or others on the skill", () => {
    const alone = { id: "missed", sibling: null, related: [] };
    expect(checkExercise(alone, solved())).toBe("missed");
    expect(checkExercise(alone, solved("missed"))).toBeNull();
  });

  it("leaves one that's checking another mistake until last", () => {
    expect(checkExercise(missed, solved(), solved("sibling"))).toBe("a");
    expect(
      checkExercise(missed, solved("a", "b", "missed"), solved("sibling")),
    ).toBe("sibling");
  });
});
