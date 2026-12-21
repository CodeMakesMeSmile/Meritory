import { describe, expect, it } from "vitest";
import {
  afterRecall,
  type CardDay,
  cardMistake,
  checkAgain,
  checkExercise,
  firstAnswers,
  firstRecall,
  firstUnsolved,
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

describe("firstUnsolved", () => {
  it("skips solved ones and gaps, and leaves taken ones till last", () => {
    const solved = new Set(["a"]);
    expect(firstUnsolved([null, "a", "b", "c"], solved)).toBe("b");
    expect(firstUnsolved(["a", "b", "c"], solved, new Set(["b"]))).toBe("c");
    expect(firstUnsolved(["a", "b"], solved, new Set(["b"]))).toBe("b");
    expect(firstUnsolved(["a"], solved)).toBeNull();
    expect(firstUnsolved([], solved)).toBeNull();
  });
});

describe("firstAnswers", () => {
  it("keeps only the first answer on each day", () => {
    expect(
      firstAnswers([
        { day: "2026-12-01", recalled: false },
        { day: "2026-12-01", recalled: true },
        { day: "2026-12-02", recalled: true },
        { day: "2026-12-02", recalled: false },
      ]),
    ).toEqual([
      { day: "2026-12-01", recalled: false },
      { day: "2026-12-02", recalled: true },
    ]);
  });
});

describe("cardMistake", () => {
  /** One answer a day from December 1, missed where it says x */
  const days = (marks: string): CardDay[] =>
    [...marks].map((mark, i) => ({
      day: `2026-12-${String(i + 1).padStart(2, "0")}`,
      recalled: mark !== "x",
    }));

  it("waits for a third missed day, however far apart they are", () => {
    expect(cardMistake(days("xx"))).toBeNull();
    expect(cardMistake(days("x.x..."))).toBeNull();
    expect(cardMistake(days("x.x..x"))).toEqual({
      missedOn: "2026-12-06",
      step: "recall-1",
      recall1On: null,
      recall2On: null,
      dueFrom: "2026-12-07",
    });
  });

  it("takes the next two right days as Recall 1 and Recall 2, then the check 4 days on", () => {
    expect(cardMistake(days("xxx."))).toMatchObject({
      step: "recall-2",
      recall1On: "2026-12-04",
      dueFrom: "2026-12-05",
    });
    expect(cardMistake(days("xxx.."))).toEqual({
      missedOn: "2026-12-03",
      step: "check",
      recall1On: "2026-12-04",
      recall2On: "2026-12-05",
      dueFrom: "2026-12-09",
    });
  });

  it("waits for Recall 1 again after a miss between the recalls", () => {
    expect(cardMistake(days("xxx.x"))).toMatchObject({
      step: "recall-1",
      recall1On: null,
      dueFrom: "2026-12-06",
    });
    expect(cardMistake(days("xxxx"))).toMatchObject({
      missedOn: "2026-12-03",
      step: "recall-1",
      dueFrom: "2026-12-05",
    });
    expect(cardMistake(days("xxx.x.."))).toMatchObject({
      step: "check",
      recall1On: "2026-12-06",
      recall2On: "2026-12-07",
    });
  });

  it("leaves it to the check once both recalls are done", () => {
    expect(cardMistake(days("xxx..xxx"))).toMatchObject({
      step: "check",
      recall2On: "2026-12-05",
    });
  });
});
