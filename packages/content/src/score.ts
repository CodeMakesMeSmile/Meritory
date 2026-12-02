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

/** Applies the rubric's pass rule and the exercise's required criteria */
export function scoreResult(
  rubric: ScoredRubric,
  requires: readonly string[],
  scores: Scores,
): Result {
  const criteria = selfCriteria(rubric);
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
