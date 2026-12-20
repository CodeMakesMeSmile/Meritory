import type { ProgressResponse, TrackProgress } from "@meritory/contracts";
import { plural } from "@meritory/recall-client";
import { type Track, trackLabel } from "./content";

type Recall = ProgressResponse["recall"];

/** The share recalled, rounded down so it never claims the target early */
export function recalledPercent({ answered, recalled }: Recall): number {
  return answered === 0 ? 0 : Math.floor((recalled * 100) / answered);
}

/** The answers behind the share, and the rule they follow */
export function evidenceLine({ answered }: Recall): string {
  return `From ${plural(answered, "answer")}. Only your first answer to a card each day counts.`;
}

export function dueLine({ dueToday }: Recall): string {
  return dueToday === 0
    ? "No cards due today"
    : `${plural(dueToday, "card")} due today`;
}

export function missedLine({ missedThisWeek }: Recall): string {
  return `${missedThisWeek === 0 ? "None" : missedThisWeek} missed this week`;
}

const SCORED_BY: Record<TrackProgress["scoredBy"], string> = {
  tests: "Tests",
  self: "You",
  both: "Tests and you",
};

/** The practice columns after the track's name, in order */
export const PRACTICE_COLUMNS = [
  "Exercises passed",
  "Transfer checks",
  "Scored by",
] as const;

export interface PracticeRow {
  id: string;
  name: string;
  /** One value for each of the practice columns */
  values: string[];
}

const passes = ({ finished, passed }: TrackProgress["exercises"]) =>
  finished === 0 ? "None yet" : `${passed} of ${finished}`;

/** A row for each track with something finished */
export function practiceRows(
  tracks: Track[],
  results: TrackProgress[],
): PracticeRow[] {
  return results.flatMap((result) => {
    const track = tracks.find(({ id }) => id === result.trackId);
    if (!track) return [];
    return [
      {
        id: track.id,
        name: trackLabel(track),
        values: [
          passes(result.exercises),
          passes(result.transferChecks),
          SCORED_BY[result.scoredBy],
        ],
      },
    ];
  });
}
