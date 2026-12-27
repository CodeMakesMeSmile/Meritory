import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// Sign-in tables, matching the fields Better Auth 1.7 expects

const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  // IANA name from the app, used to start each recall day at 4 a.m. local time
  timeZone: text("time_zone"),
  // Raises the recall target in the 4 weeks before it
  interviewDate: date("interview_date", { mode: "string" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    // Last time the password was typed again on this session, for "Confirm it's you"
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (table) => [index("sessions_user_id_idx").on(table.userId)],
);

export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
    }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("accounts_user_id_idx").on(table.userId),
    // Every provider sign-in looks the account up by these
    index("accounts_provider_idx").on(table.providerId, table.accountId),
  ],
);

// Sign-in with an unlinked provider stays refused until it's linked again from Account
export const unlinkedProviders = pgTable(
  "unlinked_providers",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    providerId: text("provider_id").notNull(),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.providerId] })],
);

// Passkeys, matching the fields Better Auth's passkey plugin expects
export const passkeys = pgTable(
  "passkeys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name"),
    publicKey: text("public_key").notNull(),
    credentialID: text("credential_id").notNull(),
    // Authenticators count up to 32 bits, one more than an integer holds
    counter: bigint("counter", { mode: "number" }).notNull(),
    deviceType: text("device_type").notNull(),
    backedUp: boolean("backed_up").notNull(),
    transports: text("transports"),
    aaguid: text("aaguid"),
    createdAt: createdAt(),
  },
  (table) => [
    index("passkeys_user_id_idx").on(table.userId),
    // Sign-in looks a passkey up by this alone, so two accounts can't share one
    uniqueIndex("passkeys_credential_id_idx").on(table.credentialID),
  ],
);

export const verifications = pgTable(
  "verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("verifications_identifier_idx").on(table.identifier)],
);

export const rateLimits = pgTable("rate_limits", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

// Recall progress, one row per card a user has started
export const recallCards = pgTable(
  "recall_cards",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    trackId: text("track_id").notNull(),
    chapterId: text("chapter_id").notNull(),
    cardId: text("card_id").notNull(),
    // Keeps new cards in the chapter's own order
    position: integer("position").notNull(),
    // The content version last shown, so a changed card keeps its schedule
    cardVersion: integer("card_version").notNull(),
    stability: doublePrecision("stability").notNull(),
    stabilityFast: doublePrecision("stability_fast").notNull(),
    difficulty: doublePrecision("difficulty").notNull(),
    state: smallint("state").notNull(),
    scheduleStatus: text("schedule_status").notNull(),
    reps: integer("reps").notNull(),
    lapses: integer("lapses").notNull(),
    scheduledDays: doublePrecision("scheduled_days").notNull(),
    learningStep: integer("learning_step").notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    lastReviewAt: timestamp("last_review_at", { withTimezone: true }),
    // Only this review can be undone
    lastReviewId: uuid("last_review_id"),
    schedulerVersion: text("scheduler_version").notNull(),
    // Missed days count from here, so answers from before card mistakes existed don't
    missesFrom: timestamp("misses_from", { withTimezone: true })
      .notNull()
      .defaultNow(),
    addedAt: timestamp("added_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({
      columns: [table.userId, table.trackId, table.chapterId, table.cardId],
    }),
    index("recall_cards_user_due_idx").on(table.userId, table.dueAt),
  ],
);

// Every review and undo, only ever added to
export const recallReviews = pgTable(
  "recall_reviews",
  {
    // Made by the app, so a retried request counts once
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    trackId: text("track_id").notNull(),
    chapterId: text("chapter_id").notNull(),
    cardId: text("card_id").notNull(),
    cardVersion: integer("card_version").notNull(),
    // 1 Again, 2 Hard, 3 Good, 4 Easy, and empty on an undo
    rating: smallint("rating"),
    // The card's FSRS state before the review: 0 new, 1 learning, 2 review, 3 relearning
    state: smallint("state"),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
    reviewTime: timestamp("review_time", { withTimezone: true }),
    // The card's previous review, so a reviews cap counts only cards from an earlier day
    lastReviewAt: timestamp("last_review_at", { withTimezone: true }),
    durationMs: integer("duration_ms"),
    dueAt: timestamp("due_at", { withTimezone: true }),
    // What ts-fsrs needs to put the card back
    revlog: jsonb("revlog"),
    recallTarget: doublePrecision("recall_target"),
    schedulerVersion: text("scheduler_version").notNull(),
    undoes: uuid("undoes").unique(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    foreignKey({ columns: [table.undoes], foreignColumns: [table.id] }),
    check(
      "recall_reviews_review_or_undo",
      sql`(${table.rating} is null) = (${table.undoes} is not null)`,
    ),
    index("recall_reviews_user_time_idx").on(table.userId, table.reviewTime),
    // One card's reviews, newest first, which an undo and the skill levels read
    index("recall_reviews_card_idx").on(
      table.userId,
      table.trackId,
      table.chapterId,
      table.cardId,
      table.acceptedAt,
    ),
  ],
);

// Study settings, one row per learner who changed any. An empty column means the suggested value.
export const learnerSettings = pgTable(
  "learner_settings",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    newCardsPerDay: smallint("new_cards_per_day"),
    // Track id to new cards a day, taken out of new_cards_per_day
    trackNewLimits: jsonb("track_new_limits").$type<Record<string, number>>(),
    // Empty is also the suggested value, which is no cap
    reviewsPerDay: smallint("reviews_per_day"),
    // Whole percents
    recallTarget: smallint("recall_target"),
    interviewTarget: smallint("interview_target"),
    interviewWeeks: smallint("interview_weeks"),
    dayStartsAt: smallint("day_starts_at"),
    followDeviceTimeZone: boolean("follow_device_time_zone"),
    designReviewMinutes: smallint("design_review_minutes"),
    classDesignMinutes: smallint("class_design_minutes"),
    storyAnswerMinutes: smallint("story_answer_minutes"),
    codeLanguage: text("code_language"),
    updatedAt: updatedAt(),
  },
  (table) => [
    check(
      "learner_settings_new_cards",
      sql`${table.newCardsPerDay} between 0 and 50`,
    ),
    check(
      "learner_settings_reviews",
      sql`${table.reviewsPerDay} between 50 and 500`,
    ),
    check(
      "learner_settings_recall_target",
      sql`${table.recallTarget} between 70 and 97`,
    ),
    check(
      "learner_settings_interview_target",
      sql`${table.interviewTarget} between 70 and 97`,
    ),
    check(
      "learner_settings_interview_weeks",
      sql`${table.interviewWeeks} between 1 and 8`,
    ),
    check(
      "learner_settings_day_start",
      sql`${table.dayStartsAt} between 0 and 23`,
    ),
    check(
      "learner_settings_design_review",
      sql`${table.designReviewMinutes} between 15 and 90`,
    ),
    check(
      "learner_settings_class_design",
      sql`${table.classDesignMinutes} between 15 and 90`,
    ),
    check(
      "learner_settings_story_answer",
      sql`${table.storyAnswerMinutes} between 1 and 10`,
    ),
    check(
      "learner_settings_code_language",
      sql`${table.codeLanguage} in ('typescript', 'python')`,
    ),
  ],
);

// One sitting with a coding or design exercise, which fixes the content versions it started on
export const practiceSessions = pgTable(
  "practice_sessions",
  {
    // Made by the app, so a retried start makes one session
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    trackId: text("track_id").notNull(),
    chapterId: text("chapter_id").notNull(),
    exerciseId: text("exercise_id").notNull(),
    exerciseVersion: integer("exercise_version").notNull(),
    kind: text("kind").notNull(),
    rubricId: text("rubric_id").notNull(),
    rubricVersion: integer("rubric_version").notNull(),
    mode: text("mode").notNull(),
    // Served by mixed practice, which hides the chapter until the Debrief
    mixed: boolean("mixed").notNull().default(false),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    // The rehearsal deadline, empty for untimed practice
    endsAt: timestamp("ends_at", { withTimezone: true }),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    // Time with the page in use, set by the hours count
    activeSeconds: integer("active_seconds"),
    // Time in use before the first run that passed every case, for coding
    firstPassSeconds: integer("first_pass_seconds"),
    // The answer that was scored, for design exercises
    answer: text("answer"),
    // Every criterion in the rubric, worked out when the session finishes
    total: smallint("total"),
    max: smallint("max"),
    passed: boolean("passed"),
    cause: text("cause"),
    lesson: text("lesson"),
    lookedUp: boolean("looked_up"),
    explained: boolean("explained"),
    // The mistake this session is the transfer check for
    mistakeId: uuid("mistake_id").references((): AnyPgColumn => mistakes.id, {
      onDelete: "set null",
    }),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("practice_sessions_mistake_idx").on(table.mistakeId),
    index("practice_sessions_exercise_idx").on(
      table.userId,
      table.trackId,
      table.exerciseId,
      table.startedAt,
    ),
    // One open session for each exercise, mode, and page, which the page resumes
    uniqueIndex("practice_sessions_open_idx")
      .on(
        table.userId,
        table.trackId,
        table.exerciseId,
        table.mode,
        table.mixed,
      )
      .where(sql`${table.finishedAt} is null`),
    check("practice_sessions_kind", sql`${table.kind} in ('coding', 'design')`),
    check(
      "practice_sessions_mode",
      sql`${table.mode} in ('practice', 'rehearsal')`,
    ),
    check(
      "practice_sessions_mixed",
      sql`not ${table.mixed} or ${table.mode} = 'practice'`,
    ),
    check(
      "practice_sessions_deadline",
      sql`(${table.mode} = 'rehearsal') = (${table.endsAt} is not null)`,
    ),
    check(
      "practice_sessions_active",
      sql`${table.activeSeconds} between 0 and 86400`,
    ),
    check(
      "practice_sessions_first_pass",
      sql`${table.firstPassSeconds} between 0 and 86400`,
    ),
    check(
      "practice_sessions_answer",
      sql`char_length(${table.answer}) <= 20000`,
    ),
    check(
      "practice_sessions_cause",
      sql`${table.cause} in ('unknown-approach', 'wrong-invariant', 'code-bug', 'missed-edge-case', 'unsure-language', 'cant-explain', 'out-of-time', 'froze')`,
    ),
    check("practice_sessions_lesson", sql`char_length(${table.lesson}) <= 200`),
  ],
);

// The level for each criterion, from the learner or from the last run's tests
export const practiceScores = pgTable(
  "practice_scores",
  {
    sessionId: uuid("session_id")
      .notNull()
      .references(() => practiceSessions.id, { onDelete: "cascade" }),
    criterionId: text("criterion_id").notNull(),
    level: smallint("level").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.sessionId, table.criterionId] }),
    check("practice_scores_level", sql`${table.level} between 1 and 4`),
  ],
);

// Every checked run, with the code that was checked
export const practiceRuns = pgTable(
  "practice_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => practiceSessions.id, { onDelete: "cascade" }),
    language: text("language").notNull(),
    status: text("status").notNull(),
    passed: smallint("passed").notNull(),
    total: smallint("total").notNull(),
    // Each test's name and status, without the runner's messages
    tests: jsonb("tests")
      .$type<{ name: string; status: "pass" | "fail" | "error" }[]>()
      .notNull(),
    code: text("code").notNull(),
    durationMs: integer("duration_ms").notNull(),
    ranAt: timestamp("ran_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("practice_runs_session_idx").on(table.sessionId, table.ranAt),
    check(
      "practice_runs_language",
      sql`${table.language} in ('typescript', 'python')`,
    ),
    check(
      "practice_runs_status",
      sql`${table.status} in ('pass', 'fail', 'error')`,
    ),
    check("practice_runs_code", sql`octet_length(${table.code}) <= 65536`),
    check(
      "practice_runs_counts",
      sql`${table.passed} between 0 and ${table.total}`,
    ),
  ],
);

// Practice time in use, saved in parts as the page hides, so each part lands in its own week
export const practiceTime = pgTable(
  "practice_time",
  {
    // Made by the app, so a retried save counts once
    id: uuid("id").primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => practiceSessions.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    seconds: integer("seconds").notNull(),
    savedAt: timestamp("saved_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("practice_time_user_idx").on(table.userId, table.savedAt),
    index("practice_time_session_idx").on(table.sessionId),
    check("practice_time_seconds", sql`${table.seconds} between 1 and 86400`),
  ],
);

// A missed exercise on its way through two recalls and a transfer check
export const mistakes = pgTable(
  "mistakes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    trackId: text("track_id").notNull(),
    chapterId: text("chapter_id").notNull(),
    // An exercise missed in a Debrief, or a card missed on 3 days
    exerciseId: text("exercise_id"),
    cardId: text("card_id"),
    // The latest miss, whose Debrief has the cause and the line to remember.
    // After a missed check it's a session with another exercise. A card's
    // mistake has none until then, and its recalls are the card's own.
    fromSessionId: uuid("from_session_id")
      .unique()
      .references(() => practiceSessions.id, { onDelete: "cascade" }),
    // Goes up each time a miss starts it over, so earlier recalls stay apart
    round: smallint("round").notNull().default(1),
    step: text("step").notNull(),
    // Both are the learner's own calendar days, so a later time zone change keeps them
    missedOn: date("missed_on", { mode: "string" }).notNull(),
    dueOn: date("due_on", { mode: "string" }).notNull(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    // One open mistake for each exercise
    uniqueIndex("mistakes_open_idx")
      .on(table.userId, table.trackId, table.exerciseId)
      .where(sql`${table.closedAt} is null`),
    // And one for each card
    uniqueIndex("mistakes_open_card_idx")
      .on(table.userId, table.trackId, table.chapterId, table.cardId)
      .where(sql`${table.closedAt} is null and ${table.cardId} is not null`),
    check(
      "mistakes_exercise_or_card",
      sql`(${table.exerciseId} is null) <> (${table.cardId} is null)`,
    ),
    check(
      "mistakes_exercise_session",
      sql`${table.exerciseId} is null or ${table.fromSessionId} is not null`,
    ),
    index("mistakes_user_idx").on(table.userId),
    check(
      "mistakes_step",
      sql`${table.step} in ('recall-1', 'recall-2', 'check')`,
    ),
    check("mistakes_round", sql`${table.round} >= 1`),
  ],
);

// Every rating given in a mistake's recalls. The typed answer is never saved.
export const mistakeRecalls = pgTable(
  "mistake_recalls",
  {
    // Made by the app, so a retried save counts once
    id: uuid("id").primaryKey(),
    mistakeId: uuid("mistake_id")
      .notNull()
      .references(() => mistakes.id, { onDelete: "cascade" }),
    round: smallint("round").notNull(),
    step: text("step").notNull(),
    recalled: boolean("recalled").notNull(),
    answeredOn: date("answered_on", { mode: "string" }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index("mistake_recalls_mistake_idx").on(table.mistakeId, table.round),
    check(
      "mistake_recalls_step",
      sql`${table.step} in ('recall-1', 'recall-2')`,
    ),
  ],
);

// The sibling exercise to try a few days after a Debrief, to check the skill carries over
export const transferChecks = pgTable(
  "transfer_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    trackId: text("track_id").notNull(),
    chapterId: text("chapter_id").notNull(),
    // The sibling to try
    exerciseId: text("exercise_id").notNull(),
    // The finished session that set it
    fromSessionId: uuid("from_session_id")
      .notNull()
      .unique()
      .references(() => practiceSessions.id, { onDelete: "cascade" }),
    // The learner's own calendar day it's due, so a later time zone change keeps the date
    dueOn: date("due_on", { mode: "string" }).notNull(),
    // The session started on or after that day, which is the check itself
    checkSessionId: uuid("check_session_id")
      .unique()
      .references(() => practiceSessions.id, { onDelete: "cascade" }),
    doneAt: timestamp("done_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    // One open check for each exercise
    uniqueIndex("transfer_checks_open_idx")
      .on(table.userId, table.trackId, table.exerciseId)
      .where(sql`${table.doneAt} is null`),
    check(
      "transfer_checks_done_has_session",
      sql`${table.doneAt} is null or ${table.checkSessionId} is not null`,
    ),
  ],
);

// Every try of an AI job, so the month's spend adds up and a finished job is never sent twice
export const aiCalls = pgTable(
  "ai_calls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: text("job_id").notNull(),
    attempt: integer("attempt").notNull(),
    // Kept when the account goes, since the spend still counts toward the month
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    kind: text("kind").notNull(),
    // "done", or why the reply couldn't be used
    outcome: text("outcome").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    // Billed on top of tokens, and already in the cost
    webSearches: integer("web_searches").notNull().default(0),
    // Millionths of a dollar
    costMicroUsd: bigint("cost_micro_usd", { mode: "number" }).notNull(),
    result: jsonb("result"),
    // The job won't be tried again, so its outcome is the answer
    final: boolean("final").notNull().default(false),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("ai_calls_try_idx").on(table.jobId, table.attempt),
    uniqueIndex("ai_calls_done_idx")
      .on(table.jobId)
      .where(sql`${table.outcome} = 'done'`),
    index("ai_calls_created_idx").on(table.createdAt),
  ],
);

// Marks earned from checked work, each tied to the evidence that earned it
export const marks = pgTable(
  "marks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    // Sets the limit for the reason, so a retried save adds nothing
    key: text("key").notNull(),
    // Kept as earned, so a later change to the table leaves the record alone
    points: smallint("points").notNull(),
    earnedAt: timestamp("earned_at", { withTimezone: true }).notNull(),
    // The evidence, so deleting it takes its marks along
    reviewId: uuid("review_id").references(() => recallReviews.id, {
      onDelete: "cascade",
    }),
    sessionId: uuid("session_id").references(() => practiceSessions.id, {
      onDelete: "cascade",
    }),
    runId: uuid("run_id").references(() => practiceRuns.id, {
      onDelete: "cascade",
    }),
    mistakeId: uuid("mistake_id").references(() => mistakes.id, {
      onDelete: "cascade",
    }),
  },
  (table) => [
    uniqueIndex("marks_key_idx").on(table.userId, table.reason, table.key),
    index("marks_user_time_idx").on(table.userId, table.earnedAt),
    index("marks_review_idx").on(table.reviewId),
    index("marks_session_idx").on(table.sessionId),
    index("marks_run_idx").on(table.runId),
    index("marks_mistake_idx").on(table.mistakeId),
    check(
      "marks_reason",
      sql`${table.reason} in ('recall-review', 'mistake-corrected', 'debrief', 'coding-revision', 'story', 'mock-loop')`,
    ),
    check("marks_points", sql`${table.points} > 0`),
    check(
      "marks_review_evidence",
      sql`(${table.reason} = 'recall-review') = (${table.reviewId} is not null)`,
    ),
    check(
      "marks_run_evidence",
      sql`(${table.reason} = 'coding-revision') = (${table.runId} is not null)`,
    ),
    check(
      "marks_mistake_evidence",
      sql`(${table.reason} = 'mistake-corrected') = (${table.mistakeId} is not null)`,
    ),
    check(
      "marks_session_evidence",
      sql`(${table.reason} in ('mistake-corrected', 'debrief', 'story')) = (${table.sessionId} is not null)`,
    ),
  ],
);

// Practice days a week the learner aims for, missing until they pick one
export const practiceGoals = pgTable(
  "practice_goals",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    goal: smallint("goal").notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [check("practice_goals_goal", sql`${table.goal} between 1 and 7`)],
);

// What days on record were judged by before each change, so a week keeps the settings it began with
export const recordSettingsHistory = pgTable(
  "record_settings_history",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // These settings were in effect until this moment
    until: timestamp("until", { withTimezone: true }).notNull(),
    timeZone: text("time_zone").notNull(),
    dayStartsAt: smallint("day_starts_at").notNull(),
    goal: smallint("goal").notNull(),
  },
  (table) => [
    index("record_settings_history_user_idx").on(table.userId, table.until),
    check(
      "record_settings_history_day_start",
      sql`${table.dayStartsAt} between 0 and 23`,
    ),
    check("record_settings_history_goal", sql`${table.goal} between 1 and 7`),
  ],
);

// Weeks the learner is away, which count neither for nor against days on record
export const awayWeeks = pgTable(
  "away_weeks",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // The Monday the week is named for, on the learner's calendar
    week: date("week", { mode: "string" }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.week] }),
    check("away_weeks_monday", sql`extract(isodow from ${table.week}) = 1`),
  ],
);

// The highest rank each learner has reached in a track, which never drops
export const trackRanks = pgTable(
  "track_ranks",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    trackId: text("track_id").notNull(),
    // Draft is where every track starts, so it's never stored
    rank: text("rank").notNull(),
    reachedAt: timestamp("reached_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.trackId] }),
    check(
      "track_ranks_rank",
      sql`${table.rank} in ('checked', 'approved', 'signed-off')`,
    ),
  ],
);

// Milestones a learner reached, which stay when the evidence behind them goes
export const stamps = pgTable(
  "stamps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    // Tells one event of the kind from another, so a retried award adds nothing
    key: text("key").notNull(),
    trackId: text("track_id"),
    skillId: text("skill_id"),
    rank: text("rank"),
    weeks: smallint("weeks"),
    earnedAt: timestamp("earned_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex("stamps_key_idx").on(table.userId, table.kind, table.key),
    check(
      "stamps_kind",
      sql`${table.kind} in ('first-entry', 'first-mock-loop', 'retained', 'rank', 'on-record', 'back-on-record')`,
    ),
    check(
      "stamps_rank",
      sql`${table.rank} in ('checked', 'approved', 'signed-off')`,
    ),
    check("stamps_weeks", sql`${table.weeks} > 0`),
    check(
      "stamps_track_details",
      sql`(${table.kind} in ('retained', 'rank')) = (${table.trackId} is not null)`,
    ),
    check(
      "stamps_skill_details",
      sql`(${table.kind} = 'retained') = (${table.skillId} is not null)`,
    ),
    check(
      "stamps_rank_details",
      sql`(${table.kind} = 'rank') = (${table.rank} is not null)`,
    ),
    check(
      "stamps_weeks_details",
      sql`(${table.kind} = 'on-record') = (${table.weeks} is not null)`,
    ),
  ],
);

// The Monday summary and goal reminder emails, which are off until the learner turns them on
export const practiceEmails = pgTable(
  "practice_emails",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    weeklySummary: boolean("weekly_summary").notNull().default(false),
    // Empty means no reminder
    reminderDay: text("reminder_day"),
    // The Monday of the week each email last went for, so a week never gets two
    summarySentFor: date("summary_sent_for", { mode: "string" }),
    reminderSentFor: date("reminder_sent_for", { mode: "string" }),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("practice_emails_on_idx")
      .on(table.userId)
      .where(sql`${table.weeklySummary} or ${table.reminderDay} is not null`),
    check(
      "practice_emails_reminder_day",
      sql`${table.reminderDay} in ('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday')`,
    ),
    check(
      "practice_emails_summary_monday",
      sql`extract(isodow from ${table.summarySentFor}) = 1`,
    ),
    check(
      "practice_emails_reminder_monday",
      sql`extract(isodow from ${table.reminderSentFor}) = 1`,
    ),
  ],
);

// A job the learner is preparing for, with its pasted posting
export const jobs = pgTable(
  "jobs",
  {
    // Made by the app, so a retried save is stored once
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    company: text("company").notNull(),
    interviewOn: date("interview_on", { mode: "string" }),
    // Untrusted text, shown only as text
    posting: text("posting").notNull(),
    // reading, read_failed, checking, or confirmed
    status: text("status").notNull(),
    // The AI job reading the posting now
    requestId: uuid("request_id").notNull(),
    readStartedAt: timestamp("read_started_at", {
      withTimezone: true,
    }).notNull(),
    active: boolean("active").notNull().default(false),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("jobs_user_idx").on(table.userId),
    // One active job for each learner
    uniqueIndex("jobs_active_idx").on(table.userId).where(sql`${table.active}`),
    check(
      "jobs_status",
      sql`${table.status} in ('reading', 'read_failed', 'checking', 'confirmed')`,
    ),
  ],
);

// The latest look-up of a job's company, from the website the learner gave
export const companyLookups = pgTable(
  "company_lookups",
  {
    jobId: uuid("job_id")
      .primaryKey()
      .references(() => jobs.id, { onDelete: "cascade" }),
    // https only, so a common name finds the right company
    website: text("website").notNull(),
    // looking, failed, or found
    status: text("status").notNull(),
    // The AI job looking now
    requestId: uuid("request_id").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    check(
      "company_lookups_status",
      sql`${table.status} in ('looking', 'failed', 'found')`,
    ),
  ],
);

// A fact about a job's company, found with its source or written by the learner
export const companyFacts = pgTable(
  "company_facts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    // Untrusted page text, shown only as text
    fact: text("fact").notNull(),
    quote: text("quote"),
    url: text("url"),
    fromCompany: boolean("from_company").notNull().default(false),
    foundOn: date("found_on", { mode: "string" }),
    // Ticked by the learner, so nothing found is used until then
    kept: boolean("kept").notNull().default(false),
    edited: boolean("edited").notNull().default(false),
    // Written by the learner rather than found
    mine: boolean("mine").notNull().default(false),
    // The question its recall card asks, from the lookup or the learner
    question: text("question"),
    // Set once it's a recall card, and raised when the card's words change
    cardVersion: integer("card_version"),
    createdAt: createdAt(),
  },
  (table) => [
    index("company_facts_job_idx").on(table.jobId, table.position),
    // A found fact always has its source
    // Only a kept fact with a question is a card
    check(
      "company_facts_card",
      sql`${table.cardVersion} is null or (${table.kept} and ${table.question} is not null)`,
    ),
    check(
      "company_facts_sourced",
      sql`${table.mine} or (${table.quote} is not null and ${table.url} is not null and ${table.foundOn} is not null)`,
    ),
  ],
);

// A skill learners asked for that no lesson covers, private to the owner
export const skillRequests = pgTable(
  "skill_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    // The name folded for matching, so the same skill is asked for once
    key: text("key").notNull(),
    // requested, planned, added, or not_planned
    status: text("status").notNull().default("requested"),
    // The lesson skill it became, all three set once it's added
    trackId: text("track_id"),
    chapterId: text("chapter_id"),
    skillId: text("skill_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("skill_requests_key_idx").on(table.key),
    check(
      "skill_requests_status",
      sql`${table.status} in ('requested', 'planned', 'added', 'not_planned')`,
    ),
    check(
      "skill_requests_skill_whole",
      sql`(${table.trackId} is null) = (${table.skillId} is null) and (${table.chapterId} is null) = (${table.skillId} is null)`,
    ),
  ],
);

// One requirement line a learner asked for, so deleting the job or account removes it from the counts
export const skillRequestLinks = pgTable(
  "skill_request_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    requestId: uuid("request_id")
      .notNull()
      .references(() => skillRequests.id, { onDelete: "cascade" }),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    quote: text("quote").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("skill_request_links_line_idx").on(table.jobId, table.quote),
    index("skill_request_links_request_idx").on(table.requestId),
  ],
);

// What a job's posting asks for, matched to a skill or to none
export const jobRequirements = pgTable(
  "job_requirements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    quote: text("quote").notNull(),
    required: boolean("required").notNull(),
    // All three set, or none for a skill Meritory doesn't teach
    trackId: text("track_id"),
    chapterId: text("chapter_id"),
    skillId: text("skill_id"),
    // Written by the learner rather than found in the posting
    added: boolean("added").notNull().default(false),
  },
  (table) => [
    uniqueIndex("job_requirements_position_idx").on(
      table.jobId,
      table.position,
    ),
    check(
      "job_requirements_skill_whole",
      sql`(${table.trackId} is null) = (${table.skillId} is null) and (${table.chapterId} is null) = (${table.skillId} is null)`,
    ),
  ],
);

// An email address the owner lets have the lessons, kept apart from accounts so it can be approved before it signs up
export const approvedEmails = pgTable(
  "approved_emails",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Trimmed and lowercased, so one address is approved once
    email: text("email").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("approved_emails_email_idx").on(table.email),
    check(
      "approved_emails_normal",
      sql`${table.email} = lower(btrim(${table.email})) and ${table.email} <> ''`,
    ),
  ],
);
