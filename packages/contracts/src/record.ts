import Type, { type Static } from "typebox";
import { CheckDate, Nullable } from "./practice.ts";

const Goal = Type.Integer({ minimum: 1, maximum: 7 });

/** A day of the week, for the goal reminder */
export const Weekday = Type.Union([
  Type.Literal("monday"),
  Type.Literal("tuesday"),
  Type.Literal("wednesday"),
  Type.Literal("thursday"),
  Type.Literal("friday"),
  Type.Literal("saturday"),
  Type.Literal("sunday"),
]);
export type Weekday = Static<typeof Weekday>;

/** Practice days on record, by the learner's own weeks and calendar */
export const RecordResponse = Type.Object(
  {
    /** Practice days in the current run */
    daysOnRecord: Type.Integer({ minimum: 0 }),
    /** The longest run so far, the current one included */
    bestRun: Type.Integer({ minimum: 0 }),
    /** This week's goal */
    goal: Goal,
    /** The goal from next week on, when it was changed this week */
    nextGoal: Nullable(Goal),
    thisWeek: Type.Object(
      {
        /** The Monday the week is named for */
        start: CheckDate,
        practiceDays: Type.Integer({ minimum: 0, maximum: 7 }),
        goal: Goal,
        away: Type.Boolean(),
        /** Whether today is already one of the practice days, so a client doesn't draw it twice */
        todayCounts: Type.Optional(Type.Boolean()),
      },
      { additionalProperties: false },
    ),
    /** Away weeks still free in this week's calendar quarter */
    awayWeeksLeft: Type.Integer({ minimum: 0 }),
    /** This week and later ones taken as Away weeks, soonest first */
    awayWeeks: Type.Array(CheckDate),
    /** Whether last week's summary goes by email each Monday */
    weeklySummary: Type.Boolean(),
    /** The day a goal reminder may go, or null when it's off */
    reminderDay: Nullable(Weekday),
  },
  { $id: "RecordResponse", additionalProperties: false },
);
export type RecordResponse = Static<typeof RecordResponse>;

export const PracticeGoalBody = Type.Object(
  { goal: Goal },
  { additionalProperties: false },
);
export type PracticeGoalBody = Static<typeof PracticeGoalBody>;

/** Turns the Monday summary or the goal reminder on or off */
export const PracticeEmailsBody = Type.Object(
  {
    weeklySummary: Type.Optional(Type.Boolean()),
    reminderDay: Type.Optional(Nullable(Weekday)),
  },
  { additionalProperties: false, minProperties: 1 },
);
export type PracticeEmailsBody = Static<typeof PracticeEmailsBody>;

export const AwayWeekBody = Type.Object(
  {
    /** The Monday of the week, on the learner's calendar */
    week: Type.String({ format: "date", maxLength: 10 }),
  },
  { additionalProperties: false },
);
export type AwayWeekBody = Static<typeof AwayWeekBody>;

export const RECORD_ERRORS = {
  notMonday: "away_week_not_monday",
  passed: "away_week_passed",
  tooFar: "away_week_too_far",
  quarterFull: "away_weeks_used",
} as const;
