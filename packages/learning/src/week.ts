import { DAY_STARTS_AT_HOUR, earlierDayStart, recallDay } from "./day.ts";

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
