import { randomUUID } from "node:crypto";
import { and, eq, inArray, like } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import {
  accounts,
  passkeys,
  sessions,
  users,
  verifications,
} from "../db/schema.ts";
import type { Mail, MailTag } from "../mail/mailer.ts";
import { createAuth } from "./auth.ts";
import { createAccountDeletion } from "./delete-account.ts";
import {
  PASSKEY_CHALLENGE_VALUES,
  PASSKEY_LIMIT,
  passkeyName,
} from "./passkeys.ts";
import { purgeExpired } from "./purge.ts";
import { createSignInMethods, settleNewPasskey } from "./sign-in-methods.ts";
import { TestAuthenticator } from "./test-authenticator.ts";

const url = process.env.TEST_DATABASE_URL;

const ORIGIN = "https://meritory.test";
const PASSWORD = "violet harbor tractor sandwich";
const DAY = 24 * 60 * 60 * 1000;

describe("passkeyName", () => {
  const late = new Date("2026-12-25T03:30:00Z");

  it("dates a passkey by the learner's own day", () => {
    expect(passkeyName(late, "America/Toronto")).toBe(
      "Passkey added Dec 24, 2026",
    );
  });

  it("uses UTC before the time zone is known", () => {
    expect(passkeyName(late, null)).toBe("Passkey added Dec 25, 2026");
  });
});

describe.skipIf(!url)("passkeys against Postgres", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const sent: [Mail, MailTag][] = [];
  const mailer = {
    send: async (mail: Mail, tag: MailTag) => void sent.push([mail, tag]),
  };
  const log = { error: () => {} };
  const config = {
    db,
    secret: "x".repeat(32),
    baseUrl: `${ORIGIN}/api/v1/auth`,
    webOrigin: ORIGIN,
    appScheme: "app.meritory.mobile://",
    mailer,
    log,
  };
  const auth = createAuth({ ...config, rateLimit: false });
  const methods = createSignInMethods({
    db,
    mailer,
    webOrigin: ORIGIN,
    providers: { github: { clientId: "gh", clientSecret: "s" } },
    log,
  });

  afterAll(async () => {
    const mine = await db
      .select({ id: users.id })
      .from(users)
      .where(like(users.email, "passkey-%@meritory.test"));
    const ids = mine.map(({ id }) => id);
    if (ids.length > 0) await db.delete(users).where(inArray(users.id, ids));
    for (const start of PASSKEY_CHALLENGE_VALUES) {
      await db.delete(verifications).where(like(verifications.value, start));
    }
    await database.close();
  });

  const pairs = (res: Response) =>
    res.headers.getSetCookie().map((cookie) => cookie.split(";")[0] ?? "");
  const sessionCookie = (res: Response) =>
    pairs(res).find((pair) => pair.includes("better-auth.session_token="));

  const call = (
    path: string,
    options: { cookie?: string; body?: object; from?: typeof auth } = {},
  ) =>
    (options.from ?? auth).handler(
      new Request(`${ORIGIN}/api/v1/auth${path}`, {
        method: options.body ? "POST" : "GET",
        headers: {
          origin: ORIGIN,
          ...(options.body ? { "content-type": "application/json" } : {}),
          ...(options.cookie ? { cookie: options.cookie } : {}),
        },
        ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      }),
    );

  /** An account with a password, signed in */
  const member = async () => {
    const email = `passkey-${randomUUID()}@meritory.test`;
    await call("/sign-up/email", {
      body: { name: "Rowan", email, password: PASSWORD },
    });
    await db
      .update(users)
      .set({ emailVerified: true })
      .where(eq(users.email, email));
    const res = await call("/sign-in/email", {
      body: { email, password: PASSWORD },
    });
    expect(res.status).toBe(200);
    const [user] = await db.select().from(users).where(eq(users.email, email));
    return { email, cookie: sessionCookie(res) ?? "", userId: user?.id ?? "" };
  };

  /** Asks for options, and keeps the cookie that ties the answer to them */
  const begin = async (path: string, cookie = "") => {
    const res = await call(path, { cookie });
    expect(res.status).toBe(200);
    const options = (await res.json()) as Record<string, never> & {
      challenge: string;
    };
    return { options, cookie: [...pairs(res), cookie].join("; ") };
  };
  const beginAdd = (cookie: string) =>
    begin("/passkey/generate-register-options", cookie);
  const beginSignIn = (cookie?: string) =>
    begin("/passkey/generate-authenticate-options", cookie);

  const add = async (
    cookie: string,
    device = new TestAuthenticator(),
    ceremony: { origin?: string; rpId?: string; verifiesPerson?: boolean } = {},
    extra: object = {},
  ) => {
    const started = await beginAdd(cookie);
    const response = device.register(started.options.challenge, {
      origin: ORIGIN,
      ...ceremony,
    });
    const res = await call("/passkey/verify-registration", {
      cookie: started.cookie,
      body: { response, ...extra },
    });
    return { res, device };
  };

  const signIn = async (
    device: TestAuthenticator,
    ceremony: { origin?: string; rpId?: string; verifiesPerson?: boolean } = {},
    cookie?: string,
  ) => {
    const started = await beginSignIn(cookie);
    const response = device.signIn(started.options.challenge, {
      origin: ORIGIN,
      ...ceremony,
    });
    return call("/passkey/verify-authentication", {
      cookie: started.cookie,
      body: { response },
    });
  };

  const whoIs = async (cookie = "") =>
    (await auth.api.getSession({ headers: new Headers({ cookie }) }))?.user.id;

  const passkeysOf = (userId: string) =>
    db.select().from(passkeys).where(eq(passkeys.userId, userId));

  const makeStale = (userId: string) =>
    db
      .update(sessions)
      .set({ createdAt: new Date(Date.now() - 2 * DAY) })
      .where(eq(sessions.userId, userId));

  const mailsTo = (email: string, kind: string) =>
    sent.filter(([mail, tag]) => mail.to === email && tag.kind === kind);

  describe("adding one", () => {
    it("saves it, names it by date, and emails the owner", async () => {
      const { email, cookie, userId } = await member();
      const { res, device } = await add(cookie);
      expect(res.status).toBe(200);
      const [row] = await passkeysOf(userId);
      // Only what the page shows, never the key or the credential id
      expect(await res.json()).toEqual({
        id: row?.id,
        name: expect.stringMatching(
          /^Passkey added [A-Z][a-z]{2} \d{1,2}, \d{4}$/,
        ),
      });
      expect(row?.credentialID).toBe(device.credentialId);
      expect(sessionCookie(res)).toBeUndefined();
      await expect.poll(() => mailsTo(email, "passkey-added")).toHaveLength(1);
      const [[mail]] = mailsTo(email, "passkey-added") as [[Mail, MailTag]];
      expect(mail.text).toContain(`${ORIGIN}/account`);
      expect(mail.text).toContain(`${ORIGIN}/forgot-password`);
    });

    it("asks the device to store it, and to check who's there", async () => {
      const { cookie } = await member();
      const { options } = await beginAdd(cookie);
      expect(options).toMatchObject({
        rp: { id: "meritory.test", name: "Meritory" },
        authenticatorSelection: {
          residentKey: "required",
          userVerification: "required",
        },
      });
    });

    it("needs a session", async () => {
      const options = await call("/passkey/generate-register-options");
      expect(options.status).toBe(401);
      const { options: other, cookie } = await beginSignIn();
      const res = await call("/passkey/verify-registration", {
        cookie,
        body: {
          response: new TestAuthenticator().register(other.challenge, {
            origin: ORIGIN,
          }),
        },
      });
      expect(res.status).toBe(401);
    });

    it("needs a fresh sign-in, or the password typed again", async () => {
      const { cookie, userId } = await member();
      const started = await beginAdd(cookie);
      await makeStale(userId);
      const options = await call("/passkey/generate-register-options", {
        cookie,
      });
      expect(options.status).toBe(403);
      expect(await options.json()).toMatchObject({ code: "confirm_password" });
      // Options asked for while the sign-in was fresh don't get around it
      const late = await call("/passkey/verify-registration", {
        cookie: started.cookie,
        body: {
          response: new TestAuthenticator().register(
            started.options.challenge,
            { origin: ORIGIN },
          ),
        },
      });
      expect(late.status).toBe(403);
      expect(await passkeysOf(userId)).toEqual([]);

      await db
        .update(sessions)
        .set({ confirmedAt: new Date() })
        .where(eq(sessions.userId, userId));
      expect((await add(cookie)).res.status).toBe(200);
    });

    it.each([
      ["a name", { name: "<script>alert(1)</script>" }],
      ["a second session", { createSession: true }],
    ])("won't take %s along with the answer", async (_label, extra) => {
      const { cookie, userId } = await member();
      const { res } = await add(cookie, undefined, {}, extra);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "ONLY_RESPONSE" });
      expect(sessionCookie(res)).toBeUndefined();
      expect(await passkeysOf(userId)).toEqual([]);
    });

    it.each([
      ["another site", { origin: "https://meritory.example" }],
      ["a subdomain", { origin: "https://evil.meritory.test" }],
      ["another site's key", { rpId: "meritory.example" }],
      ["a device that didn't check who's there", { verifiesPerson: false }],
    ])("refuses %s", async (_label, ceremony) => {
      const { cookie, userId } = await member();
      const { res } = await add(cookie, undefined, ceremony);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(await passkeysOf(userId)).toEqual([]);
    });

    it("takes each answer only once", async () => {
      const { cookie, userId } = await member();
      const started = await beginAdd(cookie);
      const send = (device: TestAuthenticator) =>
        call("/passkey/verify-registration", {
          cookie: started.cookie,
          body: {
            response: device.register(started.options.challenge, {
              origin: ORIGIN,
            }),
          },
        });
      expect((await send(new TestAuthenticator())).status).toBe(200);
      expect((await send(new TestAuthenticator())).status).toBe(400);
      expect(await passkeysOf(userId)).toHaveLength(1);
    });

    it("won't put someone else's started passkey on this account", async () => {
      const theirs = await member();
      const mine = await member();
      const started = await beginAdd(theirs.cookie);
      const challengeOnly = started.cookie
        .split("; ")
        .filter((pair) => !pair.includes("session"));
      const res = await call("/passkey/verify-registration", {
        cookie: [...challengeOnly, mine.cookie].join("; "),
        body: {
          response: new TestAuthenticator().register(
            started.options.challenge,
            { origin: ORIGIN },
          ),
        },
      });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(await passkeysOf(mine.userId)).toEqual([]);
      expect(await passkeysOf(theirs.userId)).toEqual([]);
    });

    it("keeps one passkey to one account", async () => {
      const first = await member();
      const { device } = await add(first.cookie);
      const second = await member();
      const { res } = await add(second.cookie, device);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(await passkeysOf(second.userId)).toEqual([]);
      expect(await whoIs(sessionCookie(await signIn(device)))).toBe(
        first.userId,
      );
    });

    it("stops at the most an account can hold", async () => {
      const { cookie, userId } = await member();
      await db.insert(passkeys).values(
        Array.from({ length: PASSKEY_LIMIT }, () => ({
          userId,
          publicKey: "k",
          credentialID: randomUUID(),
          counter: 0,
          deviceType: "multiDevice",
          backedUp: true,
        })),
      );
      const res = await call("/passkey/generate-register-options", { cookie });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: "PASSKEY_LIMIT_REACHED" });
    });
  });

  describe("settling a new one", () => {
    const save = async (userId: string) => {
      const [row] = await db
        .insert(passkeys)
        .values({
          userId,
          name: "Phone",
          publicKey: "key",
          credentialID: randomUUID(),
          counter: 0,
          deviceType: "multiDevice",
          backedUp: true,
        })
        .returning({ id: passkeys.id });
      return row?.id ?? "";
    };
    const sessionOf = async (userId: string) => {
      const [row] = await db
        .select({ id: sessions.id })
        .from(sessions)
        .where(eq(sessions.userId, userId));
      return row?.id ?? "";
    };

    it("removes it when the session ended while it was being saved", async () => {
      const { userId } = await member();
      const sessionId = await sessionOf(userId);
      await db.delete(sessions).where(eq(sessions.userId, userId));
      const id = await save(userId);
      expect(await settleNewPasskey(db, { id, userId, sessionId })).toBe(
        "signed_out",
      );
      expect(await passkeysOf(userId)).toEqual([]);
    });

    it("holds the limit when several are saved at once", async () => {
      const { userId } = await member();
      const sessionId = await sessionOf(userId);
      for (let i = 1; i < PASSKEY_LIMIT; i++) await save(userId);
      const last = await Promise.all([save(userId), save(userId)]);
      const settled = await Promise.all(
        last.map((id) => settleNewPasskey(db, { id, userId, sessionId })),
      );
      expect(settled.sort()).toEqual(["kept", "limit"]);
      expect(await passkeysOf(userId)).toHaveLength(PASSKEY_LIMIT);
    });

    it("holds the limit when two answers arrive together", async () => {
      const { cookie, userId } = await member();
      for (let i = 1; i < PASSKEY_LIMIT; i++) await save(userId);
      const results = await Promise.all([add(cookie), add(cookie)]);
      expect(results.map(({ res }) => res.status).sort()).toEqual([200, 409]);
      expect(await passkeysOf(userId)).toHaveLength(PASSKEY_LIMIT);
    });

    it("never touches another account's", async () => {
      const [mine, theirs] = [await member(), await member()];
      const kept = await save(theirs.userId);
      const id = await save(mine.userId);
      expect(
        await settleNewPasskey(db, {
          id,
          userId: mine.userId,
          sessionId: randomUUID(),
        }),
      ).toBe("signed_out");
      expect((await passkeysOf(theirs.userId)).map((row) => row.id)).toEqual([
        kept,
      ]);
    });
  });

  describe("signing in with one", () => {
    it("signs in, without saying which passkeys exist", async () => {
      const { cookie, userId } = await member();
      const { device } = await add(cookie);
      const { options } = await beginSignIn();
      expect(JSON.stringify(options)).not.toContain(device.credentialId);
      expect(options).toMatchObject({ userVerification: "required" });
      const res = await signIn(device);
      expect(res.status).toBe(200);
      const signedIn = sessionCookie(res) ?? "";
      expect(await whoIs(signedIn)).toBe(userId);
      // The body never carries what the cookie holds
      const token = decodeURIComponent(signedIn.split("=")[1] ?? "").split(
        ".",
      )[0];
      expect(await res.text()).not.toContain(token);
    });

    it("refuses one that was deleted, with its own code", async () => {
      const { cookie, userId } = await member();
      const { device } = await add(cookie);
      const [row] = await passkeysOf(userId);
      expect(await methods.deletePasskey(userId, row?.id ?? "")).toBe(
        "deleted",
      );
      const res = await signIn(device);
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ code: "PASSKEY_NOT_FOUND" });
      expect(sessionCookie(res)).toBeUndefined();
    });

    it.each([
      ["another site", { origin: "https://meritory.example" }],
      ["another site's key", { rpId: "meritory.example" }],
      ["a device that didn't check who's there", { verifiesPerson: false }],
    ])("refuses %s", async (_label, ceremony) => {
      const { cookie } = await member();
      const { device } = await add(cookie);
      const res = await signIn(device, ceremony);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(sessionCookie(res)).toBeUndefined();
    });

    it("refuses a signature from a different key", async () => {
      const { cookie } = await member();
      const { device } = await add(cookie);
      const { options, cookie: started } = await beginSignIn();
      const forged = {
        ...new TestAuthenticator().signIn(options.challenge, {
          origin: ORIGIN,
        }),
        id: device.credentialId,
        rawId: device.credentialId,
      };
      const res = await call("/passkey/verify-authentication", {
        cookie: started,
        body: { response: forged },
      });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(sessionCookie(res)).toBeUndefined();
    });

    it("takes each answer only once", async () => {
      const { cookie } = await member();
      const { device } = await add(cookie);
      const { options, cookie: started } = await beginSignIn();
      const send = () =>
        call("/passkey/verify-authentication", {
          cookie: started,
          body: {
            response: device.signIn(options.challenge, { origin: ORIGIN }),
          },
        });
      expect((await send()).status).toBe(200);
      const again = await send();
      expect(again.status).toBe(400);
      expect(sessionCookie(again)).toBeUndefined();
    });

    it("answers bad input without a session or a crash", async () => {
      const { cookie } = await beginSignIn();
      for (const response of [
        {},
        { id: "' OR 1=1 --", response: {} },
        { id: { $ne: null }, response: { clientDataJSON: "e30" } },
        { id: ["a", "b"], response: { clientDataJSON: "not base64 %%%" } },
      ]) {
        const res = await call("/passkey/verify-authentication", {
          cookie,
          body: { response },
        });
        expect(res.status).toBeGreaterThanOrEqual(400);
        expect(res.status).toBeLessThan(500);
        expect(sessionCookie(res)).toBeUndefined();
      }
    });
  });

  describe("confirming it's you with one", () => {
    it("replaces the session in this browser with a fresh one", async () => {
      const { cookie, userId } = await member();
      const { device } = await add(cookie);
      await makeStale(userId);
      const res = await signIn(device, {}, cookie);
      expect(res.status).toBe(200);
      const fresh = sessionCookie(res) ?? "";
      expect(await whoIs(fresh)).toBe(userId);
      expect(await whoIs(cookie)).toBeUndefined();
      expect((await add(fresh)).res.status).toBe(200);
    });

    it("offers only this account's passkeys", async () => {
      const { cookie } = await member();
      const { device } = await add(cookie);
      const { options } = await beginSignIn(cookie);
      expect(options).toMatchObject({
        allowCredentials: [{ id: device.credentialId }],
      });
    });

    it("refuses another account's passkey, so nothing waiting runs on it", async () => {
      const theirs = await member();
      const { device } = await add(theirs.cookie);
      const mine = await member();
      const res = await signIn(device, {}, mine.cookie);
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: "PASSKEY_OTHER_ACCOUNT" });
      expect(sessionCookie(res)).toBeUndefined();
      expect(await whoIs(mine.cookie)).toBe(mine.userId);
    });
  });

  describe("managing them", () => {
    const only = async (userId: string) =>
      (await methods.list(userId)).passkeys[0];

    /** An account whose passkeys are its only way in */
    const passkeyOnly = async (count = 1) => {
      const account = await member();
      for (let i = 0; i < count; i++) await add(account.cookie);
      await db.delete(accounts).where(eq(accounts.userId, account.userId));
      return account;
    };

    it("lists a name and a date, with nothing from the key", async () => {
      const { cookie, userId } = await member();
      await add(cookie);
      const list = await methods.list(userId);
      expect(list.passkeys).toEqual([
        {
          id: expect.any(String),
          name: expect.stringMatching(/^Passkey added /),
          addedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
        },
      ]);
    });

    it("renames only the owner's", async () => {
      const { cookie, userId } = await member();
      const other = await member();
      await add(cookie);
      const { id = "", name } = (await only(userId)) ?? {};
      expect(await methods.renamePasskey(other.userId, id, "Mine now")).toBe(
        false,
      );
      expect((await only(userId))?.name).toBe(name);
      expect(await methods.renamePasskey(userId, id, "  Phone  ")).toBe(true);
      expect((await only(userId))?.name).toBe("Phone");
    });

    it("deletes only the owner's, and emails them", async () => {
      const { email, cookie, userId } = await member();
      const other = await member();
      await add(cookie);
      const { id = "" } = (await only(userId)) ?? {};
      expect(await methods.deletePasskey(other.userId, id)).toBe("not_found");
      expect(await passkeysOf(userId)).toHaveLength(1);
      expect(await methods.deletePasskey(userId, id)).toBe("deleted");
      expect(await passkeysOf(userId)).toEqual([]);
      expect(await methods.deletePasskey(userId, id)).toBe("not_found");
      await expect
        .poll(() => mailsTo(email, "passkey-deleted"))
        .toHaveLength(1);
      expect(mailsTo(other.email, "passkey-deleted")).toEqual([]);
    });

    it("keeps the only way in", async () => {
      const { userId } = await passkeyOnly();
      const { id = "" } = (await only(userId)) ?? {};
      expect(await methods.deletePasskey(userId, id)).toBe("last_method");
      expect(await passkeysOf(userId)).toHaveLength(1);
    });

    it("keeps one when two are deleted at once", async () => {
      const { userId } = await passkeyOnly(2);
      const rows = await passkeysOf(userId);
      const results = await Promise.all(
        rows.map(({ id }) => methods.deletePasskey(userId, id)),
      );
      expect(results.sort()).toEqual(["deleted", "last_method"]);
      expect(await passkeysOf(userId)).toHaveLength(1);
    });

    it("counts as a way in when GitHub is unlinked", async () => {
      const { userId } = await passkeyOnly();
      await db
        .insert(accounts)
        .values({ userId, providerId: "github", accountId: randomUUID() });
      expect(await methods.unlink(userId, "github")).toBe("unlinked");
    });

    it.each([
      "/passkey/list-user-passkeys",
      "/passkey/delete-passkey",
      "/passkey/update-passkey",
    ])("turns off Better Auth's own %s", async (path) => {
      const { cookie, userId } = await member();
      await add(cookie);
      const { id } = (await only(userId)) ?? {};
      const body = path.includes("list") ? undefined : { id, name: "x" };
      const res = await call(path, { cookie, ...(body && { body }) });
      expect(res.status).toBe(404);
      expect((await only(userId))?.id).toBe(id);
    });
  });

  describe("choosing a new password by email", () => {
    /** Asks for the link and uses it. Returns both emails' text. */
    const reset = async (email: string) => {
      const textOf = async (kind: string) => {
        await expect.poll(() => mailsTo(email, kind)).toHaveLength(1);
        const [[mail]] = mailsTo(email, kind) as [[Mail, MailTag]];
        return mail.text.replace(/\s+/g, " ");
      };
      await call("/request-password-reset", { body: { email } });
      const asked = await textOf("reset-password");
      const token = /reset-password\/([\w-]+)/.exec(asked)?.[1];
      const res = await call("/reset-password", {
        body: { token, newPassword: "copper lantern orchard seventeen" },
      });
      expect(res.status).toBe(200);
      return { asked, changed: await textOf("password-changed") };
    };

    it("removes every passkey, since the old password could have added them", async () => {
      const { email, cookie, userId } = await member();
      const { device } = await add(cookie);
      const { asked, changed } = await reset(email);
      expect(asked).toContain("removes your passkeys");
      expect(changed).toContain("we also removed its passkeys");
      expect(await passkeysOf(userId)).toEqual([]);
      expect((await signIn(device)).status).toBe(401);
      expect(await whoIs(cookie)).toBeUndefined();
    });

    it("keeps them when it's the account's first password", async () => {
      const { email, cookie, userId } = await member();
      const { device } = await add(cookie);
      await db.delete(accounts).where(eq(accounts.userId, userId));
      const { asked, changed } = await reset(email);
      expect(asked).not.toContain("passkeys");
      expect(changed).toContain("Any passkeys on your account still work.");
      expect((await signIn(device)).status).toBe(200);
    });

    it("says nothing about passkeys without any", async () => {
      const { email } = await member();
      const { asked, changed } = await reset(email);
      expect(`${asked} ${changed}`).not.toContain("passkeys");
    });
  });

  it("limits tries from one address", async () => {
    const limited = createAuth({ ...config, rateLimit: true });
    const { cookie } = await beginSignIn();
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await call("/passkey/verify-authentication", {
        cookie,
        body: { response: {} },
        from: limited,
      });
      statuses.push(res.status);
    }
    expect(statuses.at(0)).toBe(400);
    expect(statuses.at(-1)).toBe(429);
  });

  it("goes with the account, along with a check still waiting", async () => {
    const { cookie, userId } = await member();
    await add(cookie);
    await beginAdd(cookie);
    const waiting = () =>
      db
        .select({ id: verifications.id })
        .from(verifications)
        .where(like(verifications.value, `%${userId}%`));
    expect((await waiting()).length).toBeGreaterThan(0);
    await createAccountDeletion({
      db,
      auth,
      mailer,
      webOrigin: ORIGIN,
      log,
    } as never).delete(userId);
    expect(await passkeysOf(userId)).toEqual([]);
    expect(await waiting()).toEqual([]);
  });

  it("clears checks nobody finished, once their time has passed", async () => {
    const { cookie, userId } = await member();
    await beginAdd(cookie);
    const mine = and(
      like(verifications.value, PASSKEY_CHALLENGE_VALUES[0] ?? ""),
      like(verifications.value, `%${userId}%`),
    );
    const [check, ...others] = await db
      .select()
      .from(verifications)
      .where(mine);
    expect(others).toEqual([]);
    const inSixMinutes = Date.now() + 6 * 60 * 1000;
    expect(check?.expiresAt.getTime()).toBeLessThan(inSixMinutes);
    // Long before any other test file's rows, since this clears the whole database
    const expiresAt = new Date("2000-01-01T00:00:00.000Z");
    await db.update(verifications).set({ expiresAt }).where(mine);
    await purgeExpired(db, expiresAt);
    expect(await db.select().from(verifications).where(mine)).toHaveLength(1);
    await purgeExpired(db, new Date(expiresAt.getTime() + 1000));
    expect(await db.select().from(verifications).where(mine)).toEqual([]);
  });
});
