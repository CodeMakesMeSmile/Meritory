import { and, eq, like, or } from "drizzle-orm";
import { normalEmail } from "../approvals/approval-store.ts";
import type { Database } from "../db/client.ts";
import {
  aiCalls,
  approvedEmails,
  rateLimits,
  users,
  verifications,
} from "../db/schema.ts";
import { dropUnlinkedRequests } from "../jobs/skill-request-store.ts";
import { accountDeleted } from "../mail/emails.ts";
import type { Mailer } from "../mail/mailer.ts";
import { CONFIRM_KEY_PREFIX } from "./account-sessions.ts";
import type { Auth, AuthLogger } from "./auth.ts";
import { PASSKEY_CHALLENGE_VALUES } from "./passkeys.ts";
import { RESET_PREFIX } from "./reset-links.ts";

export interface AccountDeletion {
  /** Set-Cookie values that clear the session in this browser */
  delete(userId: string): Promise<{ cookies: string[] }>;
}

interface AccountDeletionConfig {
  db: Database["db"];
  auth: Auth;
  mailer: Mailer;
  webOrigin: string;
  log: AuthLogger;
}

interface CookieOptions {
  path?: string;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: string;
}

/** An expired copy of the cookie, with the same scope so the browser drops it */
export function clearCookie(name: string, options: CookieOptions) {
  return [
    `${name}=`,
    `Path=${options.path ?? "/"}`,
    "Max-Age=0",
    ...(options.httpOnly ? ["HttpOnly"] : []),
    ...(options.secure ? ["Secure"] : []),
    ...(options.sameSite ? [`SameSite=${options.sameSite}`] : []),
  ].join("; ");
}

export function createAccountDeletion({
  db,
  auth,
  mailer,
  webOrigin,
  log,
}: AccountDeletionConfig): AccountDeletion {
  return {
    async delete(userId) {
      const [user] = await db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, userId));
      if (!user) return { cookies: [] };

      // Queued emails would carry links into an account that's gone
      await mailer.forget?.(userId);
      await db.transaction(async (tx) => {
        await tx.delete(verifications).where(
          or(
            eq(verifications.identifier, `email-link:${userId}`),
            and(
              like(verifications.identifier, `${RESET_PREFIX}%`),
              eq(verifications.value, userId),
            ),
            // A device check still waiting names the account and its email
            ...PASSKEY_CHALLENGE_VALUES.map((start) =>
              like(verifications.value, `${start}"id":"${userId}"%`),
            ),
          ),
        );
        await tx
          .delete(rateLimits)
          .where(eq(rateLimits.key, `${CONFIRM_KEY_PREFIX}${userId}`));
        // The spend stays for the month's cap, but replies can hold the learner's text
        await tx
          .update(aiCalls)
          .set({ result: null })
          .where(eq(aiCalls.userId, userId));
        // An approval names the person, so it isn't kept after they leave
        await tx
          .delete(approvedEmails)
          .where(eq(approvedEmails.email, normalEmail(user.email)));
        // Sessions, sign-in methods, passkeys, jobs, and unlink records go with the user
        await tx.delete(users).where(eq(users.id, userId));
        // A requested skill is named from a posting, so it goes with the last one
        await dropUnlinkedRequests(tx);
      });

      mailer
        .send(accountDeleted(user.email, webOrigin), {
          kind: "account-deleted",
          userId,
        })
        .catch((err: unknown) =>
          log.error({ err, kind: "account-deleted", userId }, "email failed"),
        );

      const { authCookies } = await auth.$context;
      const cookies = [
        authCookies.sessionToken,
        authCookies.sessionData,
        authCookies.dontRememberToken,
      ].map(({ name, attributes }) => clearCookie(name, attributes));
      return { cookies };
    },
  };
}
