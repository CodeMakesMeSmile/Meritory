import { passkey } from "@better-auth/passkey";
import { DEFAULT_TIME_ZONE } from "@meritory/learning";
import { APIError, getSessionFromCtx } from "better-auth/api";
import { count, eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { passkeys, users } from "../db/schema.ts";

/** Passkeys one account can hold, so its list can't grow without end */
export const PASSKEY_LIMIT = 20;

/** Both steps of adding a passkey, which our own rules guard */
export const PASSKEY_ADD_PATHS: ReadonlySet<string> = new Set([
  "/passkey/generate-register-options",
  "/passkey/verify-registration",
]);
export const PASSKEY_ADDED_PATH = "/passkey/verify-registration";
export const PASSKEY_SIGN_IN_PATH = "/passkey/verify-authentication";

/** Passkey sign-in tries per IP in the window */
export const PASSKEY_SIGN_IN_LIMIT = { window: 60, max: 10 };
/** The sign-in page asks once per visit, to offer passkeys under the email field */
export const PASSKEY_OPTIONS_LIMIT = { window: 60, max: 30 };
/** Passkeys added per IP in the window */
export const PASSKEY_ADD_LIMIT = { window: 60, max: 10 };

/** How a waiting device check starts in the verifications table, which has no prefix of its own */
export const PASSKEY_CHALLENGE_VALUES = [
  '{"type":"registration",%',
  '{"type":"authentication",%',
];

/** Whether an answer names a passkey, since Better Auth looks it up without checking */
export function namesPasskey(response: unknown): boolean {
  const id = (response as { id?: unknown } | null | undefined)?.id;
  return typeof id === "string" && id !== "";
}

/** "Passkey added Dec 24, 2026", since many devices give no name */
export function passkeyName(now: Date, timeZone: string | null): string {
  const day = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: timeZone ?? DEFAULT_TIME_ZONE,
  }).format(now);
  return `Passkey added ${day}`;
}

export async function countPasskeys(
  db: Pick<Database["db"], "select">,
  userId: string,
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(passkeys)
    .where(eq(passkeys.userId, userId));
  return row?.total ?? 0;
}

export function passkeyPlugin(db: Database["db"], webOrigin: string) {
  const { hostname, origin } = new URL(webOrigin);
  return passkey({
    // Devices tie a passkey to this host, so changing it strands every saved one
    rpID: hostname,
    rpName: "Meritory",
    origin,
    // It stands in for a password, so the device has to be able to list it and check who's there
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
    authentication: {
      // Confirm it's you carries on with what was waiting, so it can't switch accounts first
      afterVerification: async ({ ctx, clientData }) => {
        const current = await getSessionFromCtx(ctx);
        if (!current) return;
        const [row] = await db
          .select({ userId: passkeys.userId })
          .from(passkeys)
          .where(eq(passkeys.credentialID, clientData.id));
        if (row?.userId !== current.user.id) {
          throw new APIError("FORBIDDEN", {
            code: "PASSKEY_OTHER_ACCOUNT",
            message: "That passkey belongs to another Meritory account.",
          });
        }
      },
    },
    registration: {
      afterVerification: async ({ user }) => {
        const [row] = await db
          .select({ timeZone: users.timeZone })
          .from(users)
          .where(eq(users.id, user.id));
        return { name: passkeyName(new Date(), row?.timeZone ?? null) };
      },
    },
  });
}
