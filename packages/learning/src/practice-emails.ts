import { dayStartOn, nextRecallDayStart } from "./day.ts";
import { addDays } from "./interview.ts";
import {
  type PastRecordSettings,
  type RecordSettings,
  settingsReader,
} from "./record.ts";
import { type ClockWeek, clockWeeks, weekPracticeDays } from "./week.ts";

export const WEEKDAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

export type Weekday = (typeof WEEKDAYS)[number];

/** The Monday summary and the goal reminder, both off until the learner turns them on */
export interface PracticeEmails {
  weeklySummary: boolean;
  /** The day a reminder may go, or null when it's off */
  reminderDay: Weekday | null;
}

export const PRACTICE_EMAILS_OFF: PracticeEmails = {
  weeklySummary: false,
  reminderDay: null,
};

/** A reminder goes this long after the chosen day starts, so there's still time to practice */
export const REMINDER_AFTER_HOURS = 14;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export interface PracticeEmailInput {
  /** Recall day times with a mark, oldest first. Only the last two weeks matter. */
  practiceTimes: readonly Date[];
  past: readonly PastRecordSettings[];
  current: RecordSettings;
  /** Mondays the learner took as Away weeks */
  awayWeeks: readonly string[];
  emails: PracticeEmails;
  /** The Monday of the week each email last went for */
  sent: { summary: string | null; reminder: string | null };
  now: Date;
}

/** Last week, for the Monday summary */
export interface SummaryDue {
  week: string;
  start: Date;
  end: Date;
  practiceDays: number;
  goal: number;
}

/** What's left of this week's goal, for the reminder */
export interface ReminderDue {
  week: string;
  practiceDays: number;
  goal: number;
  left: number;
}

interface RecentWeeks {
  thisWeek: ClockWeek;
  lastWeek: ClockWeek;
  days: { thisWeek: number; lastWeek: number };
  goalOf: (week: ClockWeek) => number;
}

function recentWeeks(input: PracticeEmailInput): RecentWeeks | null {
  const settingsAt = settingsReader(input.past, input.current);
  // 8 days back always lands in last week or the one before it
  const from = new Date(input.now.getTime() - 8 * DAY);
  const weeks = clockWeeks(from, input.now, settingsAt);
  const days = weekPracticeDays(weeks, input.practiceTimes);
  const thisWeek = weeks.at(-1);
  const lastWeek = weeks.at(-2);
  if (!thisWeek || !lastWeek) return null;
  return {
    thisWeek,
    lastWeek,
    days: { thisWeek: days.at(-1) ?? 0, lastWeek: days.at(-2) ?? 0 },
    goalOf: (week) => settingsAt(week.start).goal,
  };
}

const sentFor = (sent: string | null, week: string) =>
  sent !== null && sent >= week;

/**
 * The Monday summary is due on the first recall day of the week, once a week,
 * unless last week was an Away week
 */
export function summaryDue(input: PracticeEmailInput): SummaryDue | null {
  if (!input.emails.weeklySummary) return null;
  const weeks = recentWeeks(input);
  if (!weeks) return null;
  const { thisWeek, lastWeek } = weeks;
  const mondayEnds = nextRecallDayStart(
    thisWeek.start,
    thisWeek.clock.timeZone,
    thisWeek.clock.startHour,
  );
  if (input.now.getTime() >= mondayEnds.getTime()) return null;
  if (sentFor(input.sent.summary, lastWeek.date)) return null;
  if (input.awayWeeks.includes(lastWeek.date)) return null;
  return {
    week: lastWeek.date,
    start: lastWeek.start,
    end: lastWeek.end,
    practiceDays: weeks.days.lastWeek,
    goal: weeks.goalOf(lastWeek),
  };
}

/**
 * The reminder is due on the chosen day, from a set hour after it starts, once
 * a week. It's skipped in an Away week, once the goal is met, and when too few
 * days are left to reach it.
 */
export function reminderDue(input: PracticeEmailInput): ReminderDue | null {
  const day = input.emails.reminderDay;
  if (day === null) return null;
  const weeks = recentWeeks(input);
  if (!weeks) return null;
  const { thisWeek } = weeks;
  if (sentFor(input.sent.reminder, thisWeek.date)) return null;
  if (input.awayWeeks.includes(thisWeek.date)) return null;

  const { timeZone, startHour } = input.current;
  const offset = WEEKDAYS.indexOf(day);
  const dayStart = dayStartOn(
    addDays(thisWeek.date, offset),
    timeZone,
    startHour,
  );
  const sendAt = dayStart.getTime() + REMINDER_AFTER_HOURS * HOUR;
  const dayEnds = nextRecallDayStart(dayStart, timeZone, startHour).getTime();
  const now = input.now.getTime();
  if (now < sendAt || now >= dayEnds) return null;

  const goal = weeks.goalOf(thisWeek);
  const practiceDays = weeks.days.thisWeek;
  const left = goal - practiceDays;
  if (left <= 0) return null;
  const practicedToday = input.practiceTimes.some(
    (time) => time.getTime() >= dayStart.getTime() && time.getTime() < dayEnds,
  );
  // Today and the days after it, less today when it already counts
  const open = WEEKDAYS.length - offset - (practicedToday ? 1 : 0);
  if (left > open) return null;
  return { week: thisWeek.date, practiceDays, goal, left };
}
