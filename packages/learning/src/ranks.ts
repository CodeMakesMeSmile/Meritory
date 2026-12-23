import type { SkillLevel } from "./skills.ts";

/** Track ranks, lowest first */
export const RANKS = ["draft", "checked", "approved", "signed-off"] as const;

export type Rank = (typeof RANKS)[number];

export interface TrackRank {
  rank: Rank;
  /** Skills fell below the rank's bar, which stays until they're back */
  recheckDue: boolean;
}

const order = (rank: Rank) => RANKS.indexOf(rank);

/** The ranks below this one, which a raise to it may replace */
export const ranksBelow = (rank: Rank): Rank[] => RANKS.slice(0, order(rank));

/** At least the share, counted in whole skills so 50% and 80% are exact */
const atLeast = (count: number, total: number, percent: number) =>
  count * 100 >= total * percent;

/** The highest bar a track's skill levels meet */
export function rankFor(levels: readonly SkillLevel[]): Rank {
  const total = levels.length;
  // A track with no skills has nothing to check yet
  if (total === 0) return "draft";
  const count = (...of: SkillLevel[]) =>
    levels.filter((level) => of.includes(level)).length;
  const retained = count("retained");
  const independent = count("independent");
  if (atLeast(retained, total, 80) && retained + independent === total) {
    return "signed-off";
  }
  if (atLeast(retained + independent, total, 50) && count("unseen") === 0) {
    return "approved";
  }
  if (atLeast(total - count("unseen"), total, 50)) return "checked";
  return "draft";
}

/** The rank to show, which never drops below the highest one reached */
export function trackRank(current: Rank, highest: Rank | null): TrackRank {
  const reached = highest ?? "draft";
  return order(current) >= order(reached)
    ? { rank: current, recheckDue: false }
    : { rank: reached, recheckDue: true };
}
