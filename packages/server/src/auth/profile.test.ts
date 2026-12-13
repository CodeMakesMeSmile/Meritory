import { randomUUID } from "node:crypto";
import { ATTACKS, CONTROL_ATTACKS } from "@meritory/security-testing";
import { eq, inArray, like } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import {
  accounts,
  rateLimits,
  sessions,
  users,
  verifications,
} from "../db/schema.ts";
import type { Mail } from "../mail/mailer.ts";
import { NOTICE_PREFIX } from "./account-limits.ts";
import { createAuth } from "./auth.ts";

const url = process.env.TEST_DATABASE_URL;

const ORIGIN = "https://meritory.test";
const PASSWORD = "violet harbor tractor sandwich";
const NEW_PASSWORD = "copper lantern meadow quartz";
const APPROVE = "Approve your new email for Meritory";
const IN_USE = "Someone tried to use your email on Meritory";
const CONFIRM_NEW = "Confirm your new email for Meritory";
const CHANGED = "Your Meritory email was changed";
const RESET = "Reset your Meritory password";
const DAY = 24 * 60 * 60 * 1000;

// Emails go out after the response, so tests wait for them
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

describe.skipIf(!url)("profile changes against Postgres", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const sent: Mail[] = [];
  const auth = createAuth({
    db,
    secret: "x".repeat(32),
    baseUrl: `${ORIGIN}/api/v1/auth`,
    webOrigin: ORIGIN,
    appScheme: "app.meritory.mobile://",
    mailer: { send: async (mail: Mail) => void sent.push(mail) },
    log: { error: () => {} },
    rateLimit: false,
  });

  const post = (path: string, body: object, headers: Record<string, string>) =>
    auth.handler(
      new Request(`${ORIGIN}/api/v1/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          ...headers,
        },
        body: JSON.stringify(body),
      }),
    );

  const newAccount = async () => {
    const email = `profile-${randomUUID()}@meritory.test`;
    await post(
      "/sign-up/email",
      { name: "Rowan", email, password: PASSWORD },
      {},
    );
    await db
      .update(users)
      .set({ emailVerified: true })
      .where(eq(users.email, email));
    const res = await post("/sign-in/email", { email, password: PASSWORD }, {});
    const cookie = res.headers
      .getSetCookie()
      .map((value) => value.split(";")[0] ?? "")
      .find((pair) => pair.includes("better-auth.session_token="));
    if (!cookie) throw new Error("no session cookie");
    return { email, cookie };
  };

  const signIn = async (email: string) => {
    const res = await post("/sign-in/email", { email, password: PASSWORD }, {});
    const cookie = res.headers
      .getSetCookie()
      .map((value) => value.split(";")[0] ?? "")
      .find((pair) => pair.includes("better-auth.session_token="));
    return { status: res.status, cookie };
  };

  const linkIn = (mail: Mail | undefined) => {
    const link = mail?.text.match(
      /https:\/\/\S+\/confirm-email\?token=\S+/,
    )?.[0];
    if (!link) throw new Error("no link in the email");
    return link;
  };

  // The approval email opens our page, which posts the token from its address
  const approvalTokenIn = (mail: Mail | undefined) => {
    const link = mail?.text.match(
      /https:\/\/\S+\/approve-email-change\?token=\S+/,
    )?.[0];
    const token = link ? new URL(link).searchParams.get("token") : null;
    if (!token) throw new Error("no approval link in the email");
    return token;
  };

  const approveWith = (token: unknown, cookie?: string) =>
    post("/approve-email-change", { token }, cookie ? { cookie } : {});

  const verifyLink = (token: string) =>
    `${ORIGIN}/api/v1/auth/verify-email?token=${encodeURIComponent(token)}`;

  // Where an emailed link ends up: a press on our page, or a redirect for an address Better Auth serves
  const open = async (link: string, cookie?: string) => {
    const url = new URL(link);
    if (url.pathname !== "/confirm-email") {
      const res = await auth.handler(
        new Request(link, { headers: cookie ? { cookie } : {} }),
      );
      expect(res.status).toBe(302);
      return res.headers.get("location");
    }
    expect(url.searchParams.get("change")).toBe("1");
    const res = await post(
      "/confirm-email",
      { token: url.searchParams.get("token") },
      cookie ? { cookie } : {},
    );
    if (res.ok) expect(await res.json()).toEqual({ status: "changed" });
    else expect(res.status).toBe(400);
    return res.ok ? "/account?email=changed" : "/account?email=failed";
  };

  const sessionAlive = async (cookie: string) =>
    (await auth.api.getSession({
      headers: new Headers({ cookie }),
      query: { disableCookieCache: true },
    })) !== null;

  // Asks for the change and approves it, so the new address has its link
  const approve = async (cookie: string, email: string, next: string) => {
    expect((await changeEmail(cookie, next)).status).toBe(200);
    const approval = await waitForMail(email, APPROVE);
    const res = await approveWith(approvalTokenIn(approval), cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "approved" });
    return linkIn(await waitForMail(next, CONFIRM_NEW));
  };

  const requestReset = async (email: string) => {
    await post("/request-password-reset", { email }, {});
    const mail = await waitForMail(email, RESET);
    const token = mail?.text.match(/\/reset-password\/([^?\s]+)/)?.[1];
    if (!token) throw new Error("no reset link in the email");
    return token;
  };

  const resetWith = (token: string) =>
    post("/reset-password", { token, newPassword: NEW_PASSWORD }, {});

  const freshEmail = () => `profile-${randomUUID()}@meritory.test`;

  const mailsTo = (to: string, subject: string) =>
    sent.filter((mail) => mail.to === to && mail.subject === subject);

  // Mail goes out after the response, so wait until it arrives
  const waitForMail = async (to: string, subject: string, count = 1) => {
    await expect.poll(() => mailsTo(to, subject).length).toBe(count);
    return mailsTo(to, subject).at(-1);
  };

  const emailOf = async (email: string) => {
    const [row] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.email, email));
    return row?.email;
  };

  const idOf = async (email: string) => {
    const [row] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email));
    if (!row) throw new Error("no such account");
    return row.id;
  };

  const makeStale = async (email: string) =>
    db
      .update(sessions)
      .set({ createdAt: new Date(Date.now() - 2 * DAY) })
      .where(eq(sessions.userId, await idOf(email)));

  const changeEmail = (cookie: string, newEmail: unknown) =>
    post("/change-email", { newEmail }, { cookie });

  const nameOf = async (email: string) => {
    const [row] = await db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.email, email));
    return row?.name;
  };

  afterAll(async () => {
    const mine = await db
      .select({ id: users.id })
      .from(users)
      .where(like(users.email, "profile-%@meritory.test"));
    if (mine.length > 0) {
      await db.delete(verifications).where(
        inArray(
          verifications.identifier,
          mine.map(({ id }) => `email-link:${id}`),
        ),
      );
      await db.delete(rateLimits).where(
        inArray(
          rateLimits.key,
          mine.map(({ id }) => `${NOTICE_PREFIX}email-in-use|${id}`),
        ),
      );
    }
    await db.delete(users).where(like(users.email, "profile-%@meritory.test"));
    await database.close();
  });

  describe("change name", () => {
    it("saves the trimmed name and puts it in the session", async () => {
      const { email, cookie } = await newAccount();
      const res = await post("/update-user", { name: "  Annie  " }, { cookie });
      expect(res.status).toBe(200);
      expect(await nameOf(email)).toBe("Annie");
      const found = await auth.api.getSession({
        headers: new Headers({ cookie }),
        query: { disableCookieCache: true },
      });
      expect(found?.user.name).toBe("Annie");
    });

    it.each(["", "   ", ...CONTROL_ATTACKS])(
      "refuses the name %j and keeps the old one",
      async (name) => {
        const { email, cookie } = await newAccount();
        const res = await post("/update-user", { name }, { cookie });
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ code: "NAME_INVALID" });
        expect(await nameOf(email)).toBe("Rowan");
      },
    );

    it("refuses anything besides the name", async () => {
      const { email, cookie } = await newAccount();
      for (const body of [
        { name: "Annie", image: "javascript:alert(1)" },
        { image: "https://evil.example/a.png" },
        { name: "Annie", email: "other@meritory.test" },
        { name: "Annie", emailVerified: false },
      ]) {
        const res = await post("/update-user", body, { cookie });
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ code: "ONLY_NAME" });
      }
      expect(await nameOf(email)).toBe("Rowan");
    });

    it("refuses a name over 100 characters and keeps the old one", async () => {
      const { email, cookie } = await newAccount();
      const res = await post(
        "/update-user",
        { name: "a".repeat(101) },
        { cookie },
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        code: "NAME_INVALID",
        message: "Use 100 characters or fewer.",
      });
      expect(await nameOf(email)).toBe("Rowan");
      const padded = await post(
        "/update-user",
        { name: `  ${"a".repeat(100)}  ` },
        { cookie },
      );
      expect(padded.status).toBe(200);
      expect(await nameOf(email)).toBe("a".repeat(100));
    });

    it.each(ATTACKS)("stores the name %j exactly", async (name) => {
      const { email, cookie } = await newAccount();
      const res = await post("/update-user", { name }, { cookie });
      expect(res.status).toBe(200);
      expect(await nameOf(email)).toBe(name.trim());
    });

    it("needs a session and our own site", async () => {
      const { email, cookie } = await newAccount();
      const signedOut = await post("/update-user", { name: "Annie" }, {});
      expect(signedOut.status).toBe(401);
      for (const origin of ["https://evil.example", "null"]) {
        const res = await post(
          "/update-user",
          { name: "Annie" },
          { cookie, origin },
        );
        expect(res.status).toBe(403);
      }
      expect(await nameOf(email)).toBe("Rowan");
    });
  });

  describe("start an email change", () => {
    it("asks the current address to approve, and changes nothing yet", async () => {
      const { email, cookie } = await newAccount();
      const next = freshEmail();
      const res = await changeEmail(cookie, next);
      expect(res.status).toBe(200);
      const approval = await waitForMail(email, APPROVE);
      expect(approval?.text).toContain(next);
      expect(approval?.text).toContain(`${ORIGIN}/approve-email-change?token=`);
      expect(approval?.text).not.toContain("/verify-email");
      expect(sent.filter((mail) => mail.to === next)).toEqual([]);
      expect(await emailOf(email)).toBe(email);
    });

    it("asks to confirm it's you when the sign-in is over a day old", async () => {
      const { email, cookie } = await newAccount();
      await makeStale(email);
      const res = await changeEmail(cookie, freshEmail());
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: "confirm_password" });
      await settle();
      expect(mailsTo(email, APPROVE)).toEqual([]);
    });

    it("answers the same for a taken address, and tells its owner instead", async () => {
      const asker = await newAccount();
      const owner = await newAccount();
      const free = await changeEmail(asker.cookie, freshEmail());
      const taken = await changeEmail(asker.cookie, owner.email.toUpperCase());
      expect(taken.status).toBe(free.status);
      expect(await taken.json()).toEqual(await free.json());
      const notice = await waitForMail(owner.email, IN_USE);
      // Both emails are sent in the background, so wait for each
      await waitForMail(asker.email, APPROVE);
      await settle();
      // Only the free address got an approval link
      expect(mailsTo(asker.email, APPROVE)).toHaveLength(1);
      expect(notice?.text).toContain(`${ORIGIN}/sign-in`);
      expect(await emailOf(owner.email)).toBe(owner.email);
    });

    it("tells a taken address's owner once a minute, and answers the same each time", async () => {
      const asker = await newAccount();
      const owner = await newAccount();
      const first = await changeEmail(asker.cookie, owner.email);
      await waitForMail(owner.email, IN_USE);
      const again = await changeEmail(asker.cookie, owner.email);
      expect(again.status).toBe(first.status);
      expect(await again.json()).toEqual(await first.json());
      await settle();
      expect(mailsTo(owner.email, IN_USE)).toHaveLength(1);
    });

    it("says when it's already the account's email", async () => {
      const { email, cookie } = await newAccount();
      for (const same of [email, email.toUpperCase()]) {
        const res = await changeEmail(cookie, same);
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ code: "SAME_EMAIL" });
      }
      await settle();
      expect(mailsTo(email, APPROVE)).toEqual([]);
      expect(mailsTo(email, IN_USE)).toEqual([]);
    });

    it.each([
      "",
      "not-an-email",
      "rowan@meritory.test\r\nBcc: someone@evil.example",
      42,
    ])("refuses %j and sends nothing", async (newEmail) => {
      const { email, cookie } = await newAccount();
      const res = await changeEmail(cookie, newEmail);
      expect(res.status).toBe(400);
      await settle();
      expect(mailsTo(email, APPROVE)).toEqual([]);
    });

    it("needs a session and our own site", async () => {
      const { email, cookie } = await newAccount();
      const signedOut = await post(
        "/change-email",
        { newEmail: freshEmail() },
        {},
      );
      expect(signedOut.status).toBe(401);
      for (const origin of ["https://evil.example", "null"]) {
        const res = await post(
          "/change-email",
          { newEmail: freshEmail() },
          { cookie, origin },
        );
        expect(res.status).toBe(403);
      }
      await settle();
      expect(mailsTo(email, APPROVE)).toEqual([]);
    });
  });

  describe("finish an email change", () => {
    it("moves the account only after both links, and signs out other devices", async () => {
      const { email, cookie } = await newAccount();
      const elsewhere = await signIn(email);
      const next = freshEmail();
      const finish = await approve(cookie, email, next);
      // Approving alone changes nothing
      expect(await emailOf(email)).toBe(email);
      expect(mailsTo(next, CONFIRM_NEW)[0]?.text).not.toContain(
        "finish signing up",
      );

      expect(await open(finish, cookie)).toBe("/account?email=changed");
      const [row] = await db
        .select({ email: users.email, emailVerified: users.emailVerified })
        .from(users)
        .where(eq(users.email, next));
      expect(row).toEqual({ email: next, emailVerified: true });
      expect(await sessionAlive(cookie)).toBe(true);
      expect(await sessionAlive(elsewhere.cookie ?? "")).toBe(false);

      const notice = await waitForMail(email, CHANGED);
      expect(notice?.text).toContain(next);
      expect(notice?.text).not.toContain("forgot-password");

      expect((await signIn(next)).status).toBe(200);
      expect((await signIn(email)).status).toBe(401);
    });

    it("signs out every device when the last link opens without a session", async () => {
      const { email, cookie } = await newAccount();
      const finish = await approve(cookie, email, freshEmail());
      expect(await open(finish)).toBe("/account?email=changed");
      expect(await sessionAlive(cookie)).toBe(false);
    });

    it("keeps linked GitHub and Google sign-ins", async () => {
      const { email, cookie } = await newAccount();
      const userId = await idOf(email);
      await db
        .insert(accounts)
        .values({ accountId: "4242", providerId: "github", userId });
      const finish = await approve(cookie, email, freshEmail());
      expect(await open(finish, cookie)).toBe("/account?email=changed");
      const linked = await db
        .select({ accountId: accounts.accountId })
        .from(accounts)
        .where(eq(accounts.userId, userId));
      expect(linked).toContainEqual({ accountId: "4242" });
    });

    it("lets each link work once", async () => {
      const { email, cookie } = await newAccount();
      const next = freshEmail();
      const finish = await approve(cookie, email, next);
      const approval = approvalTokenIn(mailsTo(email, APPROVE).at(-1));
      const again = await approveWith(approval, cookie);
      expect(again.status).toBe(400);
      expect(await again.json()).toMatchObject({ code: "INVALID_TOKEN" });
      expect(await open(verifyLink(approval), cookie)).toBe(
        "/account?email=failed",
      );
      await settle();
      expect(mailsTo(next, CONFIRM_NEW)).toHaveLength(1);
      expect(await open(finish, cookie)).toBe("/account?email=changed");
      expect(await open(finish, cookie)).toBe("/account?email=failed");
    });

    it("approves only from the page, so opening the link changes nothing", async () => {
      const { email, cookie } = await newAccount();
      const next = freshEmail();
      await changeEmail(cookie, next);
      const approval = approvalTokenIn(await waitForMail(email, APPROVE));
      for (const who of [cookie, undefined]) {
        expect(await open(verifyLink(approval), who)).toBe(
          "/account?email=failed",
        );
      }
      await settle();
      expect(mailsTo(next, CONFIRM_NEW)).toEqual([]);
      // Opening it didn't use it up, so the page still works
      expect((await approveWith(approval)).status).toBe(200);
      await waitForMail(next, CONFIRM_NEW);
    });

    it("refuses the new address's link on the approve route, and still finishes with it", async () => {
      const { email, cookie } = await newAccount();
      const next = freshEmail();
      const finish = await approve(cookie, email, next);
      const token = new URL(finish).searchParams.get("token");
      const res = await approveWith(token, cookie);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "INVALID_TOKEN" });
      expect(await open(finish, cookie)).toBe("/account?email=changed");
      expect(await emailOf(next)).toBe(next);
    });

    it("refuses an approval from a browser signed in to another account", async () => {
      const { email, cookie } = await newAccount();
      const other = await newAccount();
      const next = freshEmail();
      await changeEmail(cookie, next);
      const approval = approvalTokenIn(await waitForMail(email, APPROVE));
      const res = await approveWith(approval, other.cookie);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "INVALID_TOKEN" });
      await settle();
      expect(mailsTo(next, CONFIRM_NEW)).toEqual([]);
    });

    it("cancels an older request when a newer one is made", async () => {
      const { email, cookie } = await newAccount();
      await changeEmail(cookie, freshEmail());
      const older = approvalTokenIn(await waitForMail(email, APPROVE));
      await changeEmail(cookie, freshEmail());
      await waitForMail(email, APPROVE, 2);
      expect((await approveWith(older, cookie)).status).toBe(400);
      expect(await emailOf(email)).toBe(email);
    });

    it("fails when someone takes the address before the last link", async () => {
      const { email, cookie } = await newAccount();
      const next = freshEmail();
      const finish = await approve(cookie, email, next);
      await post(
        "/sign-up/email",
        { name: "Sam", email: next, password: PASSWORD },
        {},
      );
      expect(await open(finish, cookie)).toBe("/account?email=failed");
      expect(await emailOf(email)).toBe(email);
      await settle();
      expect(mailsTo(email, CHANGED)).toEqual([]);
    });

    it("cancels a reset link sent to the old address", async () => {
      const { email, cookie } = await newAccount();
      const token = await requestReset(email);
      const next = freshEmail();
      const finish = await approve(cookie, email, next);
      expect(await open(finish, cookie)).toBe("/account?email=changed");
      const res = await resetWith(token);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "INVALID_TOKEN" });
      expect((await signIn(next)).status).toBe(200);
    });

    it("is cancelled by a password reset", async () => {
      const { email, cookie } = await newAccount();
      const finish = await approve(cookie, email, freshEmail());
      expect((await resetWith(await requestReset(email))).status).toBe(200);
      expect(await open(finish)).toBe("/account?email=failed");
      expect(await emailOf(email)).toBe(email);
    });

    it("is cancelled by a password change", async () => {
      const { email, cookie } = await newAccount();
      const finish = await approve(cookie, email, freshEmail());
      const changed = await post(
        "/change-password",
        { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
        { cookie },
      );
      expect(changed.status).toBe(200);
      expect(await open(finish)).toBe("/account?email=failed");
      expect(await emailOf(email)).toBe(email);
    });

    it("survives a password change that was refused", async () => {
      const { email, cookie } = await newAccount();
      const next = freshEmail();
      const finish = await approve(cookie, email, next);
      const refused = await post(
        "/change-password",
        { currentPassword: "not the password", newPassword: NEW_PASSWORD },
        { cookie },
      );
      expect(refused.status).toBe(400);
      expect(await open(finish, cookie)).toBe("/account?email=changed");
    });

    it("sends a forged change link to the failed page", async () => {
      const { email } = await newAccount();
      const payload = Buffer.from(
        JSON.stringify({
          email,
          updateTo: freshEmail(),
          userId: await idOf(email),
          requestType: "change-email-verification",
        }),
      ).toString("base64url");
      const forged = `${ORIGIN}/api/v1/auth/verify-email?token=e30.${payload}.sig`;
      expect(await open(forged)).toBe("/account?email=failed");
      expect(await emailOf(email)).toBe(email);
    });

    it("refuses the last link in a browser signed in to another account", async () => {
      const { email, cookie } = await newAccount();
      const other = await newAccount();
      const finish = await approve(cookie, email, freshEmail());
      expect(await open(finish, other.cookie)).toBe("/account?email=failed");
      expect(await emailOf(email)).toBe(email);
    });
  });
});
