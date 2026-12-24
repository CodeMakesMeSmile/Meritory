import {
  DAY_STARTS_AT_HOUR,
  dayReader,
  dayStartOn,
  earlierDayStart,
  recallDay,
} from "./day.ts";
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

/** What a learner's days run by: their time zone and the hour each day starts */
export interface LearnerClock {
  timeZone: string;
  startHour: number;
}

/** A week judged by the clock in effect when it began */
export interface ClockWeek extends LearnerWeek {
  /** Where the next week starts */
  end: Date;
  clock: LearnerClock;
}

const WEEK_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The Monday of the week holding this YYYY-MM-DD date */
export function mondayOf(date: string): string {
  const sinceMonday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(date, -sinceMonday);
}

/**
 * The weeks from the one holding `from` through the one holding `now`, oldest first.
 * Each starts where the last one ended and runs to the next Monday's day start
 * by the clock in effect at its own start, so a move never splits or repeats time.
 */
export function clockWeeks(
  from: Date,
  now: Date,
  clockAt: (time: Date) => LearnerClock,
): ClockWeek[] {
  const first = clockAt(from);
  let date = mondayOf(recallDay(from, first.timeZone, first.startHour).date);
  let start = dayStartOn(date, first.timeZone, first.startHour);
  const weeks: ClockWeek[] = [];
  for (;;) {
    const clock = clockAt(start);
    const next = addDays(date, WEEK_DAYS);
    const end = new Date(
      Math.max(
        dayStartOn(next, clock.timeZone, clock.startHour).getTime(),
        // A week always moves on, whatever a clock reads
        start.getTime() + DAY_MS,
      ),
    );
    weeks.push({ date, start, end, clock });
    if (end.getTime() > now.getTime()) return weeks;
    date = next;
    start = end;
  }
}

/**
 * How many recall days in each week hold at least one of these times, which
 * must be oldest first. A day past either end of a week after a move counts as
 * the nearest day inside it, so a week never has more than 7.
 */
export function weekPracticeDays(
  weeks: readonly ClockWeek[],
  times: readonly Date[],
): number[] {
  let i = 0;
  return weeks.map((week) => {
    while (i < times.length && (times[i] as Date) < week.start) i++;
    const dayOf = dayReader(week.clock.timeZone, week.clock.startHour);
    const last = addDays(week.date, WEEK_DAYS - 1);
    const days = new Set<string>();
    for (; i < times.length && (times[i] as Date) < week.end; i++) {
      const day = dayOf(times[i] as Date);
      if (day < week.date) days.add(week.date);
      else if (day > last) days.add(last);
      else days.add(day);
    }
    return days.size;
  });
}
