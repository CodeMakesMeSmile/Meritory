import type { PracticeEmails, Weekday } from "@meritory/learning";
import { and, asc, eq, gte, isNotNull, isNull, lt, or, sum } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { marks, practiceEmails, users } from "../db/schema.ts";

export type PracticeEmailKind = "summary" | "reminder";

/** A verified account with either email on */
export interface Recipient {
  userId: string;
  email: string;
  emails: PracticeEmails;
  /** The Monday of the week each email last went for */
  sent: { summary: string | null; reminder: string | null };
}

export function createPracticeEmailStore(db: Database["db"]) {
  return {
    /** Unverified addresses get nothing, and a deleted account has no row left */
    async recipients(): Promise<Recipient[]> {
      const rows = await db
        .select({
          userId: users.id,
          email: users.email,
          weeklySummary: practiceEmails.weeklySummary,
          reminderDay: practiceEmails.reminderDay,
          summarySentFor: practiceEmails.summarySentFor,
          reminderSentFor: practiceEmails.reminderSentFor,
        })
        .from(practiceEmails)
        .innerJoin(users, eq(users.id, practiceEmails.userId))
        .where(
          and(
            eq(users.emailVerified, true),
            or(
              eq(practiceEmails.weeklySummary, true),
              isNotNull(practiceEmails.reminderDay),
            ),
          ),
        )
        .orderBy(asc(practiceEmails.userId));
      return rows.map((row) => ({
        userId: row.userId,
        email: row.email,
        emails: {
          weeklySummary: row.weeklySummary,
          reminderDay: row.reminderDay as Weekday | null,
        },
        sent: { summary: row.summarySentFor, reminder: row.reminderSentFor },
      }));
    },

    /** Marks earned from start up to end */
    async marksBetween(userId: string, start: Date, end: Date) {
      const [row] = await db
        .select({ points: sum(marks.points).mapWith(Number) })
        .from(marks)
        .where(
          and(
            eq(marks.userId, userId),
            gte(marks.earnedAt, start),
            lt(marks.earnedAt, end),
          ),
        );
      return row?.points ?? 0;
    },

    /**
     * Notes the week as sent and queues the mail in one transaction, so a mail
     * that fails to queue stays unsent, and a second worker waits for the row
     * and then finds the week already taken. Returns whether it was queued.
     */
    async sendOnce(
      userId: string,
      kind: PracticeEmailKind,
      week: string,
      send: () => Promise<void>,
    ): Promise<boolean> {
      const summary = kind === "summary";
      const column = summary
        ? practiceEmails.summarySentFor
        : practiceEmails.reminderSentFor;
      return db.transaction(async (tx) => {
        const taken = await tx
          .update(practiceEmails)
          .set(summary ? { summarySentFor: week } : { reminderSentFor: week })
          .where(
            and(
              eq(practiceEmails.userId, userId),
              or(isNull(column), lt(column, week)),
              // Turned off since the list was read
              summary
                ? eq(practiceEmails.weeklySummary, true)
                : isNotNull(practiceEmails.reminderDay),
            ),
          )
          .returning({ userId: practiceEmails.userId });
        if (taken.length === 0) return false;
        await send();
        return true;
      });
    },

    /** Turns one email off and leaves the other. An account that's gone has no row to change. */
    async turnOff(userId: string, kind: PracticeEmailKind): Promise<void> {
      await db
        .update(practiceEmails)
        .set(
          kind === "summary" ? { weeklySummary: false } : { reminderDay: null },
        )
        .where(eq(practiceEmails.userId, userId));
    },
  };
}

export type PracticeEmailStore = ReturnType<typeof createPracticeEmailStore>;
