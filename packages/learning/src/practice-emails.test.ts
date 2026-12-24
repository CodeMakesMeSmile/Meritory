import { describe, expect, it } from "vitest";
import {
  PRACTICE_EMAILS_OFF,
  type PracticeEmailInput,
  type PracticeEmails,
  REMINDER_AFTER_HOURS,
  reminderDue,
  summaryDue,
} from "./practice-emails.ts";

const at = (iso: string) => new Date(iso);
// Toronto is 5 hours behind UTC in December, so a 4 a.m. day start is 09:00 UTC
const SETTINGS = { timeZone: "America/Toronto", startHour: 4, goal: 3 };
const noon = (date: string) => at(`${date}T17:00:00Z`);
const LAST_WEEK = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"];

const input = (
  emails: Partial<PracticeEmails>,
  over: Partial<PracticeEmailInput> = {},
): PracticeEmailInput => ({
  practiceTimes: [...LAST_WEEK, "2026-12-22"].map(noon),
  past: [],
  current: SETTINGS,
  awayWeeks: [],
  emails: { ...PRACTICE_EMAILS_OFF, ...emails },
  sent: { summary: null, reminder: null },
  now: at("2026-12-21T15:00:00Z"),
  ...over,
});

const SUMMARY_ON = { weeklySummary: true };

describe("practice emails", () => {
  it("are both off by default", () => {
    expect(PRACTICE_EMAILS_OFF).toEqual({
      weeklySummary: false,
      reminderDay: null,
    });
    for (const now of [
      at("2026-12-21T15:00:00Z"),
      at("2026-12-24T23:30:00Z"),
      at("2026-12-27T23:30:00Z"),
    ]) {
      expect(summaryDue(input({}, { now }))).toBeNull();
      expect(reminderDue(input({}, { now, practiceTimes: [] }))).toBeNull();
    }
  });
});

describe("summaryDue", () => {
  it("sums up last week on Monday after the day starts", () => {
    expect(summaryDue(input(SUMMARY_ON))).toEqual({
      week: "2026-12-14",
      start: at("2026-12-14T09:00:00Z"),
      end: at("2026-12-21T09:00:00Z"),
      practiceDays: 4,
      goal: 3,
    });
  });

  it("waits for Monday's day start, and isn't sent later in the week", () => {
    for (const now of [
      at("2026-12-21T08:59:00Z"),
      at("2026-12-22T09:00:00Z"),
      at("2026-12-25T15:00:00Z"),
    ]) {
      expect(summaryDue(input(SUMMARY_ON, { now }))).toBeNull();
    }
    expect(
      summaryDue(input(SUMMARY_ON, { now: at("2026-12-22T08:59:00Z") })),
    ).not.toBeNull();
  });

  it("goes once a week", () => {
    const sent = { summary: "2026-12-14", reminder: null };
    expect(summaryDue(input(SUMMARY_ON, { sent }))).toBeNull();
    // The next Monday sums up the next week
    expect(
      summaryDue(input(SUMMARY_ON, { sent, now: at("2026-12-28T15:00:00Z") })),
    ).toMatchObject({ week: "2026-12-21", practiceDays: 1 });
  });

  it("sends nothing about an Away week", () => {
    expect(
      summaryDue(input(SUMMARY_ON, { awayWeeks: ["2026-12-14"] })),
    ).toBeNull();
    // Only the week being summed up counts
    expect(
      summaryDue(input(SUMMARY_ON, { awayWeeks: ["2026-12-21"] })),
    ).not.toBeNull();
  });

  it("uses the goal last week began with", () => {
    const past = [{ ...SETTINGS, goal: 5, until: at("2026-12-18T00:00:00Z") }];
    expect(summaryDue(input(SUMMARY_ON, { past }))).toMatchObject({ goal: 5 });
  });

  it("sums up an empty week too", () => {
    expect(summaryDue(input(SUMMARY_ON, { practiceTimes: [] }))).toMatchObject({
      practiceDays: 0,
      goal: 3,
    });
  });

  it("follows the learner's own time zone and day start", () => {
    const tokyo = { timeZone: "Asia/Tokyo", startHour: 6, goal: 3 };
    // Monday 06:00 in Tokyo is Sunday 21:00 UTC
    expect(
      summaryDue(
        input(SUMMARY_ON, { current: tokyo, now: at("2026-12-20T20:59:00Z") }),
      ),
    ).toBeNull();
    expect(
      summaryDue(
        input(SUMMARY_ON, { current: tokyo, now: at("2026-12-20T21:00:00Z") }),
      ),
    ).toMatchObject({ week: "2026-12-14" });
  });
});

describe("reminderDue", () => {
  const THURSDAY = { reminderDay: "thursday" } as const;
  // Thursday 2026-12-24 starts at 09:00 UTC, so the reminder goes from 23:00 UTC
  const EVENING = at("2026-12-24T23:30:00Z");

  it("says what's left on the chosen day, in the evening", () => {
    expect(REMINDER_AFTER_HOURS).toBe(14);
    expect(reminderDue(input(THURSDAY, { now: EVENING }))).toEqual({
      week: "2026-12-21",
      practiceDays: 1,
      goal: 3,
      left: 2,
    });
  });

  it("goes only on the chosen day, from its set hour", () => {
    for (const now of [
      at("2026-12-24T22:59:00Z"),
      at("2026-12-25T09:00:00Z"),
      at("2026-12-23T23:30:00Z"),
    ]) {
      expect(reminderDue(input(THURSDAY, { now }))).toBeNull();
    }
    expect(
      reminderDue(input(THURSDAY, { now: at("2026-12-25T08:59:00Z") })),
    ).not.toBeNull();
  });

  it("is skipped once the goal is met", () => {
    const practiceTimes = ["2026-12-21", "2026-12-22", "2026-12-23"].map(noon);
    expect(
      reminderDue(input(THURSDAY, { now: EVENING, practiceTimes })),
    ).toBeNull();
    const more = [...practiceTimes, noon("2026-12-24")];
    expect(
      reminderDue(input(THURSDAY, { now: EVENING, practiceTimes: more })),
    ).toBeNull();
  });

  it("sends nothing in an Away week", () => {
    expect(
      reminderDue(input(THURSDAY, { now: EVENING, awayWeeks: ["2026-12-21"] })),
    ).toBeNull();
  });

  it("goes once a week", () => {
    const sent = { summary: null, reminder: "2026-12-21" };
    expect(reminderDue(input(THURSDAY, { now: EVENING, sent }))).toBeNull();
    expect(
      reminderDue(input(THURSDAY, { now: at("2026-12-31T23:30:00Z"), sent })),
    ).toMatchObject({ week: "2026-12-28", left: 3 });
  });

  it("stays quiet when the days left can't reach the goal", () => {
    const sunday = { reminderDay: "sunday" } as const;
    const now = at("2026-12-27T23:30:00Z");
    // 1 practice day, 2 to go, and only Sunday left
    expect(reminderDue(input(sunday, { now }))).toBeNull();
    const two = ["2026-12-22", "2026-12-23"].map(noon);
    expect(
      reminderDue(input(sunday, { now, practiceTimes: two })),
    ).toMatchObject({ left: 1 });
    // Today already counts, so it can't add another day
    const today = [...two.slice(1), noon("2026-12-27")];
    expect(
      reminderDue(input(sunday, { now, practiceTimes: today })),
    ).toBeNull();
  });

  it("uses this week's goal, not one waiting for next week", () => {
    const past = [{ ...SETTINGS, goal: 2, until: at("2026-12-23T00:00:00Z") }];
    expect(reminderDue(input(THURSDAY, { now: EVENING, past }))).toMatchObject({
      goal: 2,
      left: 1,
    });
  });
});
