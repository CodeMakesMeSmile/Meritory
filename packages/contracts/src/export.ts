import Type, { type Static } from "typebox";
import { Nullable } from "./practice.ts";
import { CalendarDate as Day } from "./recall.ts";
import { Weekday } from "./record.ts";
import { LearnerSettingsValues } from "./settings.ts";

const Time = Type.String({ format: "date-time" });

const ExportedRun = Type.Object(
  {
    language: Type.String(),
    status: Type.String(),
    passed: Type.Integer(),
    total: Type.Integer(),
    tests: Type.Array(
      Type.Object(
        { name: Type.String(), status: Type.String() },
        { additionalProperties: false },
      ),
    ),
    code: Type.String(),
    durationMs: Type.Integer(),
    ranAt: Time,
  },
  { additionalProperties: false },
);

const ExportedDebrief = Type.Object(
  {
    total: Nullable(Type.Integer()),
    max: Nullable(Type.Integer()),
    passed: Nullable(Type.Boolean()),
    /** Rubric criterion to the level given, 1 to 4 */
    scores: Type.Record(Type.String(), Type.Integer()),
    cause: Nullable(Type.String()),
    lesson: Nullable(Type.String()),
    lookedUp: Nullable(Type.Boolean()),
    explained: Nullable(Type.Boolean()),
  },
  { additionalProperties: false },
);

const ExportedPracticeSession = Type.Object(
  {
    trackId: Type.String(),
    chapterId: Type.String(),
    exerciseId: Type.String(),
    exerciseVersion: Type.Integer(),
    kind: Type.String(),
    mode: Type.String(),
    mixed: Type.Boolean(),
    rubricId: Type.String(),
    rubricVersion: Type.Integer(),
    startedAt: Time,
    endsAt: Nullable(Time),
    lockedAt: Nullable(Time),
    finishedAt: Nullable(Time),
    activeSeconds: Nullable(Type.Integer()),
    firstPassSeconds: Nullable(Type.Integer()),
    answer: Nullable(Type.String()),
    runs: Type.Array(ExportedRun),
    /** Null until the session finishes */
    debrief: Nullable(ExportedDebrief),
  },
  { additionalProperties: false },
);

const ExportedMistake = Type.Object(
  {
    trackId: Type.String(),
    chapterId: Type.String(),
    exerciseId: Nullable(Type.String()),
    cardId: Nullable(Type.String()),
    round: Type.Integer(),
    step: Type.String(),
    missedOn: Day,
    dueOn: Day,
    closedAt: Nullable(Time),
    createdAt: Time,
    recalls: Type.Array(
      Type.Object(
        {
          round: Type.Integer(),
          step: Type.String(),
          recalled: Type.Boolean(),
          answeredOn: Day,
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);

const ExportedReview = Type.Object(
  {
    trackId: Type.String(),
    chapterId: Type.String(),
    cardId: Type.String(),
    cardVersion: Type.Integer(),
    /** 1 Again, 2 Hard, 3 Good, 4 Easy */
    rating: Type.Integer(),
    answeredAt: Time,
    durationMs: Nullable(Type.Integer()),
    /** Taken back with Undo */
    undone: Type.Boolean(),
  },
  { additionalProperties: false },
);

const ExportedMark = Type.Object(
  {
    reason: Type.String(),
    points: Type.Integer(),
    earnedAt: Time,
  },
  { additionalProperties: false },
);

const ExportedPracticeGoal = Type.Object(
  {
    /** Practice days a week, or null until the learner picks one */
    current: Nullable(Type.Integer()),
    /** The settings each earlier week was judged by, oldest first */
    history: Type.Array(
      Type.Object(
        {
          /** In effect until this moment */
          until: Time,
          timeZone: Type.String(),
          dayStartsAt: Type.Integer(),
          goal: Type.Integer(),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);

const ExportedAwayWeek = Type.Object(
  {
    /** The Monday the week is named for */
    week: Day,
    createdAt: Time,
  },
  { additionalProperties: false },
);

const ExportedRank = Type.Object(
  {
    trackId: Type.String(),
    rank: Type.String(),
    reachedAt: Time,
  },
  { additionalProperties: false },
);

const ExportedStamp = Type.Object(
  {
    kind: Type.String(),
    trackId: Nullable(Type.String()),
    skillId: Nullable(Type.String()),
    rank: Nullable(Type.String()),
    weeks: Nullable(Type.Integer()),
    earnedAt: Time,
  },
  { additionalProperties: false },
);

const ExportedJob = Type.Object(
  {
    title: Type.String(),
    company: Type.String(),
    interviewOn: Nullable(Day),
    posting: Type.String(),
    status: Type.String(),
    active: Type.Boolean(),
    createdAt: Time,
    confirmedAt: Nullable(Time),
    requirements: Type.Array(
      Type.Object(
        {
          quote: Type.String(),
          required: Type.Boolean(),
          trackId: Nullable(Type.String()),
          chapterId: Nullable(Type.String()),
          skillId: Nullable(Type.String()),
          /** Written by the learner rather than found in the posting */
          added: Type.Boolean(),
        },
        { additionalProperties: false },
      ),
    ),
    /** Skills asked for from this job, and where each stands */
    requests: Type.Array(
      Type.Object(
        {
          quote: Type.String(),
          status: Type.String(),
          requestedAt: Time,
        },
        { additionalProperties: false },
      ),
    ),
    /** The website the company was looked up from, if it was */
    companyWebsite: Type.Union([Type.String(), Type.Null()]),
    /** Facts found about the company, and the learner's own notes */
    companyFacts: Type.Array(
      Type.Object(
        {
          fact: Type.String(),
          quote: Type.Union([Type.String(), Type.Null()]),
          url: Type.Union([Type.String(), Type.Null()]),
          fromCompany: Type.Boolean(),
          foundOn: Type.Union([Type.String(), Type.Null()]),
          kept: Type.Boolean(),
          edited: Type.Boolean(),
          mine: Type.Boolean(),
          /** The question its recall card asks */
          question: Type.Union([Type.String(), Type.Null()]),
          inRecall: Type.Boolean(),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);

/** A copy of everything the learner made, in one file */
export const DataExportResponse = Type.Object(
  {
    exportedAt: Time,
    format: Type.Literal(1),
    account: Type.Object(
      { name: Type.String(), email: Type.String(), createdAt: Time },
      { additionalProperties: false },
    ),
    signInMethods: Type.Array(
      Type.Object(
        {
          method: Type.Union([
            Type.Literal("password"),
            Type.Literal("github"),
            Type.Literal("google"),
            Type.Literal("passkey"),
          ]),
          // Only a passkey has one
          name: Type.Optional(Type.String()),
          addedAt: Time,
        },
        { additionalProperties: false },
      ),
    ),
    // Each signed-in device, without the token that would let anyone use it
    signIns: Type.Array(
      Type.Object(
        {
          startedAt: Time,
          lastUsedAt: Time,
          endsAt: Time,
          ipAddress: Nullable(Type.String()),
          userAgent: Nullable(Type.String()),
        },
        { additionalProperties: false },
      ),
    ),
    settings: Type.Object(
      {
        ...LearnerSettingsValues.properties,
        timeZone: Type.String(),
        interviewDate: Nullable(Day),
      },
      { additionalProperties: false },
    ),
    practiceSessions: Type.Array(ExportedPracticeSession),
    mistakes: Type.Array(ExportedMistake),
    recallReviews: Type.Array(ExportedReview),
    jobs: Type.Array(ExportedJob),
    marks: Type.Array(ExportedMark),
    practiceGoal: ExportedPracticeGoal,
    awayWeeks: Type.Array(ExportedAwayWeek),
    ranks: Type.Array(ExportedRank),
    stamps: Type.Array(ExportedStamp),
    practiceEmails: Type.Object(
      { weeklySummary: Type.Boolean(), reminderDay: Nullable(Weekday) },
      { additionalProperties: false },
    ),
  },
  { $id: "DataExportResponse", additionalProperties: false },
);
export type DataExportResponse = Static<typeof DataExportResponse>;
