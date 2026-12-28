import { randomUUID } from "node:crypto";
import { eq, inArray, like } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import {
  accounts,
  jobs,
  passkeys,
  rateLimits,
  recallCards,
  sessions,
  users as userRows,
  verifications,
} from "../db/schema.ts";
import { testUsers } from "../testing.ts";
import {
  NOTICE_GAP_SECONDS,
  NOTICE_PREFIX,
  SIGN_IN_FAILURE_LIMIT,
  SIGN_IN_FAILURE_PREFIX,
} from "./account-limits.ts";
import { CONFIRM_KEY_PREFIX } from "./account-sessions.ts";
import { APP_CODE_PREFIX } from "./app-codes.ts";
import { purgeExpired, UNCONFIRMED_ACCOUNT_DAYS } from "./purge.ts";
import { RESET_PREFIX } from "./reset-links.ts";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("purge against Postgres", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const users = testUsers(db);
  const run = randomUUID();
  const now = new Date("2026-11-22T12:00:00.000Z");
  const ago = (seconds: number) => now.getTime() - seconds * 1000;

  const keys = {
    oldFailure: `${SIGN_IN_FAILURE_PREFIX}${run}-old`,
    freshFailure: `${SIGN_IN_FAILURE_PREFIX}${run}-fresh`,
    oldNotice: `${NOTICE_PREFIX}existing-account|${run}-old`,
    freshNotice: `${NOTICE_PREFIX}existing-account|${run}-fresh`,
    // Better Auth's own limiter rows, which it manages itself
    other: `${run}|/sign-in/email`,
  };
  const codes = {
    expired: `${APP_CODE_PREFIX}${run}-expired`,
    live: `${APP_CODE_PREFIX}${run}-live`,
    // Another kind of link, past its time, which isn't ours to remove
    other: `reset-password:${run}`,
  };

  afterAll(async () => {
    await db
      .delete(rateLimits)
      .where(inArray(rateLimits.key, Object.values(keys)));
    await db
      .delete(verifications)
      .where(like(verifications.identifier, `%${run}%`));
    await users.removeAll();
    await database.close();
  });

  it("removes only our own rows whose time has passed", async () => {
    const window = SIGN_IN_FAILURE_LIMIT.windowSeconds;
    await db.insert(rateLimits).values([
      { key: keys.oldFailure, count: 3, lastRequest: ago(window + 1) },
      { key: keys.freshFailure, count: 3, lastRequest: ago(window - 60) },
      { key: keys.oldNotice, count: 1, lastRequest: ago(NOTICE_GAP_SECONDS) },
      { key: keys.freshNotice, count: 1, lastRequest: ago(5) },
      { key: keys.other, count: 1, lastRequest: ago(window * 10) },
    ]);
    await db.insert(verifications).values([
      { identifier: codes.expired, value: "{}", expiresAt: new Date(ago(1)) },
      { identifier: codes.live, value: "{}", expiresAt: new Date(ago(-30)) },
      { identifier: codes.other, value: "x", expiresAt: new Date(ago(3600)) },
    ]);

    const removed = await purgeExpired(db, now);
    expect(removed.limits).toBeGreaterThanOrEqual(2);
    expect(removed.codes).toBeGreaterThanOrEqual(1);

    const left = await db
      .select({ key: rateLimits.key })
      .from(rateLimits)
      .where(inArray(rateLimits.key, Object.values(keys)));
    expect(left.map((row) => row.key).sort()).toEqual(
      [keys.freshFailure, keys.freshNotice, keys.other].sort(),
    );
    const kept = await db
      .select({ identifier: verifications.identifier })
      .from(verifications)
      .where(like(verifications.identifier, `%${run}%`));
    expect(kept.map((row) => row.identifier).sort()).toEqual(
      [codes.live, codes.other].sort(),
    );
  });

  it("removes sign-ins whose time has passed and keeps the live ones", async () => {
    const [me, other] = [await users.create(), await users.create()];
    const signIn = (userId: string, name: string, expiresAt: Date) => ({
      userId,
      token: `${run}-${name}`,
      expiresAt,
      ipAddress: "203.0.113.7",
      userAgent: "A test browser",
    });
    await db.insert(sessions).values([
      signIn(me, "expired", new Date(ago(1))),
      signIn(me, "long-gone", new Date(ago(30 * 24 * 3600))),
      // Still valid at this exact moment
      signIn(me, "ends-now", now),
      signIn(me, "live", new Date(ago(-3600))),
      signIn(other, "other-expired", new Date(ago(60))),
      signIn(other, "other-live", new Date(ago(-60))),
    ]);

    const removed = await purgeExpired(db, now);
    expect(removed.sessions).toBeGreaterThanOrEqual(3);

    const left = async (userId: string) =>
      (
        await db
          .select({ token: sessions.token })
          .from(sessions)
          .where(eq(sessions.userId, userId))
      )
        .map((row) => row.token.slice(run.length + 1))
        .sort();
    expect(await left(me)).toEqual(["ends-now", "live"]);
    expect(await left(other)).toEqual(["other-live"]);
  });
  it("removes an account that never confirmed its email, once it's a week old", async () => {
    const DAY = 24 * 3600;
    const week = UNCONFIRMED_ACCOUNT_DAYS * DAY;
    /** An account made that long ago, unconfirmed unless said */
    const account = async (age: number, emailVerified = false) => {
      const id = await users.create();
      await db
        .update(userRows)
        .set({ createdAt: new Date(ago(age)), emailVerified })
        .where(eq(userRows.id, id));
      return id;
    };
    const way = (userId: string, providerId: string) => ({
      userId,
      providerId,
      accountId: `${run}-${userId}`,
    });

    const old = await account(week + DAY);
    const withPassword = await account(week + DAY);
    // Not yet past the week, to the second
    const atTheWeek = await account(week);
    const fresh = await account(DAY);
    const confirmed = await account(week * 10, true);
    const fromGitHub = await account(week + DAY);
    const fromGoogle = await account(week + DAY);
    const signedIn = await account(week + DAY);
    const studied = await account(week + DAY);
    const withJob = await account(week + DAY);
    const withPasskey = await account(week + DAY);
    await db.insert(passkeys).values({
      userId: withPasskey,
      publicKey: "k",
      credentialID: `${run}-passkey`,
      counter: 0,
      deviceType: "multiDevice",
      backedUp: true,
    });
    await db.insert(jobs).values({
      id: randomUUID(),
      userId: withJob,
      title: "Backend Developer",
      company: "Larkspur Payments",
      posting: "Design REST APIs",
      status: "confirmed",
      requestId: randomUUID(),
      readStartedAt: now,
    });
    await db
      .insert(accounts)
      .values([
        way(withPassword, "credential"),
        way(fromGitHub, "github"),
        way(fromGoogle, "google"),
        way(fromGoogle, "credential"),
      ]);
    await db.insert(sessions).values({
      userId: signedIn,
      token: `${run}-unconfirmed-live`,
      expiresAt: new Date(ago(-3600)),
    });
    await db.insert(recallCards).values({
      userId: studied,
      trackId: "sample",
      chapterId: "c",
      cardId: "card",
      position: 0,
      cardVersion: 1,
      stability: 1,
      stabilityFast: 1,
      difficulty: 5,
      state: 0,
      scheduleStatus: "new",
      reps: 0,
      lapses: 0,
      scheduledDays: 0,
      learningStep: 0,
      dueAt: now,
      schedulerVersion: "test",
    });
    const links = {
      confirm: `email-link:${old}`,
      reset: `${RESET_PREFIX}${run}-old`,
      keptConfirm: `email-link:${fresh}`,
      keptReset: `${RESET_PREFIX}${run}-fresh`,
    };
    await db.insert(verifications).values([
      { identifier: links.confirm, value: "x", expiresAt: new Date(ago(1)) },
      { identifier: links.reset, value: old, expiresAt: new Date(ago(1)) },
      { identifier: links.keptConfirm, value: "x", expiresAt: now },
      { identifier: links.keptReset, value: fresh, expiresAt: now },
    ]);
    const counts = [old, fresh].map((id) => `${CONFIRM_KEY_PREFIX}${id}`);
    await db
      .insert(rateLimits)
      .values(counts.map((key) => ({ key, count: 1, lastRequest: ago(5) })));

    const removed = await purgeExpired(db, now);
    expect(removed.accounts).toBeGreaterThanOrEqual(2);

    const everyone = [
      old,
      withPassword,
      atTheWeek,
      fresh,
      confirmed,
      fromGitHub,
      fromGoogle,
      signedIn,
      studied,
      withJob,
      withPasskey,
    ];
    const left = await db
      .select({ id: userRows.id })
      .from(userRows)
      .where(inArray(userRows.id, everyone));
    expect(left.map((row) => row.id).sort()).toEqual(
      [
        atTheWeek,
        fresh,
        confirmed,
        fromGitHub,
        fromGoogle,
        signedIn,
        studied,
        withJob,
        withPasskey,
      ].sort(),
    );
    // Its password went with it
    expect(
      await db
        .select({ id: accounts.id })
        .from(accounts)
        .where(eq(accounts.userId, withPassword)),
    ).toEqual([]);
    // So did the links and counts that named it, and nobody else's
    const keptLinks = await db
      .select({ identifier: verifications.identifier })
      .from(verifications)
      .where(inArray(verifications.identifier, Object.values(links)));
    expect(keptLinks.map((row) => row.identifier).sort()).toEqual(
      [links.keptConfirm, links.keptReset].sort(),
    );
    const keptCounts = await db
      .select({ key: rateLimits.key })
      .from(rateLimits)
      .where(inArray(rateLimits.key, counts));
    expect(keptCounts.map((row) => row.key)).toEqual([
      `${CONFIRM_KEY_PREFIX}${fresh}`,
    ]);
    await db.delete(rateLimits).where(inArray(rateLimits.key, counts));

    // A second pass finds nothing more of ours to remove
    await purgeExpired(db, now);
    expect(
      await db
        .select({ id: userRows.id })
        .from(userRows)
        .where(inArray(userRows.id, everyone)),
    ).toHaveLength(9);
  });
});
