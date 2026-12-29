import type { WeekHoursResponse } from "@meritory/contracts";

/** "6 h 40 min", "40 min", or "2 h" for whole minutes */
export function hoursText(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/** Each part rounded down to whole minutes, with a total that adds up */
export function weekMinutes(hours: WeekHoursResponse) {
  const practice = Math.floor(hours.practiceSeconds / 60);
  const recall = Math.floor(hours.recallSeconds / 60);
  const seconds = hours.practiceSeconds + hours.recallSeconds;
  // Two parts under a minute can still make a whole one
  const total = practice + recall || Math.floor(seconds / 60);
  return { practice, recall, total, underMinute: seconds > 0 && total === 0 };
}
