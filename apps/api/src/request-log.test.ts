import { createHmac } from "node:crypto";
import {
  type AuthLogger,
  createAuth,
  createDatabase,
  createSessionLookup,
} from "@meritory/server";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.ts";
import { loggedUrl, loggerOptions } from "./request-log.ts";

describe("logged addresses", () => {
  it.each([
    ["/v1/auth/verify-email?token=SECRET", "/v1/auth/verify-email"],
    [
      "/v1/auth/reset-password/SECRET?callbackURL=/reset",
      "/v1/auth/reset-password/[token]",
    ],
    [
      "/v1/auth/callback/google?code=SECRET&state=SECRET",
      "/v1/auth/callback/google",
    ],
    ["/v1/auth/reset-password", "/v1/auth/reset-password"],
    [
      "/v1/practice-emails/unsubscribe/v1.summary.SECRET.SECRET",
      "/v1/practice-emails/unsubscribe/[token]",
    ],
    [
      "/v1/practice-emails/unsubscribe/SECRET/SECRET?SECRET",
      "/v1/practice-emails/unsubscribe/[token]",
    ],
    // The router decodes an escaped letter, so the link still works and must still be masked
    [
      "/v1/practice-emails/unsubscrib%65/v1.summary.SECRET.SECRET",
      "/v1/practice-emails/unsubscribe/[token]",
    ],
    [
      "/v1/practice-emails/UNSUBSCRIBE/v1.summary.SECRET.SECRET",
      "/v1/practice-emails/UNSUBSCRIBE/[token]",
    ],
    ["/v1/auth/r%65set-password/SECRET", "/v1/auth/reset-password/[token]"],
    // A malformed escape is logged as it came
    ["/v1/health/%zz", "/v1/health/%zz"],
    ["/v1/health/live", "/v1/health/live"],
  ])("writes %s as %s", (url, logged) => {
    expect(loggedUrl(url)).toBe(logged);
  });
});

describe("the request log", () => {
  let app: ReturnType<typeof Fastify> | undefined;

  afterEach(async () => {
    await app?.close();
  });

  it("holds no token from a sign-in link", async () => {
    const lines: string[] = [];
    app = Fastify({
      logger: loggerOptions("info", { write: (line) => lines.push(line) }),
    });
    app.get("/*", async () => "ok");

    for (const url of [
      "/v1/auth/verify-email?token=SECRET-CONFIRM",
      "/v1/auth/reset-password/SECRET-RESET?callbackURL=%2Freset",
      "/v1/auth/callback/google?code=SECRET-CODE&state=SECRET-STATE",
      "/v1/practice-emails/unsubscribe/v1.summary.SECRET-ID.SECRET-MAC",
    ]) {
      await app.inject(url);
    }

    const log = lines.join("");
    expect(log).toContain("/v1/auth/verify-email");
    expect(log).toContain("/v1/auth/reset-password/[token]");
    expect(log).toContain("/v1/auth/callback/google");
    expect(log).toContain("/v1/practice-emails/unsubscribe/[token]");
    expect(log).not.toContain("SECRET");
  });

  it("holds no token, email, or answer when the database is down", async () => {
    const lines: string[] = [];
    const consoles = (["log", "warn", "error"] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation((...args) => {
        lines.push(args.map(String).join(" "));
      }),
    );
    const origin = "https://meritory.test";
    const database = createDatabase("postgres://meritory@127.0.0.1:1/none");
    const log: AuthLogger = {
      error: (details, message) => app?.log.error(details, message),
      warn: (details, message) => app?.log.warn(details, message),
    };
    const auth = createAuth({
      db: database.db,
      secret: "x".repeat(32),
      baseUrl: `${origin}/api/v1/auth`,
      webOrigin: origin,
      appScheme: "app.meritory.mobile://",
      mailer: { send: async () => {} },
      log,
      rateLimit: false,
    });
    const unused = {} as never;
    app = (await buildApp(
      {
        pingDatabase: database.ping,
        handleAuth: auth.handler,
        publicApiUrl: `${origin}/api`,
        webOrigin: origin,
        currentSession: createSessionLookup(auth),
        accountSessions: unused,
        signInMethods: unused,
        accountDeletion: unused,
        dataExport: unused,
        content: { hash: "none", text: "{}", chapters: [] },
        recall: unused,
        practice: unused,
        mistakes: unused,
        marks: unused,
        record: unused,
        ranks: unused,
        stamps: unused,
      },
      { logger: loggerOptions("info", { write: (line) => lines.push(line) }) },
    )) as unknown as typeof app;

    const { authCookies } = await auth.$context;
    const signed = `SECRET-SESSION.${createHmac("sha256", "x".repeat(32))
      .update("SECRET-SESSION")
      .digest("base64")}`;
    const me = await app?.inject({
      url: "/v1/me",
      headers: {
        cookie: `${authCookies.sessionToken.name}=${encodeURIComponent(signed)}`,
      },
    });
    const signIn = await app?.inject({
      method: "POST",
      url: "/v1/auth/sign-in/email",
      headers: { origin },
      payload: { email: "secret@example.com", password: "SECRET-PASSWORD" },
    });
    for (const spy of consoles) spy.mockRestore();
    await database.close();

    expect(me?.statusCode).toBe(500);
    expect(signIn?.statusCode).toBe(500);
    const output = lines.join("");
    // Both failures are still there to read
    expect(output).toContain('from \\"sessions\\"');
    expect(output).toContain('from \\"users\\"');
    expect(output).toContain("ECONNREFUSED");
    expect(output).not.toMatch(/secret/i);
  });
});
