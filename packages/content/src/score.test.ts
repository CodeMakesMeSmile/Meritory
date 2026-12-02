import { describe, expect, it } from "vitest";
import { scoreResult, testScores, testsLevel } from "./score.ts";

const coding = {
  criteria: [
    { id: "correctness", name: "Correctness", scoredBy: "tests" },
    { id: "approach", name: "Approach", scoredBy: "self" },
    { id: "code-quality", name: "Code quality", scoredBy: "self" },
    { id: "communication", name: "Communication", scoredBy: "self" },
  ],
  pass: { total: 12, lowest: 2 },
};

const run = (passed: number, total: number, status = "fail" as const) => ({
  status: passed === total ? ("pass" as const) : status,
  passed,
  total,
});

describe("testsLevel", () => {
  it("follows the rubric's wording", () => {
    expect(testsLevel(run(11, 11))).toBe(4);
    expect(testsLevel(run(10, 11))).toBe(3);
    expect(testsLevel(run(9, 11))).toBe(3);
    expect(testsLevel(run(8, 11))).toBe(2);
    expect(testsLevel(run(6, 12))).toBe(2);
    expect(testsLevel(run(5, 12))).toBe(1);
  });

  it("gives level 1 when the code doesn't run or there's no run", () => {
    expect(testsLevel({ status: "error", passed: 0, total: 0 })).toBe(1);
    expect(testsLevel({ status: "error", passed: 3, total: 4 })).toBe(1);
    expect(testsLevel(undefined)).toBe(1);
  });
});

describe("scoreResult with tests", () => {
  const self = { approach: 3, "code-quality": 4, communication: 3 };

  it("counts the tests level in the total, as the frames show", () => {
    const result = scoreResult(coding, ["correctness"], {
      ...self,
      ...testScores(coding, run(11, 11)),
    });
    expect(result).toMatchObject({ total: 14, max: 16, passed: true });
  });

  it("holds a required Correctness to level 3", () => {
    const result = scoreResult(coding, ["correctness"], {
      ...self,
      ...testScores(coding, run(8, 11)),
    });
    expect(result.total).toBe(12);
    expect(result.passed).toBe(false);
    expect(result.short).toEqual([
      { id: "correctness", name: "Correctness", needs: 3 },
    ]);
  });
});
