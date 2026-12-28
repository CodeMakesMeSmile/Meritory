import {
  and,
  eq,
  exists,
  inArray,
  like,
  lt,
  lte,
  ne,
  not,
  or,
} from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  accounts,
  jobs,
  passkeys,
  practiceSessions,
  rateLimits,
  recallCards,
  sessions,
  users,
  verifications,
} from "../db/schema.ts";
import {
  NOTICE_GAP_SECONDS,
  NOTICE_PREFIX,
  SIGN_IN_FAILURE_LIMIT,
  SIGN_IN_FAILURE_PREFIX,
} from "./account-limits.ts";
import { CONFIRM_KEY_PREFIX } from "./account-sessions.ts";
import { APP_CODE_PREFIX } from "./app-codes.ts";
import { PASSKEY_CHALLENGE_VALUES } from "./passkeys.ts";
import { RESET_PREFIX } from "./reset-links.ts";

/** How often the worker clears out rows that can no longer count */
export const PURGE_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Days an account may go without confirming its email before it's removed.
 * A confirmation link lasts an hour, so this leaves days to ask for a new one.
 */
export const UNCONFIRMED_ACCOUNT_DAYS = 7;

// The way in that Better Auth gives an email and password
const PASSWORD_PROVIDER = "credential";

/**
 * Removes accounts that signed up and never confirmed their email. Nobody can
 * sign in to one, and it holds a name and an address. One with a sign-in from
 * GitHub or Google, a passkey, any sign-in open, any study, or a saved job is
 * never touched.
 */
async function purgeUnconfirmed(db: Database["db"], now: Date) {
  const before = new Date(
    now.getTime() - UNCONFIRMED_ACCOUNT_DAYS * 24 * 60 * 60 * 1000,
  );
  return db.transaction(async (tx) => {
    const gone = await tx
      .delete(users)
      .where(
        and(
          eq(users.emailVerified, false),
          lt(users.createdAt, before),
          not(
            exists(
              tx
                .select({ id: accounts.id })
                .from(accounts)
                .where(
                  and(
                    eq(accounts.userId, users.id),
                    ne(accounts.providerId, PASSWORD_PROVIDER),
                  ),
                ),
            ),
          ),
          not(
            exists(
              tx
                .select({ id: passkeys.id })
                .from(passkeys)
                .where(eq(passkeys.userId, users.id)),
            ),
          ),
          not(
            exists(
              tx
                .select({ id: sessions.id })
                .from(sessions)
                .where(eq(sessions.userId, users.id)),
            ),
          ),
          // Nobody unconfirmed can study, so any study means the flag is wrong, not the account
          not(
            exists(
              tx
                .select({ id: recallCards.userId })
                .from(recallCards)
                .where(eq(recallCards.userId, users.id)),
            ),
          ),
          not(
            exists(
              tx
                .select({ id: practiceSessions.id })
                .from(practiceSessions)
                .where(eq(practiceSessions.userId, users.id)),
            ),
          ),
          // Also means no requested skill name can lose its last link here
          not(
            exists(
              tx
                .select({ id: jobs.id })
                .from(jobs)
                .where(eq(jobs.userId, users.id)),
            ),
          ),
        ),
      )
      .returning({ id: users.id });
    const ids = gone.map(({ id }) => id);
    if (ids.length === 0) return 0;
    // Links and counts that name the account, which nothing else would remove
    await tx.delete(verifications).where(
      or(
        inArray(
          verifications.identifier,
          ids.map((id) => `email-link:${id}`),
        ),
        and(
          like(verifications.identifier, `${RESET_PREFIX}%`),
          inArray(verifications.value, ids),
        ),
      ),
    );
    await tx.delete(rateLimits).where(
      inArray(
        rateLimits.key,
        ids.map((id) => `${CONFIRM_KEY_PREFIX}${id}`),
      ),
    );
    return ids.length;
  });
}

/**
 * Removes sign-in failure counts and notice gaps whose window has passed, and
 * app codes and passkey checks that expired unused. Each is only deleted when
 * it's used, so one that's never used again would stay, and a notice gap holds
 * a user id.
 * Sign-ins that have expired go too, since each holds an IP address and a
 * user agent and is otherwise kept until its browser comes back. So do
 * accounts that never confirmed their email.
 */
export async function purgeExpired(db: Database["db"], now = new Date()) {
  const time = now.getTime();
  const limits = await db
    .delete(rateLimits)
    .where(
      or(
        and(
          like(rateLimits.key, `${SIGN_IN_FAILURE_PREFIX}%`),
          lte(
            rateLimits.lastRequest,
            time - SIGN_IN_FAILURE_LIMIT.windowSeconds * 1000,
          ),
        ),
        and(
          like(rateLimits.key, `${NOTICE_PREFIX}%`),
          lte(rateLimits.lastRequest, time - NOTICE_GAP_SECONDS * 1000),
        ),
      ),
    )
    .returning({ id: rateLimits.id });
  const codes = await db
    .delete(verifications)
    .where(
      and(
        or(
          like(verifications.identifier, `${APP_CODE_PREFIX}%`),
          ...PASSKEY_CHALLENGE_VALUES.map((start) =>
            like(verifications.value, start),
          ),
        ),
        lt(verifications.expiresAt, now),
      ),
    )
    .returning({ id: verifications.id });
  const ended = await db
    .delete(sessions)
    .where(lt(sessions.expiresAt, now))
    .returning({ id: sessions.id });
  // After the sign-ins, so an account whose last one just expired counts as having none
  const unconfirmed = await purgeUnconfirmed(db, now);
  return {
    limits: limits.length,
    codes: codes.length,
    sessions: ended.length,
    accounts: unconfirmed,
  };
}
