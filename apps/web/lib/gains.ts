import type { Stamp } from "@meritory/contracts";
import { newStamps } from "@meritory/recall-client";
import { readMarks, readStamps } from "./record-api";

/** This week's marks and every stamp, read just before and just after a save */
export interface Standing {
  /** The Monday the marks' week is named for */
  week: string;
  marks: number;
  stamps: Stamp[];
}

/** What one save earned, where unknown marks are left out rather than guessed */
export interface Gains {
  marks: number | null;
  stamps: Stamp[];
}

export const NO_GAINS: Gains = { marks: null, stamps: [] };

export async function readStanding(): Promise<Standing | null> {
  const [marks, stamps] = await Promise.all([readMarks(), readStamps()]);
  if (!marks.ok || !stamps.ok) return null;
  const week = marks.data.weeks.at(-1)?.start ?? "";
  return { week, marks: marks.data.thisWeek, stamps: stamps.data.stamps };
}

/**
 * The marks and stamps that came between two reads. A new week starts the
 * count again, so then everything in it is from the save.
 */
export function gainsBetween(
  before: Standing | null,
  after: Standing | null,
): Gains {
  if (!before || !after) return NO_GAINS;
  const marks =
    after.week === before.week
      ? Math.max(0, after.marks - before.marks)
      : after.marks;
  return { marks, stamps: newStamps(before.stamps, after.stamps) };
}
