import { DAY_STARTS_AT_HOUR, earlierDayStart, recallDay } from "./day.ts";
import { addDays } from "./interview.ts";

/** When the learner's week began: Monday at the start of their recall day */
export function weekStart(
  now: Date,
  timeZone: string,
  startHour = DAY_STARTS_AT_HOUR,
): Date {
  const { start, date } = recallDay(now, timeZone, startHour);
  // 0 for Monday through 6 for Sunday
  const sinceMonday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  if (sinceMonday === 0) return start;
  return earlierDayStart(start, sinceMonday, timeZone, startHour);
}

export interface LearnerWeek {
  /** The Monday it's named for, as YYYY-MM-DD */
  date: string;
  /** Monday at the start of the learner's day */
  start: Date;
}

/** This week and the ones before it, oldest first */
export function recentWeeks(
  now: Date,
  count: number,
  timeZone: string,
  startHour = DAY_STARTS_AT_HOUR,
): LearnerWeek[] {
  const current = weekStart(now, timeZone, startHour);
  const { date } = recallDay(current, timeZone, startHour);
  return Array.from({ length: count }, (_, i) => {
    const back = count - 1 - i;
    return {
      date: addDays(date, -7 * back),
      start:
        back === 0
          ? current
          : earlierDayStart(current, 7 * back, timeZone, startHour),
    };
  });
}
