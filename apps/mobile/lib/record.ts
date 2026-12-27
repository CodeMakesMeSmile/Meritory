import type { RecordResponse } from "@meritory/contracts";
import {
  daysOnRecordText,
  goalText,
  RANK_NAMES,
  type RankRow,
  thisWeekText,
} from "@meritory/recall-client";

const days = (count: number) => `${count} ${count === 1 ? "day" : "days"}`;

const WEEK_DAYS = 7;

/**
 * This week's squares, with today's waiting square after the saved ones. A
 * week has 7 days, so a full one leaves no room for a waiting square, and
 * neither does a today the server already counts.
 */
export function weekWithPending(
  week: RecordResponse["thisWeek"],
  pending: boolean,
): { filled: number; pending: number; total: number } | null {
  if (week.away) return null;
  const filled = Math.min(week.practiceDays, WEEK_DAYS);
  const waiting = pending && !week.todayCounts && filled < WEEK_DAYS ? 1 : 0;
  return {
    filled,
    pending: waiting,
    total: Math.min(WEEK_DAYS, Math.max(week.goal, filled + waiting)),
  };
}

/** Today's line beside the squares, which never mentions a run that ended */
export function todayRecordLine(record: RecordResponse): string {
  const week = record.thisWeek.away
    ? "This week is Away."
    : `${thisWeekText(record.thisWeek)} this week.`;
  if (record.daysOnRecord > 0) {
    return `${week} ${daysOnRecordText(record.daysOnRecord)}.`;
  }
  if (record.bestRun > 0) return `${week} Best run ${days(record.bestRun)}.`;
  return week;
}

/** "41 days", or "None yet" before the first practice day */
export function bestRunText(bestRun: number): string {
  return bestRun > 0 ? days(bestRun) : "None yet";
}

/** The note under the record, with the goal and what keeps a run going */
export function recordNote(record: RecordResponse): string {
  const goal = `${goalText(record.goal)}.`;
  if (record.thisWeek.away) {
    return `${goal} This week is Away, so it counts neither way.`;
  }
  if (record.bestRun === 0) {
    return `${goal} Your record starts with your first checked work.`;
  }
  if (record.daysOnRecord === 0) {
    return `${goal} A new run starts with your next practice day.`;
  }
  return `${goal} Rest days inside your goal never end a run.`;
}

/** What the goal row says under the choice, once a change waits for Monday */
export function goalHint(record: RecordResponse): string | null {
  if (record.nextGoal === null || record.nextGoal === record.goal) return null;
  return `This week's goal stays at ${days(record.goal)}. ${days(record.nextGoal)} a week starts next Monday.`;
}

/** What marking this week away uses up, said before it's done */
export function awayAsk(left: number, practiceDays = 0): string {
  const uses =
    left === 1
      ? "It's your last Away week this quarter"
      : `It uses 1 of the ${left} Away weeks you have left this quarter`;
  // Days already practised this week stop counting too, so the ask says so
  const done =
    practiceDays === 0
      ? ""
      : ` Your ${practiceDays === 1 ? "practice day" : `${practiceDays} practice days`} from this week won't count either.`;
  return `This week will count neither way on your record.${done} ${uses}, and it can't be taken back.`;
}

/** A rank row read out in one go, since its squares are drawn */
export function rankSpoken(row: RankRow): string {
  const rank = `${row.name}: ${RANK_NAMES[row.rank]}`;
  return row.recheckDue ? `${rank}, recheck due` : rank;
}
