import type {
  ProgressResponse,
  RehearsalResult,
  TrackProgress,
} from "@meritory/contracts";
import { type Track, trackLabel } from "./content.ts";
import { plural } from "./home.ts";

type Recall = ProgressResponse["recall"];

/** The share recalled, rounded down so it never claims the target early */
export function recalledPercent({ answered, recalled }: Recall): number {
  return answered === 0 ? 0 : Math.floor((recalled * 100) / answered);
}

/** Said in place of the share while no review has counted */
export function noReviewsLine({ answeredAny }: Recall): string {
  return answeredAny
    ? "No reviews yet. New cards count here once they come back for review."
    : "No cards recalled in the last 30 days. Your results show here once you recall some.";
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

export interface RehearsalRow {
  id: string;
  title: string;
  date: string;
  result: string;
  time: string;
}

function resultText({ passed, total, max }: RehearsalResult): string {
  const score = `${total} of ${max}`;
  if (passed === null) return `Rubric changed since, ${score}`;
  return `${passed ? "Pass" : "Not a pass yet"}, ${score}`;
}

/** Whole minutes only, so the line never claims more time than was left */
function timeText({ ranOut, secondsLeft }: RehearsalResult): string {
  if (ranOut) return "Ran out of time";
  const minutes = Math.floor(secondsLeft / 60);
  return minutes === 0
    ? "Finished with under a minute left"
    : `Finished with ${plural(minutes, "minute")} left`;
}

/** Said in place of a title once an exercise has left the learner's lessons */
export const GONE_EXERCISE = "An exercise that's no longer in your lessons";

/** A row for each rehearsal, dated on the learner's own day */
export function rehearsalRows(
  tracks: Track[],
  rehearsals: RehearsalResult[],
  timeZone: string,
): RehearsalRow[] {
  const day = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone,
  });
  return rehearsals.flatMap((rehearsal) => {
    const { trackId, chapterId, exerciseId, finishedAt } = rehearsal;
    const exercise = tracks
      .find(({ id }) => id === trackId)
      ?.chapters.find(({ id }) => id === chapterId)
      ?.exercises.find(({ id }) => id === exerciseId);
    return [
      {
        id: `${trackId}/${exerciseId}/${finishedAt}`,
        // The result is still the learner's, so the row stays without its title
        title: exercise?.title ?? GONE_EXERCISE,
        date: day.format(new Date(finishedAt)),
        result: resultText(rehearsal),
        time: timeText(rehearsal),
      },
    ];
  });
}
