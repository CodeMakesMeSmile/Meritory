import {
  DEFAULT_TIME_ZONE,
  type LearnerSettings,
  PRACTICE_EMAILS_OFF,
  type PracticeEmails,
  type Weekday,
} from "@meritory/learning";
import { asc, eq, inArray } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  accounts,
  awayWeeks,
  companyFacts,
  companyLookups,
  jobRequirements,
  jobs,
  learnerSettings,
  marks,
  mistakeRecalls,
  mistakes,
  passkeys,
  practiceEmails,
  practiceGoals,
  practiceRuns,
  practiceScores,
  practiceSessions,
  recallReviews,
  recordSettingsHistory,
  sessions,
  skillRequestLinks,
  skillRequests,
  stamps,
  trackRanks,
  users,
} from "../db/schema.ts";
import { readSettings } from "../recall/recall-store.ts";

/** Bumped when a field changes meaning or goes away */
export const EXPORT_FORMAT = 1;

type Time = string;

export interface ExportedRun {
  language: string;
  status: string;
  passed: number;
  total: number;
  tests: { name: string; status: string }[];
  code: string;
  durationMs: number;
  ranAt: Time;
}

export interface ExportedDebrief {
  total: number | null;
  max: number | null;
  passed: boolean | null;
  /** Rubric criterion to the level given, 1 to 4 */
  scores: Record<string, number>;
  cause: string | null;
  lesson: string | null;
  lookedUp: boolean | null;
  explained: boolean | null;
}

export interface ExportedPracticeSession {
  trackId: string;
  chapterId: string;
  exerciseId: string;
  exerciseVersion: number;
  kind: string;
  mode: string;
  mixed: boolean;
  rubricId: string;
  rubricVersion: number;
  startedAt: Time;
  endsAt: Time | null;
  lockedAt: Time | null;
  finishedAt: Time | null;
  activeSeconds: number | null;
  firstPassSeconds: number | null;
  /** The written answer for a design exercise, or a coding rehearsal's approach and code as JSON */
  answer: string | null;
  runs: ExportedRun[];
  /** Null until the session finishes */
  debrief: ExportedDebrief | null;
}

export interface ExportedMistake {
  trackId: string;
  chapterId: string;
  exerciseId: string | null;
  cardId: string | null;
  round: number;
  step: string;
  missedOn: string;
  dueOn: string;
  closedAt: Time | null;
  createdAt: Time;
  recalls: {
    round: number;
    step: string;
    recalled: boolean;
    answeredOn: string;
  }[];
}

export interface ExportedReview {
  trackId: string;
  chapterId: string;
  cardId: string;
  cardVersion: number;
  /** 1 Again, 2 Hard, 3 Good, 4 Easy */
  rating: number;
  answeredAt: Time;
  durationMs: number | null;
  /** Taken back with Undo, so it no longer counts */
  undone: boolean;
}

export interface ExportedMark {
  reason: string;
  points: number;
  earnedAt: Time;
}

export interface ExportedPracticeGoal {
  /** Practice days a week, or null until the learner picks one */
  current: number | null;
  /** The settings each earlier week was judged by, oldest first */
  history: {
    /** In effect until this moment */
    until: Time;
    timeZone: string;
    dayStartsAt: number;
    goal: number;
  }[];
}

export interface ExportedAwayWeek {
  /** The Monday the week is named for */
  week: string;
  createdAt: Time;
}

export interface ExportedRank {
  trackId: string;
  rank: string;
  reachedAt: Time;
}

export interface ExportedStamp {
  kind: string;
  trackId: string | null;
  skillId: string | null;
  rank: string | null;
  weeks: number | null;
  earnedAt: Time;
}

export interface ExportedJob {
  title: string;
  company: string;
  interviewOn: string | null;
  posting: string;
  status: string;
  active: boolean;
  createdAt: Time;
  confirmedAt: Time | null;
  requirements: {
    quote: string;
    required: boolean;
    trackId: string | null;
    chapterId: string | null;
    skillId: string | null;
    added: boolean;
  }[];
  /** Skills the learner asked for from this job, and where each stands */
  requests: { quote: string; status: string; requestedAt: Time }[];
  /** The website the company was looked up from, if it was */
  companyWebsite: string | null;
  companyFacts: {
    fact: string;
    quote: string | null;
    url: string | null;
    fromCompany: boolean;
    foundOn: string | null;
    kept: boolean;
    edited: boolean;
    mine: boolean;
    question: string | null;
    inRecall: boolean;
  }[];
}

/** One way into the account, named as Account names it */
export interface ExportedSignInMethod {
  method: "password" | "github" | "google" | "passkey";
  /** Only a passkey has one */
  name?: string;
  addedAt: Time;
}

/** One signed-in device, without the token that would let anyone use it */
export interface ExportedSignIn {
  startedAt: Time;
  lastUsedAt: Time;
  endsAt: Time;
  ipAddress: string | null;
  userAgent: string | null;
}

const METHODS: Record<string, ExportedSignInMethod["method"]> = {
  credential: "password",
  github: "github",
  google: "google",
};

export interface LearnerExport {
  exportedAt: Time;
  format: typeof EXPORT_FORMAT;
  account: { name: string; email: string; createdAt: Time };
  signInMethods: ExportedSignInMethod[];
  signIns: ExportedSignIn[];
  settings: LearnerSettings & {
    timeZone: string;
    interviewDate: string | null;
  };
  practiceSessions: ExportedPracticeSession[];
  mistakes: ExportedMistake[];
  recallReviews: ExportedReview[];
  jobs: ExportedJob[];
  marks: ExportedMark[];
  practiceGoal: ExportedPracticeGoal;
  awayWeeks: ExportedAwayWeek[];
  ranks: ExportedRank[];
  stamps: ExportedStamp[];
  practiceEmails: PracticeEmails;
}

export interface DataExport {
  /** Everything the learner made, or null when the account is gone */
  export(userId: string, now: Date): Promise<LearnerExport | null>;
}

const iso = (date: Date | null) => date?.toISOString() ?? null;

export function createDataExport(db: Database["db"]): DataExport {
  return {
    async export(userId, now) {
      // One snapshot, so a review saved partway through can't land half in
      return db.transaction(
        async (tx) => {
          const [user] = await tx
            .select({
              name: users.name,
              email: users.email,
              createdAt: users.createdAt,
              timeZone: users.timeZone,
              interviewDate: users.interviewDate,
              own: learnerSettings,
            })
            .from(users)
            .leftJoin(learnerSettings, eq(learnerSettings.userId, users.id))
            .where(eq(users.id, userId));
          if (!user) return null;

          const sessionRows = await tx
            .select()
            .from(practiceSessions)
            .where(eq(practiceSessions.userId, userId))
            .orderBy(asc(practiceSessions.startedAt));
          const ids = sessionRows.map((row) => row.id);
          const mistakeRows = await tx
            .select()
            .from(mistakes)
            .where(eq(mistakes.userId, userId))
            .orderBy(asc(mistakes.createdAt));
          const mistakeIds = mistakeRows.map((row) => row.id);
          const jobRows = await tx
            .select()
            .from(jobs)
            .where(eq(jobs.userId, userId))
            .orderBy(asc(jobs.createdAt));
          const jobIds = jobRows.map((row) => row.id);

          const [
            scores,
            runs,
            recalls,
            reviews,
            markRows,
            [goal],
            history,
            away,
            ranks,
            stampRows,
            [emails],
            requirements,
            asked,
            lookups,
            facts,
            methods,
            keys,
            signIns,
          ] = await Promise.all([
            ids.length
              ? tx
                  .select()
                  .from(practiceScores)
                  .where(inArray(practiceScores.sessionId, ids))
              : [],
            ids.length
              ? tx
                  .select()
                  .from(practiceRuns)
                  .where(inArray(practiceRuns.sessionId, ids))
                  .orderBy(asc(practiceRuns.ranAt))
              : [],
            mistakeIds.length
              ? tx
                  .select()
                  .from(mistakeRecalls)
                  .where(inArray(mistakeRecalls.mistakeId, mistakeIds))
                  .orderBy(asc(mistakeRecalls.createdAt))
              : [],
            tx
              .select()
              .from(recallReviews)
              .where(eq(recallReviews.userId, userId))
              .orderBy(asc(recallReviews.acceptedAt)),
            tx
              .select({
                reason: marks.reason,
                points: marks.points,
                earnedAt: marks.earnedAt,
              })
              .from(marks)
              .where(eq(marks.userId, userId))
              .orderBy(asc(marks.earnedAt), asc(marks.reason)),
            tx
              .select({ goal: practiceGoals.goal })
              .from(practiceGoals)
              .where(eq(practiceGoals.userId, userId)),
            tx
              .select({
                until: recordSettingsHistory.until,
                timeZone: recordSettingsHistory.timeZone,
                dayStartsAt: recordSettingsHistory.dayStartsAt,
                goal: recordSettingsHistory.goal,
              })
              .from(recordSettingsHistory)
              .where(eq(recordSettingsHistory.userId, userId))
              .orderBy(
                asc(recordSettingsHistory.until),
                asc(recordSettingsHistory.id),
              ),
            tx
              .select({ week: awayWeeks.week, createdAt: awayWeeks.createdAt })
              .from(awayWeeks)
              .where(eq(awayWeeks.userId, userId))
              .orderBy(asc(awayWeeks.week)),
            tx
              .select({
                trackId: trackRanks.trackId,
                rank: trackRanks.rank,
                reachedAt: trackRanks.reachedAt,
              })
              .from(trackRanks)
              .where(eq(trackRanks.userId, userId))
              .orderBy(asc(trackRanks.reachedAt), asc(trackRanks.trackId)),
            tx
              .select({
                kind: stamps.kind,
                trackId: stamps.trackId,
                skillId: stamps.skillId,
                rank: stamps.rank,
                weeks: stamps.weeks,
                earnedAt: stamps.earnedAt,
              })
              .from(stamps)
              .where(eq(stamps.userId, userId))
              .orderBy(asc(stamps.earnedAt), asc(stamps.kind)),
            // The sent-for dates are only there so a week never gets two emails
            tx
              .select({
                weeklySummary: practiceEmails.weeklySummary,
                reminderDay: practiceEmails.reminderDay,
              })
              .from(practiceEmails)
              .where(eq(practiceEmails.userId, userId)),
            jobIds.length
              ? tx
                  .select()
                  .from(jobRequirements)
                  .where(inArray(jobRequirements.jobId, jobIds))
                  .orderBy(asc(jobRequirements.position))
              : [],
            tx
              .select({
                jobId: skillRequestLinks.jobId,
                quote: skillRequestLinks.quote,
                status: skillRequests.status,
                requestedAt: skillRequestLinks.createdAt,
              })
              .from(skillRequestLinks)
              .innerJoin(
                skillRequests,
                eq(skillRequests.id, skillRequestLinks.requestId),
              )
              .where(eq(skillRequestLinks.userId, userId))
              .orderBy(asc(skillRequestLinks.createdAt)),
            jobIds.length
              ? tx
                  .select()
                  .from(companyLookups)
                  .where(inArray(companyLookups.jobId, jobIds))
              : [],
            jobIds.length
              ? tx
                  .select()
                  .from(companyFacts)
                  .where(inArray(companyFacts.jobId, jobIds))
                  .orderBy(asc(companyFacts.position))
              : [],
            // Named columns only, so no token, hash, or provider account number is read
            tx
              .select({
                providerId: accounts.providerId,
                createdAt: accounts.createdAt,
              })
              .from(accounts)
              .where(eq(accounts.userId, userId))
              .orderBy(asc(accounts.createdAt)),
            tx
              .select({ name: passkeys.name, createdAt: passkeys.createdAt })
              .from(passkeys)
              .where(eq(passkeys.userId, userId))
              .orderBy(asc(passkeys.createdAt)),
            tx
              .select({
                createdAt: sessions.createdAt,
                updatedAt: sessions.updatedAt,
                expiresAt: sessions.expiresAt,
                ipAddress: sessions.ipAddress,
                userAgent: sessions.userAgent,
              })
              .from(sessions)
              .where(eq(sessions.userId, userId))
              .orderBy(asc(sessions.createdAt)),
          ]);

          const undone = new Set(reviews.flatMap((row) => row.undoes ?? []));

          return {
            exportedAt: now.toISOString(),
            format: EXPORT_FORMAT,
            account: {
              name: user.name,
              email: user.email,
              createdAt: user.createdAt.toISOString(),
            },
            signInMethods: [
              ...methods.flatMap((row) => {
                const method = METHODS[row.providerId];
                return method
                  ? [{ method, addedAt: row.createdAt.toISOString() }]
                  : [];
              }),
              ...keys.map((row) => ({
                method: "passkey" as const,
                ...(row.name !== null && { name: row.name }),
                addedAt: row.createdAt.toISOString(),
              })),
            ],
            signIns: signIns.map((row) => ({
              startedAt: row.createdAt.toISOString(),
              lastUsedAt: row.updatedAt.toISOString(),
              endsAt: row.expiresAt.toISOString(),
              ipAddress: row.ipAddress,
              userAgent: row.userAgent,
            })),
            settings: {
              ...readSettings(user.own ?? undefined),
              timeZone: user.timeZone ?? DEFAULT_TIME_ZONE,
              interviewDate: user.interviewDate,
            },
            practiceSessions: sessionRows.map((row) => ({
              trackId: row.trackId,
              chapterId: row.chapterId,
              exerciseId: row.exerciseId,
              exerciseVersion: row.exerciseVersion,
              kind: row.kind,
              mode: row.mode,
              mixed: row.mixed,
              rubricId: row.rubricId,
              rubricVersion: row.rubricVersion,
              startedAt: row.startedAt.toISOString(),
              endsAt: iso(row.endsAt),
              lockedAt: iso(row.lockedAt),
              finishedAt: iso(row.finishedAt),
              activeSeconds: row.activeSeconds,
              firstPassSeconds: row.firstPassSeconds,
              answer: row.answer,
              runs: runs
                .filter((run) => run.sessionId === row.id)
                .map((run) => ({
                  language: run.language,
                  status: run.status,
                  passed: run.passed,
                  total: run.total,
                  tests: run.tests.map(({ name, status }) => ({
                    name,
                    status,
                  })),
                  code: run.code,
                  durationMs: run.durationMs,
                  ranAt: run.ranAt.toISOString(),
                })),
              debrief: row.finishedAt
                ? {
                    total: row.total,
                    max: row.max,
                    passed: row.passed,
                    scores: Object.fromEntries(
                      scores
                        .filter((score) => score.sessionId === row.id)
                        .map((score) => [score.criterionId, score.level]),
                    ),
                    cause: row.cause,
                    lesson: row.lesson,
                    lookedUp: row.lookedUp,
                    explained: row.explained,
                  }
                : null,
            })),
            mistakes: mistakeRows.map((row) => ({
              trackId: row.trackId,
              chapterId: row.chapterId,
              exerciseId: row.exerciseId,
              cardId: row.cardId,
              round: row.round,
              step: row.step,
              missedOn: row.missedOn,
              dueOn: row.dueOn,
              closedAt: iso(row.closedAt),
              createdAt: row.createdAt.toISOString(),
              recalls: recalls
                .filter((item) => item.mistakeId === row.id)
                .map((item) => ({
                  round: item.round,
                  step: item.step,
                  recalled: item.recalled,
                  answeredOn: item.answeredOn,
                })),
            })),
            // An undo is its own row, shown here as the review it took back
            recallReviews: reviews.flatMap((row) =>
              row.rating === null
                ? []
                : [
                    {
                      trackId: row.trackId,
                      chapterId: row.chapterId,
                      cardId: row.cardId,
                      cardVersion: row.cardVersion,
                      rating: row.rating,
                      answeredAt: (
                        row.answeredAt ?? row.acceptedAt
                      ).toISOString(),
                      durationMs: row.durationMs,
                      undone: undone.has(row.id),
                    },
                  ],
            ),
            marks: markRows.map((row) => ({
              reason: row.reason,
              points: row.points,
              earnedAt: row.earnedAt.toISOString(),
            })),
            practiceGoal: {
              current: goal?.goal ?? null,
              history: history.map((row) => ({
                until: row.until.toISOString(),
                timeZone: row.timeZone,
                dayStartsAt: row.dayStartsAt,
                goal: row.goal,
              })),
            },
            awayWeeks: away.map((row) => ({
              week: row.week,
              createdAt: row.createdAt.toISOString(),
            })),
            ranks: ranks.map((row) => ({
              trackId: row.trackId,
              rank: row.rank,
              reachedAt: row.reachedAt.toISOString(),
            })),
            stamps: stampRows.map((row) => ({
              kind: row.kind,
              trackId: row.trackId,
              skillId: row.skillId,
              rank: row.rank,
              weeks: row.weeks,
              earnedAt: row.earnedAt.toISOString(),
            })),
            practiceEmails: emails
              ? {
                  weeklySummary: emails.weeklySummary,
                  reminderDay: emails.reminderDay as Weekday | null,
                }
              : PRACTICE_EMAILS_OFF,
            jobs: jobRows.map((row) => ({
              title: row.title,
              company: row.company,
              interviewOn: row.interviewOn,
              posting: row.posting,
              status: row.status,
              active: row.active,
              createdAt: row.createdAt.toISOString(),
              confirmedAt: iso(row.confirmedAt),
              requirements: requirements
                .filter((item) => item.jobId === row.id)
                .map((item) => ({
                  quote: item.quote,
                  required: item.required,
                  trackId: item.trackId,
                  chapterId: item.chapterId,
                  skillId: item.skillId,
                  added: item.added,
                })),
              requests: asked
                .filter((item) => item.jobId === row.id)
                .map((item) => ({
                  quote: item.quote,
                  status: item.status,
                  requestedAt: item.requestedAt.toISOString(),
                })),
              companyWebsite:
                lookups.find((item) => item.jobId === row.id)?.website ?? null,
              companyFacts: facts
                .filter((item) => item.jobId === row.id)
                .map((item) => ({
                  fact: item.fact,
                  quote: item.quote,
                  url: item.url,
                  fromCompany: item.fromCompany,
                  foundOn: item.foundOn,
                  kept: item.kept,
                  edited: item.edited,
                  mine: item.mine,
                  question: item.question,
                  inRecall: item.cardVersion !== null,
                })),
            })),
          };
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
    },
  };
}
