import { LEVELS, REQUIRED_LEVEL } from "./levels.ts";

/** The parts of a rubric its pass rule reads */
export interface ScoredRubric {
  criteria: readonly { id: string; name: string; scoredBy: string }[];
  pass: { total: number; lowest: number };
}

export type Scores = Record<string, number>;

export interface Result {
  total: number;
  max: number;
  passed: boolean;
  /** Criteria under the rubric's lowest level, or required ones under 3 */
  short: { id: string; name: string; needs: number }[];
  /** True when the total alone is under the pass mark */
  totalShort: boolean;
}

/** Self-scored criteria only, since tests score the rest */
export function selfCriteria<R extends ScoredRubric>(
  rubric: R,
): R["criteria"][number][] {
  return rubric.criteria.filter((criterion) => criterion.scoredBy === "self");
}

/** The parts of a checked run its tests level reads */
export interface CheckedRun {
  status: "pass" | "fail" | "error";
  passed: number;
  total: number;
}

/**
 * The level tests give a run, from the rubric's wording: every case passes,
 * one or two fail, at least half pass, or fewer pass or the code doesn't run
 */
export function testsLevel(run: CheckedRun | undefined): number {
  if (!run || run.status === "error" || run.total === 0) return 1;
  const failed = run.total - run.passed;
  if (failed === 0) return 4;
  if (failed <= 2) return 3;
  return run.passed * 2 >= run.total ? 2 : 1;
}

/** Levels for the criteria tests score, all from the same run */
export function testScores(rubric: ScoredRubric, run: CheckedRun | undefined) {
  const level = testsLevel(run);
  return Object.fromEntries(
    rubric.criteria
      .filter((criterion) => criterion.scoredBy === "tests")
      .map((criterion) => [criterion.id, level]),
  );
}

/** Applies the rubric's pass rule and the exercise's required criteria to every criterion */
export function scoreResult(
  rubric: ScoredRubric,
  requires: readonly string[],
  scores: Scores,
): Result {
  const { criteria } = rubric;
  const total = criteria.reduce((sum, c) => sum + (scores[c.id] ?? 0), 0);
  const short = criteria.flatMap((criterion) => {
    const score = scores[criterion.id] ?? 0;
    const needs = requires.includes(criterion.id)
      ? Math.max(REQUIRED_LEVEL, rubric.pass.lowest)
      : rubric.pass.lowest;
    return score < needs
      ? [{ id: criterion.id, name: criterion.name, needs }]
      : [];
  });
  const totalShort = total < rubric.pass.total;
  return {
    total,
    max: criteria.length * LEVELS,
    passed: !totalShort && short.length === 0,
    short,
    totalShort,
  };
}
