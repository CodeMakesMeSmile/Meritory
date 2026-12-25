import { ID_PATTERN } from "@meritory/content";
import Type, { type Static } from "typebox";

const UUID = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";

const ContentId = Type.String({ pattern: ID_PATTERN, maxLength: 80 });
// Also allows a leap second or a zone suffix that Date can't read, so routes check the parsed time
const Time = Type.String({ format: "date-time" });
const Count = Type.Integer({ minimum: 0 });

export const RecallRating = Type.Union([
  Type.Literal("again"),
  Type.Literal("hard"),
  Type.Literal("good"),
  Type.Literal("easy"),
]);
export type RecallRating = Static<typeof RecallRating>;

export const ChapterParams = Type.Object({
  trackId: ContentId,
  chapterId: ContentId,
});
export type ChapterParams = Static<typeof ChapterParams>;

export const StartChapterResponse = Type.Object(
  { added: Count },
  { $id: "StartChapterResponse" },
);
export type StartChapterResponse = Static<typeof StartChapterResponse>;

export const RecallDueResponse = Type.Object(
  {
    /** New cards still allowed before 4 a.m. local time */
    newLeftToday: Count,
    /** The learner's new cards a day */
    newCardsPerDay: Count,
    /** Due cards past today's reviews cap, which come first tomorrow */
    waiting: Count,
    /** The learner's reviews cap, or null for none */
    reviewsPerDay: Type.Union([Count, Type.Null()]),
    /** Reviews still allowed today, or null with no cap */
    reviewsLeftToday: Type.Union([Count, Type.Null()]),
    /** Cards that come due during tomorrow's recall day */
    dueTomorrow: Count,
    /** Due cards that were already due before today's recall day began */
    overdue: Count,
    /** When today's recall day began, which is 23 or 25 hours before its end when the clocks change */
    dayStartedAt: Type.Optional(Time),
    /** When today's recall day ends, at 4 a.m. local time */
    dayEndsAt: Time,
    chapters: Type.Array(
      Type.Object({
        trackId: Type.String(),
        chapterId: Type.String(),
        due: Count,
        new: Count,
        /** New cards today's allowance still covers, counted in the order a sitting serves them */
        offered: Count,
        /** Cards that have left their learning steps */
        learned: Count,
        /** Every card the chapter has */
        total: Count,
      }),
    ),
  },
  { $id: "RecallDueResponse" },
);
export type RecallDueResponse = Static<typeof RecallDueResponse>;

/** The track company cards are stored under, with the job as the chapter and the fact as the card */
export const COMPANY_TRACK = "job-company";

/** A company card's words, which come from the learner's job rather than the lessons */
export const CompanyCardText = Type.Object({
  company: Type.String(),
  question: Type.String(),
  answer: Type.String(),
  /** Null for the learner's own note */
  url: Type.Union([Type.String(), Type.Null()]),
  foundOn: Type.Union([Type.String(), Type.Null()]),
});
export type CompanyCardText = Static<typeof CompanyCardText>;

export const RecallSessionCard = Type.Object({
  trackId: Type.String(),
  chapterId: Type.String(),
  cardId: Type.String(),
  /** The bundle's current version, which may be newer than the one last shown */
  version: Type.Integer({ minimum: 1 }),
  isNew: Type.Boolean(),
  /** The latest rating was Missed, so the card is asked in other words */
  retry: Type.Boolean(),
  dueAt: Time,
  /** When each rating would bring the card back, for the rating buttons */
  next: Type.Object({ again: Time, hard: Time, good: Time, easy: Time }),
  /** Set only for a company card, when the session was asked for them */
  company: Type.Optional(CompanyCardText),
});
export type RecallSessionCard = Static<typeof RecallSessionCard>;

export const RecallSessionResponse = Type.Object(
  { newLeftToday: Count, cards: Type.Array(RecallSessionCard) },
  { $id: "RecallSessionResponse" },
);
export type RecallSessionResponse = Static<typeof RecallSessionResponse>;

export const RecordReviewBody = Type.Object(
  {
    /** A UUID the app makes, so a retry is stored once */
    id: Type.String({ pattern: UUID }),
    trackId: ContentId,
    chapterId: ContentId,
    cardId: ContentId,
    cardVersion: Type.Integer({ minimum: 1, maximum: 1_000_000 }),
    rating: RecallRating,
    answeredAt: Time,
    /** Time spent on the card, stored as at most 10 minutes */
    durationMs: Type.Optional(
      Type.Integer({ minimum: 0, maximum: 86_400_000 }),
    ),
  },
  { additionalProperties: false },
);
export type RecordReviewBody = Static<typeof RecordReviewBody>;

export const RecordReviewResponse = Type.Object(
  { id: Type.String(), dueAt: Time, undoUntil: Time },
  { $id: "RecordReviewResponse" },
);
export type RecordReviewResponse = Static<typeof RecordReviewResponse>;

export const ReviewParams = Type.Object({ id: Type.String({ pattern: UUID }) });
export type ReviewParams = Static<typeof ReviewParams>;

export const UndoReviewResponse = Type.Object(
  {
    trackId: Type.String(),
    chapterId: Type.String(),
    cardId: Type.String(),
    dueAt: Time,
  },
  { $id: "UndoReviewResponse" },
);
export type UndoReviewResponse = Static<typeof UndoReviewResponse>;

export const TimeZoneName = Type.String({
  maxLength: 64,
  pattern: "^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+){0,2}$",
  examples: ["America/Toronto"],
});

export const TimeZoneBody = Type.Object(
  { timeZone: TimeZoneName },
  { additionalProperties: false },
);
export type TimeZoneBody = Static<typeof TimeZoneBody>;

export const CalendarDate = Type.String({
  pattern: "^\\d{4}-\\d{2}-\\d{2}$",
  examples: ["2026-12-14"],
});

export const InterviewDateResponse = Type.Object(
  {
    date: Type.Union([CalendarDate, Type.Null()]),
    /** The first day of the higher recall target, when a date is set */
    startsOn: Type.Union([CalendarDate, Type.Null()]),
    status: Type.Union([
      Type.Literal("none"),
      Type.Literal("later"),
      Type.Literal("on"),
      Type.Literal("passed"),
    ]),
    /** The recall target used today */
    target: Type.Number(),
    /** The active job whose interview date is in use, or null for the date set in Settings */
    job: Type.Optional(
      Type.Union([
        Type.Object({
          id: Type.String(),
          title: Type.String(),
          company: Type.String(),
        }),
        Type.Null(),
      ]),
    ),
  },
  { $id: "InterviewDateResponse" },
);
export type InterviewDateResponse = Static<typeof InterviewDateResponse>;

/** Error codes the recall routes answer with */
export const RECALL_ERRORS = {
  /** The card left the lessons, or the answer is for a version the server doesn't have */
  cardGone: "recall_card_gone",
  /** The card's chapter was never started for this learner */
  notStarted: "recall_not_started",
  idReused: "review_id_reused",
  reviewUndone: "review_undone",
  notLatest: "not_latest_review",
  undoExpired: "undo_expired",
  unknownTimeZone: "unknown_time_zone",
} as const;
