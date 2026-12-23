import {
  AWAY_WEEKS_PER_QUARTER,
  DEFAULT_TIME_ZONE,
  isKnownTimeZone,
  type PastRecordSettings,
  PRACTICE_EMAILS_OFF,
  PRACTICE_GOAL,
  type PracticeEmails,
  quarterOf,
  type RecordSettings,
  SUGGESTED_SETTINGS,
  type Weekday,
} from "@meritory/learning";
import { and, asc, count, eq, gte, lt, sql } from "drizzle-orm";
import type { Database, Tx } from "../db/client.ts";
import {
  awayWeeks,
  learnerSettings,
  marks,
  practiceEmails,
  practiceGoals,
  recordSettingsHistory,
  users,
} from "../db/schema.ts";

type Reader = Database["db"] | Tx;

/** The settings days on record are judged by right now */
async function recordSettingsOf(
  db: Reader,
  userId: string,
): Promise<RecordSettings> {
  const [row] = await db
    .select({
      timeZone: users.timeZone,
      startHour: learnerSettings.dayStartsAt,
      goal: practiceGoals.goal,
    })
    .from(users)
    .leftJoin(learnerSettings, eq(learnerSettings.userId, users.id))
    .leftJoin(practiceGoals, eq(practiceGoals.userId, users.id))
    .where(eq(users.id, userId));
  const timeZone = row?.timeZone;
  return {
    timeZone:
      timeZone && isKnownTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE,
    startHour: row?.startHour ?? SUGGESTED_SETTINGS.dayStartsAt,
    goal: row?.goal ?? PRACTICE_GOAL.suggested,
  };
}

const sameSettings = (a: RecordSettings, b: RecordSettings) =>
  a.timeZone === b.timeZone && a.startHour === b.startHour && a.goal === b.goal;

/** Holds the user's row, so changes to their settings take turns */
async function lockUser(tx: Tx, userId: string) {
  await tx
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, userId))
    .for("update");
}

/**
 * Runs a write that may change the time zone, day start, or goal, and keeps
 * what they were before, so weeks that began earlier are still judged by them
 */
export async function keepingRecordHistory<T>(
  tx: Tx,
  userId: string,
  now: Date,
  write: () => Promise<T>,
): Promise<T> {
  await lockUser(tx, userId);
  const before = await recordSettingsOf(tx, userId);
  const result = await write();
  const after = await recordSettingsOf(tx, userId);
  if (!sameSettings(before, after)) {
    await tx.insert(recordSettingsHistory).values({
      userId,
      until: now,
      timeZone: before.timeZone,
      dayStartsAt: before.startHour,
      goal: before.goal,
    });
  }
  return result;
}

export function createRecordStore(db: Database["db"]) {
  return {
    /** Everything days on record are worked out from, with practice from `since` on when given */
    async inputs(userId: string, since?: Date) {
      // A 15-minute bin never crosses a day start, since every zone's offset is a multiple of it
      const bin = sql<Date>`date_bin('15 minutes', ${marks.earnedAt}, timestamptz '2000-01-01 00:00:00+00')`;
      const [times, past, current, away] = await Promise.all([
        db
          .selectDistinct({ at: bin })
          .from(marks)
          .where(
            and(
              eq(marks.userId, userId),
              since ? gte(marks.earnedAt, since) : undefined,
            ),
          )
          .orderBy(asc(bin)),
        db
          .select({
            until: recordSettingsHistory.until,
            timeZone: recordSettingsHistory.timeZone,
            startHour: recordSettingsHistory.dayStartsAt,
            goal: recordSettingsHistory.goal,
          })
          .from(recordSettingsHistory)
          .where(eq(recordSettingsHistory.userId, userId))
          .orderBy(
            asc(recordSettingsHistory.until),
            asc(recordSettingsHistory.id),
          ),
        recordSettingsOf(db, userId),
        db
          .select({ week: awayWeeks.week })
          .from(awayWeeks)
          .where(eq(awayWeeks.userId, userId))
          .orderBy(asc(awayWeeks.week)),
      ]);
      return {
        practiceTimes: times.map((row) => new Date(row.at)),
        past: past satisfies PastRecordSettings[],
        current,
        awayWeeks: away.map((row) => row.week),
      };
    },

    /** Changes the goal, which the current week ignores since it began under the old one */
    async setGoal(userId: string, goal: number, now: Date): Promise<void> {
      await db.transaction((tx) =>
        keepingRecordHistory(tx, userId, now, () =>
          tx.insert(practiceGoals).values({ userId, goal }).onConflictDoUpdate({
            target: practiceGoals.userId,
            set: { goal },
          }),
        ),
      );
    },

    /** The Monday summary and goal reminder, off until turned on */
    async emails(userId: string): Promise<PracticeEmails> {
      const [row] = await db
        .select({
          weeklySummary: practiceEmails.weeklySummary,
          reminderDay: practiceEmails.reminderDay,
        })
        .from(practiceEmails)
        .where(eq(practiceEmails.userId, userId));
      if (!row) return PRACTICE_EMAILS_OFF;
      return {
        weeklySummary: row.weeklySummary,
        reminderDay: row.reminderDay as Weekday | null,
      };
    },

    /** Changes only what's given and leaves the other email as it was */
    async setEmails(
      userId: string,
      change: Partial<PracticeEmails>,
    ): Promise<void> {
      const set: Partial<typeof practiceEmails.$inferInsert> = {};
      if (change.weeklySummary !== undefined)
        set.weeklySummary = change.weeklySummary;
      if (change.reminderDay !== undefined)
        set.reminderDay = change.reminderDay;
      if (Object.keys(set).length === 0) return;
      await db
        .insert(practiceEmails)
        .values({ userId, ...set })
        .onConflictDoUpdate({ target: practiceEmails.userId, set });
    },

    /**
     * Takes a week as an Away week, up to the limit for its calendar quarter.
     * Taking one twice changes nothing, so a retry answers the same.
     */
    async addAwayWeek(
      userId: string,
      week: string,
    ): Promise<"added" | "quarter_full"> {
      return db.transaction(async (tx) => {
        await lockUser(tx, userId);
        const [taken] = await tx
          .select({ week: awayWeeks.week })
          .from(awayWeeks)
          .where(and(eq(awayWeeks.userId, userId), eq(awayWeeks.week, week)));
        if (taken) return "added";
        const { from, to } = quarterOf(week);
        const [inQuarter] = await tx
          .select({ n: count() })
          .from(awayWeeks)
          .where(
            and(
              eq(awayWeeks.userId, userId),
              gte(awayWeeks.week, from),
              lt(awayWeeks.week, to),
            ),
          );
        if ((inQuarter?.n ?? 0) >= AWAY_WEEKS_PER_QUARTER)
          return "quarter_full";
        await tx.insert(awayWeeks).values({ userId, week });
        return "added";
      });
    },
  };
}

export type RecordStore = ReturnType<typeof createRecordStore>;
