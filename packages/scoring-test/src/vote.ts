import type { CallRecord } from "./run.ts";

/** What an option says about each point of one sample, or null where it can't be told */
export type Marks = Record<string, boolean | null>;

/** One way of scoring: a model with one run, or with several runs that vote */
export type Option = { name: string; runs: number };

/** The first run alone, then every run voting, which share the same calls */
export function optionsFor(runs: number): Option[] {
  const one = { name: "1 run", runs: 1 };
  return runs === 1 ? [one] : [one, { name: `${runs} runs that vote`, runs }];
}

/**
 * A sample's marks from the first `runs` runs. A point is met when most runs
 * say so, and not met when most say it isn't. A failed run says nothing, so a
 * point it could still swing stays null rather than being guessed.
 */
export function votedMarks(
  pointIds: readonly string[],
  calls: readonly CallRecord[],
  runs: number,
): Marks {
  const needed = Math.floor(runs / 2) + 1;
  const counted = calls.filter((call) => call.run <= runs && call.marks);
  const marks: Marks = {};
  for (const id of pointIds) {
    const said = counted.map(
      (call) => call.marks?.find((mark) => mark.id === id)?.met,
    );
    const met = said.filter((value) => value === true).length;
    const notMet = said.filter((value) => value === false).length;
    marks[id] = met >= needed ? true : notMet >= needed ? false : null;
  }
  return marks;
}

/** How many points are met, or null when any point can't be told */
export function total(marks: Marks | undefined): number | null {
  if (!marks) return null;
  const values = Object.values(marks);
  if (values.length === 0 || values.includes(null)) return null;
  return values.filter(Boolean).length;
}
