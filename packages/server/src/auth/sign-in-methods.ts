import { and, asc, eq, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  accounts,
  passkeys,
  sessions,
  unlinkedProviders,
  users,
} from "../db/schema.ts";
import { passkeyDeleted, providerUnlinked } from "../mail/emails.ts";
import type { Mail, Mailer, MailKind } from "../mail/mailer.ts";
import type { AuthLogger } from "./auth.ts";
import { countPasskeys, PASSKEY_LIMIT, passkeyName } from "./passkeys.ts";
import {
  isProvider,
  PROVIDER_LABELS,
  PROVIDERS,
  type Provider,
  type ProviderConfig,
} from "./providers.ts";

export type UnlinkResult = "unlinked" | "not_linked" | "last_method";
export type DeletePasskeyResult = "deleted" | "not_found" | "last_method";

export interface SignInMethodsConfig {
  db: Database["db"];
  mailer: Mailer;
  webOrigin: string;
  providers?: ProviderConfig;
  log: AuthLogger;
}

const hasPassword = (row: { providerId: string; password: string | null }) =>
  row.providerId === "credential" && row.password !== null;

type Transaction = Parameters<Parameters<Database["db"]["transaction"]>[0]>[0];

/** Changes to one account's ways in take turns, so the second sees what the first left */
export async function lockSignInMethods(tx: Transaction, userId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`sign-in-methods:${userId}`}))`,
  );
}

/** Ends every session and removes every passkey. True when there was a passkey. */
export async function endAccess(tx: Transaction, userId: string) {
  await tx.delete(sessions).where(eq(sessions.userId, userId));
  const removed = await tx
    .delete(passkeys)
    .where(eq(passkeys.userId, userId))
    .returning({ id: passkeys.id });
  return removed.length > 0;
}

/**
 * Better Auth checks the session and we check the limit before the row is
 * saved, so both are checked again after it. A passkey that lost is removed.
 */
export async function settleNewPasskey(
  db: Database["db"],
  added: { id: string; userId: string; sessionId: string },
): Promise<"kept" | "signed_out" | "limit"> {
  return db.transaction(async (tx) => {
    await lockSignInMethods(tx, added.userId);
    const open = await tx
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.id, added.sessionId));
    const total = await countPasskeys(tx, added.userId);
    if (open.length > 0 && total <= PASSKEY_LIMIT) return "kept";
    await tx.delete(passkeys).where(eq(passkeys.id, added.id));
    return open.length === 0 ? "signed_out" : "limit";
  });
}

export function createSignInMethods(config: SignInMethodsConfig) {
  const { db } = config;

  async function sendTo(
    userId: string,
    kind: MailKind,
    write: (email: string) => Mail,
  ) {
    const [user] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId));
    if (user) await config.mailer.send(write(user.email), { kind, userId });
  }

  // Not awaited, so a slow queue can't hold up the page
  function notify(
    userId: string,
    kind: MailKind,
    write: (email: string) => Mail,
  ) {
    sendTo(userId, kind, write).catch((err: unknown) =>
      config.log.error({ err, kind, userId }, "sign-in email failed"),
    );
  }

  /** Holds the account's turn until the transaction ends */
  async function waysIn(tx: Transaction, userId: string) {
    await lockSignInMethods(tx, userId);
    const rows = await tx
      .select({ providerId: accounts.providerId, password: accounts.password })
      .from(accounts)
      .where(eq(accounts.userId, userId));
    const linked = new Set(
      rows.map(({ providerId }) => providerId).filter(isProvider),
    );
    const total =
      linked.size +
      (rows.some(hasPassword) ? 1 : 0) +
      (await countPasskeys(tx, userId));
    return { linked, total };
  }

  return {
    async list(userId: string) {
      const rows = await db
        .select({
          providerId: accounts.providerId,
          password: accounts.password,
          createdAt: accounts.createdAt,
          updatedAt: accounts.updatedAt,
        })
        .from(accounts)
        .where(eq(accounts.userId, userId));
      // Named columns only, so the key and the credential id stay on the server
      const keys = await db
        .select({
          id: passkeys.id,
          name: passkeys.name,
          createdAt: passkeys.createdAt,
        })
        .from(passkeys)
        .where(eq(passkeys.userId, userId))
        .orderBy(asc(passkeys.createdAt), asc(passkeys.id));
      return {
        passwordSetAt: rows.find(hasPassword)?.updatedAt.toISOString() ?? null,
        providers: PROVIDERS.flatMap((id) => {
          const row = rows.find(({ providerId }) => providerId === id);
          return row ? [{ id, linkedAt: row.createdAt.toISOString() }] : [];
        }),
        available: PROVIDERS.filter((id) => config.providers?.[id]),
        passkeys: keys.map((row) => ({
          id: row.id,
          name: row.name ?? passkeyName(row.createdAt, null),
          addedAt: row.createdAt.toISOString(),
        })),
      };
    },

    /** Removes a provider, unless the account would have no way left to sign in */
    async unlink(userId: string, provider: Provider): Promise<UnlinkResult> {
      const result = await db.transaction(async (tx): Promise<UnlinkResult> => {
        const { linked, total } = await waysIn(tx, userId);
        if (!linked.has(provider)) return "not_linked";
        if (total < 2) return "last_method";
        await tx
          .delete(accounts)
          .where(
            and(eq(accounts.userId, userId), eq(accounts.providerId, provider)),
          );
        await tx
          .insert(unlinkedProviders)
          .values({ userId, providerId: provider })
          .onConflictDoNothing();
        return "unlinked";
      });
      if (result === "unlinked") {
        notify(userId, "provider-unlinked", (email) =>
          providerUnlinked(email, PROVIDER_LABELS[provider], config.webOrigin),
        );
      }
      return result;
    },

    /** False when the passkey is gone or belongs to someone else */
    async renamePasskey(
      userId: string,
      id: string,
      name: string,
    ): Promise<boolean> {
      const renamed = await db
        .update(passkeys)
        .set({ name: name.trim() })
        .where(and(eq(passkeys.id, id), eq(passkeys.userId, userId)))
        .returning({ id: passkeys.id });
      return renamed.length > 0;
    },

    /** Removes a passkey, unless the account would have no way left to sign in */
    async deletePasskey(
      userId: string,
      id: string,
    ): Promise<DeletePasskeyResult> {
      const mine = and(eq(passkeys.id, id), eq(passkeys.userId, userId));
      const result = await db.transaction(
        async (tx): Promise<DeletePasskeyResult> => {
          const { total } = await waysIn(tx, userId);
          const [found] = await tx
            .select({ id: passkeys.id })
            .from(passkeys)
            .where(mine);
          if (!found) return "not_found";
          if (total < 2) return "last_method";
          await tx.delete(passkeys).where(mine);
          return "deleted";
        },
      );
      if (result === "deleted") {
        notify(userId, "passkey-deleted", (email) =>
          passkeyDeleted(email, config.webOrigin),
        );
      }
      return result;
    },
  };
}

export type SignInMethodStore = ReturnType<typeof createSignInMethods>;
