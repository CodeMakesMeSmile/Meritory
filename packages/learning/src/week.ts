import { DAY_STARTS_AT_HOUR, recallDayStart } from "./day.ts";
import { recallDate } from "./interview.ts";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** When the learner's week began: Monday at the start of their recall day */
export function weekStart(
  now: Date,
  timeZone: string,
  startHour = DAY_STARTS_AT_HOUR,
): Date {
  const today = recallDayStart(now, timeZone, startHour);
  const [year = 0, month = 0, day = 0] = recallDate(now, timeZone, startHour)
    .split("-")
    .map(Number);
  // 0 for Monday through 6 for Sunday
  const sinceMonday =
    (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
  if (sinceMonday === 0) return today;
  // Noon on Monday sits inside that day, even across a clock change
  return recallDayStart(
    new Date(today.getTime() - sinceMonday * DAY + 12 * HOUR),
    timeZone,
    startHour,
  );
}
