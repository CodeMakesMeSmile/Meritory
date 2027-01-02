import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { SOLUTION_FILES } from "@meritory/content";
import { HTML_ATTACKS, SQL_ATTACKS } from "@meritory/security-testing";
import type { RecallStore } from "@meritory/server";
import Type from "typebox";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import { AUTH_ROUTES } from "./auth-routes.ts";
import { type ServedContent, serveContent } from "./content.ts";
import type {
  AccountDeletionDependency,
  AccountSessionStore,
  CurrentSession,
  SignInMethodDependency,
} from "./session.ts";
import {
  builtContent,
  checklistEditedBundle,
  SAMPLE_DIR,
} from "./test-content.ts";

// Building the whole curriculum can take longer than one test's time limit when every file runs at once
beforeAll(async () => {
  await builtContent();
}, 60000);

let app: Awaited<ReturnType<typeof buildApp>> | undefined;

const ORIGIN = "https://meritory.test";

const ANNA = {
  id: "0b6f8f1e-6d2a-4c47-9a39-2f4a1c1d5e10",
  name: "Anna",
  email: "anna@example.com",
};

const TIME_ZONE = "America/Toronto";

// Only /me reads recall here, which has its own tests against Postgres
const NO_RECALL = new Proxy({} as RecallStore, {
  get: (_target, name) =>
    name === "timeZone"
      ? async () => TIME_ZONE
      : () => {
          throw new Error("Recall isn't used in these tests");
        },
});

const HERE = "11111111-1111-4111-8111-111111111111";
const PHONE = "22222222-2222-4222-8222-222222222222";
const STRANGER = "33333333-3333-4333-8333-333333333333";
const PASSKEY = "44444444-4444-4444-8444-444444444444";

const SESSIONS: Record<string, CurrentSession> = {
  "session=good": { user: ANNA, sessionId: HERE, fresh: true },
  "session=stale": { user: ANNA, sessionId: HERE, fresh: false },
};

const SIGN_IN_METHODS = {
  passwordSetAt: "2026-11-03T09:00:00.000Z",
  providers: [{ id: "github" as const, linkedAt: "2026-11-03T09:00:00.000Z" }],
  available: ["github" as const],
  passkeys: [
    { id: PASSKEY, name: "Phone", addedAt: "2026-11-30T09:00:00.000Z" },
  ],
};

// Anna's own sessions, plus a stranger's she must not be able to end
function fakeStore() {
  const owners = new Map([
    [HERE, ANNA.id],
    [PHONE, ANNA.id],
    [STRANGER, "someone-else"],
  ]);
  const calls: string[] = [];
  const store: AccountSessionStore = {
    async list() {
      return [
        {
          id: PHONE,
          device: "Firefox on macOS",
          signedInAt: new Date("2026-11-01T09:00:00Z"),
          lastActiveAt: new Date("2026-11-07T09:00:00Z"),
        },
        {
          id: HERE,
          device: "Chrome on Windows",
          signedInAt: new Date("2026-11-03T09:00:00Z"),
          lastActiveAt: new Date("2026-11-06T09:00:00Z"),
        },
      ];
    },
    async end(userId, sessionId) {
      calls.push(`end ${sessionId}`);
      if (owners.get(sessionId) !== userId) return false;
      owners.delete(sessionId);
      return true;
    },
    async endOthers(_userId, keepId) {
      calls.push(`endOthers ${keepId}`);
      return 1;
    },
    async confirmPassword({ password }) {
      calls.push("confirm");
      if (password === "too many") {
        return { ok: false, reason: "rate_limited", retryAfter: 600 };
      }
      return password === "right password"
        ? { ok: true }
        : { ok: false, reason: "wrong_password" };
    },
  };
  return { store, calls };
}

// Records who was deleted and hands back cookies that clear the session
function fakeDeletion() {
  const deleted: string[] = [];
  const deletion: AccountDeletionDependency = {
    async delete(userId) {
      deleted.push(userId);
      return {
        cookies: [
          "session=; Path=/; Max-Age=0; HttpOnly",
          "session_data=; Path=/; Max-Age=0; HttpOnly",
        ],
      };
    },
  };
  return { deletion, deleted };
}

async function start(
  databaseUp: boolean,
  handleAuth = async (_request: Request) => new Response(null),
  currentSession = async (headers: Headers) =>
    SESSIONS[headers.get("cookie") ?? ""] ?? null,
  accountSessions = fakeStore().store,
  signInMethods: SignInMethodDependency = {
    list: async () => SIGN_IN_METHODS,
    unlink: async () => "unlinked",
    renamePasskey: async () => true,
    deletePasskey: async () => "deleted",
  },
  accountDeletion = fakeDeletion().deletion,
  content?: ServedContent,
  isOwner?: (email: string) => boolean,
  more: Partial<Parameters<typeof buildApp>[0]> = {},
) {
  app = await buildApp({
    pingDatabase: async () => databaseUp,
    handleAuth,
    publicApiUrl: `${ORIGIN}/api`,
    webOrigin: ORIGIN,
    currentSession,
    accountSessions,
    signInMethods,
    accountDeletion,
    dataExport: NO_RECALL as never,
    isOwner,
    content: content ?? (await builtContent()),
    recall: NO_RECALL,
    practice: NO_RECALL as never,
    mistakes: NO_RECALL as never,
    marks: NO_RECALL as never,
    record: NO_RECALL as never,
    ranks: NO_RECALL as never,
    stamps: NO_RECALL as never,
    ...more,
  });
  return app;
}

afterEach(async () => {
  await app?.close();
});

describe("health", () => {
  it("reports live without touching the database", async () => {
    const res = await (await start(false)).inject("/v1/health/live");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok" });
  });

  it("reports ready when the database answers", async () => {
    const res = await (await start(true)).inject("/v1/health/ready");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok", checks: { database: "ok" } });
  });

  it("returns 503 when the database is down", async () => {
    const res = await (await start(false)).inject("/v1/health/ready");
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      status: "down",
      checks: { database: "down" },
    });
  });
});

describe("errors", () => {
  it("returns a stable error code for unknown routes", async () => {
    const res = await (await start(true)).inject("/v1/nope");
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: "not_found" });
  });

  it("uses our own code for validation errors", async () => {
    const app = await start(true);
    app.get(
      "/check",
      { schema: { querystring: Type.Object({ n: Type.Integer() }) } },
      async () => ({}),
    );
    const res = await app.inject("/check?n=abc");
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: "validation_failed" });
  });
});

describe("auth routes", () => {
  it("hands Better Auth the public URL, not the Host header", async () => {
    let seen: Request | undefined;
    const app = await start(true, async (request) => {
      seen = request;
      return new Response(null);
    });
    await app.inject({
      method: "POST",
      url: "/v1/auth/sign-in/email?next=today",
      headers: { host: "evil.example" },
      payload: { email: "a@b.test", password: "x" },
    });
    expect(seen?.url).toBe(
      "https://meritory.test/api/v1/auth/sign-in/email?next=today",
    );
    expect(seen?.headers.get("host")).toBeNull();
    expect(await seen?.json()).toEqual({ email: "a@b.test", password: "x" });
  });

  it("passes the status, body, and every cookie back", async () => {
    const app = await start(true, async () => {
      const headers = new Headers({ "content-type": "application/json" });
      headers.append("set-cookie", "a=1; Path=/");
      headers.append("set-cookie", "b=2; Path=/");
      return new Response(JSON.stringify({ code: "INVALID_EMAIL" }), {
        status: 400,
        headers,
      });
    });
    const res = await app.inject("/v1/auth/get-session");
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ code: "INVALID_EMAIL" });
    expect(res.headers["set-cookie"]).toEqual(["a=1; Path=/", "b=2; Path=/"]);
  });
});

describe("auth route allowlist", () => {
  // Fills each :name part, so the path looks like a real request
  const filled = (path: string) => path.replace(/:[a-z]+/g, "github");

  const listed = Object.entries(AUTH_ROUTES).flatMap(([method, paths]) =>
    paths.map((path) => [method as "GET" | "POST", filled(path)] as const),
  );

  it.each(listed)("passes %s %s to Better Auth", async (method, path) => {
    const seen: string[] = [];
    const app = await start(true, async (request) => {
      seen.push(`${request.method} ${new URL(request.url).pathname}`);
      return Response.json({ ok: true });
    });
    const res = await app.inject({
      method,
      url: `/v1/auth${path}?token=abc`,
      ...(method === "POST" && { payload: {} }),
    });
    expect(res.statusCode).toBe(200);
    expect(seen).toEqual([`${method} /api/v1/auth${path}`]);
  });

  it.each([
    ["GET", "/list-sessions"],
    ["POST", "/revoke-session"],
    ["POST", "/revoke-sessions"],
    ["POST", "/revoke-other-sessions"],
    ["POST", "/update-session"],
    ["POST", "/delete-user"],
    ["GET", "/delete-user/callback"],
    ["POST", "/unlink-account"],
    ["GET", "/list-accounts"],
    ["GET", "/passkey/list-user-passkeys"],
    ["POST", "/passkey/delete-passkey"],
    ["POST", "/passkey/update-passkey"],
    ["GET", "/passkey/verify-authentication"],
    ["POST", "/verify-password"],
    ["GET", "/ok"],
    ["GET", "/foo"],
    ["GET", "/sign-in/email"],
    ["POST", "/get-session"],
    ["GET", "/callback/github/extra"],
    ["GET", "/callback/github/../../list-sessions"],
    ["GET", "/callback/%2E%2E/list-sessions"],
    ["GET", "/list%2Dsessions"],
    ["GET", "/get-session/"],
    ["GET", ""],
    ...SQL_ATTACKS.map((attack) => ["GET", `/${encodeURIComponent(attack)}`]),
  ])("answers %s %s with our own 404", async (method, path) => {
    let called = false;
    const app = await start(true, async () => {
      called = true;
      return new Response(null);
    });
    const res = await app.inject({
      method: method as "GET" | "POST",
      url: `/v1/auth${path}`,
      ...(method === "POST" && { payload: {} }),
    });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: "not_found" });
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(called).toBe(false);
  });
});

describe("signed-in routes", () => {
  it("returns the user for a valid session", async () => {
    const res = await (await start(true)).inject({
      url: "/v1/me",
      headers: { cookie: "session=good" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      ...ANNA,
      signInMethods: SIGN_IN_METHODS,
      timeZone: TIME_ZONE,
      owner: false,
      lessons: true,
    });
  });

  it("says when the user is the owner", async () => {
    const app = await start(
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      (email) => email === ANNA.email,
    );
    const res = await app.inject({
      url: "/v1/me",
      headers: { cookie: "session=good" },
    });
    expect(res.json().owner).toBe(true);
  });

  it("returns 401 without a session", async () => {
    const res = await (await start(true)).inject("/v1/me");
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: "unauthorized" });
  });

  it("returns 401 for a session the server doesn't know", async () => {
    const res = await (await start(true)).inject({
      url: "/v1/me",
      headers: { cookie: "session=revoked" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("only sends the fields in the contract", async () => {
    const app = await start(true, undefined, async () => ({
      user: { ...ANNA, emailVerified: true },
      sessionId: HERE,
      fresh: true,
    }));
    const res = await app.inject({ url: "/v1/me" });
    expect(Object.keys(res.json())).toEqual([
      "id",
      "name",
      "email",
      "signInMethods",
      "timeZone",
      "owner",
      "lessons",
    ]);
  });

  it("leaves public routes alone", async () => {
    const res = await (await start(true)).inject("/v1/health/live");
    expect(res.statusCode).toBe(200);
  });
});

describe("sessions", () => {
  const as = (cookie: string, headers: Record<string, string> = {}) => ({
    cookie,
    origin: ORIGIN,
    "sec-fetch-site": "same-origin",
    ...headers,
  });

  it("lists sessions with this device first and no tokens", async () => {
    const res = await (await start(true)).inject({
      url: "/v1/me/sessions",
      headers: { cookie: "session=good" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      sessions: [
        {
          id: HERE,
          device: "Chrome on Windows",
          signedInAt: "2026-11-03T09:00:00.000Z",
          lastActiveAt: "2026-11-06T09:00:00.000Z",
          current: true,
        },
        {
          id: PHONE,
          device: "Firefox on macOS",
          signedInAt: "2026-11-01T09:00:00.000Z",
          lastActiveAt: "2026-11-07T09:00:00.000Z",
          current: false,
        },
      ],
    });
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("lists even when the sign-in is over a day old", async () => {
    const res = await (await start(true)).inject({
      url: "/v1/me/sessions",
      headers: { cookie: "session=stale" },
    });
    expect(res.statusCode).toBe(200);
  });

  it("signs out another of my sessions", async () => {
    const res = await (await start(true)).inject({
      method: "DELETE",
      url: `/v1/me/sessions/${PHONE}`,
      headers: as("session=good"),
    });
    expect(res.statusCode).toBe(204);
  });

  it("answers 404 for someone else's session and ends nothing", async () => {
    const { store, calls } = fakeStore();
    const app = await start(true, undefined, undefined, store);
    const res = await app.inject({
      method: "DELETE",
      url: `/v1/me/sessions/${STRANGER}`,
      headers: as("session=good"),
    });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: "not_found" });
    expect(
      (
        await app.inject({
          method: "DELETE",
          url: `/v1/me/sessions/${STRANGER}`,
          headers: as("session=good"),
        })
      ).statusCode,
    ).toBe(404);
    expect(calls).toEqual([`end ${STRANGER}`, `end ${STRANGER}`]);
  });

  it("won't end this session, which Sign out is for", async () => {
    const res = await (await start(true)).inject({
      method: "DELETE",
      url: `/v1/me/sessions/${HERE}`,
      headers: as("session=good"),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: "current_session" });
  });

  it("rejects an id that isn't a UUID before touching the database", async () => {
    const { store, calls } = fakeStore();
    const res = await (await start(true, undefined, undefined, store)).inject({
      method: "DELETE",
      url: "/v1/me/sessions/1'%20OR%20'1'='1",
      headers: as("session=good"),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: "validation_failed" });
    expect(calls).toEqual([]);
  });

  it.each([
    ["one session", "DELETE", `/v1/me/sessions/${PHONE}`],
    ["every other session", "POST", "/v1/me/sessions/end-others"],
  ] as const)(
    "asks for the password before ending %s when the sign-in is old",
    async (_name, method, url) => {
      const { store, calls } = fakeStore();
      const res = await (await start(true, undefined, undefined, store)).inject(
        { method, url, headers: as("session=stale") },
      );
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ code: "confirm_password" });
      expect(calls).toEqual([]);
    },
  );

  it("ends every other session and keeps this one", async () => {
    const { store, calls } = fakeStore();
    const res = await (await start(true, undefined, undefined, store)).inject({
      method: "POST",
      url: "/v1/me/sessions/end-others",
      headers: as("session=good"),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ended: 1 });
    expect(calls).toEqual([`endOthers ${HERE}`]);
  });

  it.each([
    ["right password", 204, undefined],
    ["wrong password", 400, "wrong_password"],
    ["too many", 429, "rate_limited"],
  ])("confirms the password: %s", async (password, status, code) => {
    const res = await (await start(true)).inject({
      method: "POST",
      url: "/v1/me/confirm-password",
      headers: as("session=stale"),
      payload: { password },
    });
    expect(res.statusCode).toBe(status);
    if (code) expect(res.json()).toMatchObject({ code });
    if (status === 429) expect(res.headers["retry-after"]).toBe("600");
  });

  it("refuses extra fields when confirming", async () => {
    const res = await (await start(true)).inject({
      method: "POST",
      url: "/v1/me/confirm-password",
      headers: as("session=stale"),
      payload: { password: "right password", userId: "someone-else" },
    });
    expect(res.statusCode).toBe(400);
  });

  it.each([
    ["another site's Origin", { origin: "https://evil.example" }],
    ["a cross-site fetch", { "sec-fetch-site": "cross-site" }],
    ["a sibling subdomain", { "sec-fetch-site": "same-site" }],
  ])("refuses changes from %s", async (_name, headers) => {
    const { store, calls } = fakeStore();
    const app = await start(true, undefined, undefined, store);
    for (const request of [
      { method: "DELETE" as const, url: `/v1/me/sessions/${PHONE}` },
      { method: "POST" as const, url: "/v1/me/sessions/end-others" },
      { method: "DELETE" as const, url: "/v1/me/sign-in-methods/github" },
      { method: "DELETE" as const, url: `/v1/me/passkeys/${PASSKEY}` },
      {
        method: "PATCH" as const,
        url: `/v1/me/passkeys/${PASSKEY}`,
        payload: { name: "Phone" },
      },
      { method: "DELETE" as const, url: "/v1/me" },
      {
        method: "POST" as const,
        url: "/v1/me/confirm-password",
        payload: { password: "right password" },
      },
    ]) {
      const res = await app.inject({
        ...request,
        headers: as("session=good", headers),
      });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ code: "forbidden" });
    }
    expect(calls).toEqual([]);
  });

  describe("unlinking a provider", () => {
    const unlink = async (
      cookie: string,
      result: "unlinked" | "not_linked" | "last_method" = "unlinked",
      provider = "github",
    ) => {
      const calls: string[] = [];
      const app = await start(true, undefined, undefined, undefined, {
        list: async () => SIGN_IN_METHODS,
        unlink: async (userId, id) => {
          calls.push(`${userId} ${id}`);
          return result;
        },
        renamePasskey: async () => true,
        deletePasskey: async () => "deleted",
      });
      const res = await app.inject({
        method: "DELETE",
        url: `/v1/me/sign-in-methods/${provider}`,
        headers: as(cookie),
      });
      return { res, calls };
    };

    it("unlinks for the signed-in user", async () => {
      const { res, calls } = await unlink("session=good");
      expect(res.statusCode).toBe(204);
      expect(calls).toEqual([`${ANNA.id} github`]);
    });

    it("asks for the password first when the sign-in is old", async () => {
      const { res, calls } = await unlink("session=stale");
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ code: "confirm_password" });
      expect(calls).toEqual([]);
    });

    it("says when it was the last way to sign in", async () => {
      const { res } = await unlink("session=good", "last_method");
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: "last_sign_in_method" });
    });

    it("answers 404 when the provider isn't linked", async () => {
      const { res } = await unlink("session=good", "not_linked");
      expect(res.statusCode).toBe(404);
    });

    it("refuses anything but GitHub or Google, password included", async () => {
      const { res, calls } = await unlink(
        "session=good",
        "unlinked",
        "credential",
      );
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ code: "validation_failed" });
      expect(calls).toEqual([]);
    });
  });

  describe("passkeys", () => {
    const send = async (
      method: "PATCH" | "DELETE",
      cookie: string,
      options: {
        payload?: object;
        id?: string;
        renamed?: boolean;
        result?: "deleted" | "not_found" | "last_method";
      } = {},
    ) => {
      const calls: string[] = [];
      const app = await start(true, undefined, undefined, undefined, {
        list: async () => SIGN_IN_METHODS,
        unlink: async () => "unlinked",
        renamePasskey: async (userId, id, name) => {
          calls.push(`rename ${userId} ${id} ${name}`);
          return options.renamed ?? true;
        },
        deletePasskey: async (userId, id) => {
          calls.push(`delete ${userId} ${id}`);
          return options.result ?? "deleted";
        },
      });
      const res = await app.inject({
        method,
        url: `/v1/me/passkeys/${options.id ?? PASSKEY}`,
        headers: as(cookie),
        ...(options.payload && { payload: options.payload }),
      });
      return { res, calls };
    };

    it("renames for the signed-in user, without a fresh sign-in", async () => {
      const { res, calls } = await send("PATCH", "session=stale", {
        payload: { name: "Work laptop" },
      });
      expect(res.statusCode).toBe(204);
      expect(calls).toEqual([`rename ${ANNA.id} ${PASSKEY} Work laptop`]);
    });

    it.each([
      ["nothing", ""],
      ["only spaces", "   "],
      ["61 characters", "x".repeat(61)],
      ["a line break", "Phone\nBcc: someone"],
      ["a null byte", "Phone\u0000"],
      ["an object", { $ne: null }],
    ])("refuses a name that is %s", async (_label, name) => {
      const { res, calls } = await send("PATCH", "session=good", {
        payload: { name },
      });
      expect(res.statusCode).toBe(400);
      expect(calls).toEqual([]);
    });

    it("takes names in any script, and keeps markup as plain text", async () => {
      for (const name of ["Téléphone d'Alex", "我的手机", ...HTML_ATTACKS]) {
        if (name.length > 60) continue;
        const { res, calls } = await send("PATCH", "session=good", {
          payload: { name },
        });
        expect(res.statusCode).toBe(204);
        expect(calls).toEqual([`rename ${ANNA.id} ${PASSKEY} ${name}`]);
      }
    });

    it("won't take anything but a name", async () => {
      const { res, calls } = await send("PATCH", "session=good", {
        payload: { name: "Phone", userId: STRANGER },
      });
      expect(res.statusCode).toBe(400);
      expect(calls).toEqual([]);
    });

    it("deletes for the signed-in user", async () => {
      const { res, calls } = await send("DELETE", "session=good");
      expect(res.statusCode).toBe(204);
      expect(calls).toEqual([`delete ${ANNA.id} ${PASSKEY}`]);
    });

    it("asks for the password first when the sign-in is old", async () => {
      const { res, calls } = await send("DELETE", "session=stale");
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ code: "confirm_password" });
      expect(calls).toEqual([]);
    });

    it("says when it was the last way to sign in", async () => {
      const { res } = await send("DELETE", "session=good", {
        result: "last_method",
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: "last_sign_in_method" });
    });

    it("answers 404 for one that's gone or someone else's", async () => {
      const gone = await send("DELETE", "session=good", {
        result: "not_found",
      });
      expect(gone.res.statusCode).toBe(404);
      const renamed = await send("PATCH", "session=good", {
        payload: { name: "Phone" },
        renamed: false,
      });
      expect(renamed.res.statusCode).toBe(404);
    });

    it("refuses an id that isn't one", async () => {
      for (const id of [...SQL_ATTACKS.map(encodeURIComponent), "1"]) {
        const { res, calls } = await send("DELETE", "session=good", { id });
        expect(res.statusCode).toBe(400);
        expect(calls).toEqual([]);
      }
    });
  });

  describe("deleting the account", () => {
    const remove = async (cookie: string, headers = {}) => {
      const { deletion, deleted } = fakeDeletion();
      const app = await start(
        true,
        undefined,
        undefined,
        undefined,
        undefined,
        deletion,
      );
      const res = await app.inject({
        method: "DELETE",
        url: "/v1/me",
        headers: as(cookie, headers),
      });
      return { res, deleted };
    };

    it("deletes the signed-in user and clears the session cookies", async () => {
      const { res, deleted } = await remove("session=good");
      expect(res.statusCode).toBe(204);
      expect(deleted).toEqual([ANNA.id]);
      expect(res.headers["set-cookie"]).toEqual([
        "session=; Path=/; Max-Age=0; HttpOnly",
        "session_data=; Path=/; Max-Age=0; HttpOnly",
      ]);
    });

    it("asks for the password first when the sign-in is old", async () => {
      const { res, deleted } = await remove("session=stale");
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ code: "confirm_password" });
      expect(deleted).toEqual([]);
    });

    it("refuses another site", async () => {
      const { res, deleted } = await remove("session=good", {
        origin: "https://evil.example",
      });
      expect(res.statusCode).toBe(403);
      expect(deleted).toEqual([]);
    });

    it("keeps the owner's account, and asks for no password first", async () => {
      for (const cookie of ["session=good", "session=stale"]) {
        const { deletion, deleted } = fakeDeletion();
        const app = await start(
          true,
          undefined,
          undefined,
          undefined,
          undefined,
          deletion,
          undefined,
          (email) => email === ANNA.email,
        );
        const res = await app.inject({
          method: "DELETE",
          url: "/v1/me",
          headers: as(cookie),
        });
        expect(res.statusCode).toBe(409);
        expect(res.json()).toMatchObject({ code: "owner_account" });
        expect(res.headers["set-cookie"]).toBeUndefined();
        expect(deleted).toEqual([]);
        await app.close();
      }
    });

    it("still deletes an account that isn't the owner's", async () => {
      const { deletion, deleted } = fakeDeletion();
      const app = await start(
        true,
        undefined,
        undefined,
        undefined,
        undefined,
        deletion,
        undefined,
        (email) => email === "rowan@meritory.test",
      );
      const res = await app.inject({
        method: "DELETE",
        url: "/v1/me",
        headers: as("session=good"),
      });
      expect(res.statusCode).toBe(204);
      expect(deleted).toEqual([ANNA.id]);
    });

    it("only ever deletes the signed-in user", async () => {
      const { deletion, deleted } = fakeDeletion();
      const app = await start(
        true,
        undefined,
        undefined,
        undefined,
        undefined,
        deletion,
      );
      const res = await app.inject({
        method: "DELETE",
        url: "/v1/me",
        headers: as("session=good"),
        payload: { userId: "someone-else" },
      });
      expect(res.statusCode).toBe(204);
      expect(deleted).toEqual([ANNA.id]);
    });
  });

  it("accepts the phone app, which sends no Origin", async () => {
    const res = await (await start(true)).inject({
      method: "POST",
      url: "/v1/me/sessions/end-others",
      headers: { cookie: "session=good" },
    });
    expect(res.statusCode).toBe(200);
  });

  it("refuses every session route without a session", async () => {
    const app = await start(true);
    for (const [method, url] of [
      ["GET", "/v1/me/sessions"],
      ["DELETE", `/v1/me/sessions/${PHONE}`],
      ["POST", "/v1/me/sessions/end-others"],
      ["POST", "/v1/me/confirm-password"],
      ["DELETE", "/v1/me/sign-in-methods/github"],
      ["PATCH", `/v1/me/passkeys/${PASSKEY}`],
      ["DELETE", `/v1/me/passkeys/${PASSKEY}`],
      ["DELETE", "/v1/me"],
    ] as const) {
      const res = await app.inject({
        method,
        url,
        headers: { origin: ORIGIN, "sec-fetch-site": "same-origin" },
      });
      expect(res.statusCode).toBe(401);
    }
  });
});

describe("content", () => {
  const signedIn = { cookie: "session=good" };

  async function get(headers: Record<string, string> = signedIn) {
    return (await start(true)).inject({ url: "/v1/content", headers });
  }

  it("sends the built bundle with its ETag to a signed-in user", async () => {
    const { hash, text } = await builtContent();
    const res = await get();
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe(text);
    expect(res.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(res.headers.etag).toBe(`"${hash}"`);
    // The phone sends the hash in its copy back as the ETag
    expect(res.json().hash).toBe(hash);
    expect(res.headers["cache-control"]).toBe("private, no-cache");
    const [sample] = res.json().tracks;
    expect(sample.id).toBe("sample");
    expect(sample.chapters[0].id).toBe("splitting-amounts");
    expect(
      sample.certifications.map((entry: { id: string }) => entry.id),
    ).toEqual(["ledger-basics-badge", "split-audit-test"]);
  });

  it("returns 401 without a session and lets no cache keep it", async () => {
    const res = await get({});
    expect(res.statusCode).toBe(401);
    expect(res.headers.etag).toBeUndefined();
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it.each([
    ["the current ETag", (tag: string) => tag],
    ["its weak form", (tag: string) => `W/${tag}`],
    ["a list holding it", (tag: string) => `"old", ${tag}`],
    ["any ETag", () => "*"],
  ])("answers 304 with no body for %s", async (_name, ifNoneMatch) => {
    const { hash } = await builtContent();
    const res = await get({
      ...signedIn,
      "if-none-match": ifNoneMatch(`"${hash}"`),
    });
    expect(res.statusCode).toBe(304);
    expect(res.body).toBe("");
    expect(res.headers.etag).toBe(`"${hash}"`);
    expect(res.headers["cache-control"]).toBe("private, no-cache");
  });

  it("sends the whole bundle for an old ETag", async () => {
    const res = await get({
      ...signedIn,
      "if-none-match": `"${"0".repeat(64)}"`,
    });
    expect(res.statusCode).toBe(200);
  });

  it("answers 304 for the old ETag when only a checklist changed", async () => {
    const before = await builtContent();
    const after = serveContent(await checklistEditedBundle());
    const versionOf = (content: ServedContent) =>
      content.chapters.flatMap((chapter) =>
        (chapter.checklists ?? []).map((checklist) => checklist.version),
      );
    expect(versionOf(after)).not.toEqual(versionOf(before));
    const api = await start(
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      after,
    );
    const res = await api.inject({
      url: "/v1/content",
      headers: { ...signedIn, "if-none-match": `"${before.hash}"` },
    });
    expect(res.statusCode).toBe(304);
    expect(res.body).toBe("");
    expect(res.headers.etag).toBe(`"${before.hash}"`);
    // Without the old ETag, the same text is sent as before the edit
    const whole = await api.inject({ url: "/v1/content", headers: signedIn });
    expect(whole.headers.etag).toBe(`"${before.hash}"`);
    expect(whole.body).toBe(before.text);
  });

  it.each(SQL_ATTACKS)("treats If-None-Match %s as no match", async (value) => {
    const res = await get({ ...signedIn, "if-none-match": value });
    expect(res.statusCode).toBe(200);
  });

  it("never sends a design exercise's checklist", async () => {
    const res = await get();
    const points = (await builtContent()).chapters.flatMap((chapter) =>
      (chapter.checklists ?? []).flatMap((checklist) => checklist.points),
    );
    expect(points.length).toBeGreaterThan(0);
    expect(res.body).not.toContain('"checklist"');
    for (const point of points) {
      expect(res.body).not.toContain(point.id);
      // As it would look inside a JSON string
      expect(res.body).not.toContain(JSON.stringify(point.text).slice(1, -1));
    }
  });

  it("never sends a reference solution or a case lock", async () => {
    const res = await get();
    const exercises = await exerciseDirs();
    expect(exercises.length).toBeGreaterThan(0);
    for (const dir of exercises) {
      for (const name of SOLUTION_FILES) {
        const solution = await readFile(path.join(dir, name), "utf8").catch(
          () => undefined,
        );
        // As it would look inside a JSON string
        if (solution)
          expect(res.body).not.toContain(JSON.stringify(solution).slice(1, -1));
      }
      const lock = await readFile(
        path.join(dir, "cases.lock.json"),
        "utf8",
      ).catch(() => undefined);
      for (const hash of Object.values(JSON.parse(lock ?? "{}"))) {
        expect(res.body).not.toContain(hash);
      }
    }
  });
});

/** Every exercise folder in the sample track */
async function exerciseDirs(): Promise<string[]> {
  const found: string[] = [];
  const entries = await readdir(SAMPLE_DIR, {
    recursive: true,
    withFileTypes: true,
  });
  for (const entry of entries) {
    if (
      entry.isDirectory() &&
      path.basename(entry.parentPath) === "exercises"
    ) {
      found.push(path.join(entry.parentPath, entry.name));
    }
  }
  return found;
}

describe("security headers", () => {
  it.each([
    ["a success", "/v1/health/live"],
    ["a 404", "/v1/nope"],
    ["a 401", "/v1/me"],
    ["an auth route", "/v1/auth/get-session"],
  ])("sends nosniff on %s", async (_name, url) => {
    const res = await (await start(true)).inject(url);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("never lets a cache keep personal data", async () => {
    const app = await start(true);
    const signedIn = await app.inject({
      url: "/v1/me",
      headers: { cookie: "session=good" },
    });
    const signedOut = await app.inject("/v1/me");
    const auth = await app.inject("/v1/auth/get-session");
    expect(signedIn.headers["cache-control"]).toBe("no-store");
    expect(signedOut.headers["cache-control"]).toBe("no-store");
    expect(auth.headers["cache-control"]).toBe("no-store");
  });

  it("keeps Better Auth's own cache rule when it sets one", async () => {
    const app = await start(
      true,
      async () =>
        new Response(null, { headers: { "cache-control": "max-age=60" } }),
    );
    const res = await app.inject("/v1/auth/get-session");
    expect(res.headers["cache-control"]).toBe("max-age=60");
  });

  it("lets public routes be cached", async () => {
    const res = await (await start(true)).inject("/v1/health/live");
    expect(res.headers["cache-control"]).toBeUndefined();
  });
});

describe("checklists", () => {
  // Each answers from a store, or needs an id the sample has none of, so it can't be called without Postgres.
  // The approvals test calls the ones a learner's work flows through, against Postgres.
  const LEFT_OUT = [
    "/v1/recall/ahead",
    "/v1/recall/due",
    "/v1/recall/session",
    "/v1/me/interview-date",
    "/v1/me/settings",
    "/v1/practice/sessions",
    "/v1/practice/sessions/{id}",
    "/v1/practice/coding-rehearsal",
    "/v1/practice/mixed",
    "/v1/practice/transfer-checks",
    "/v1/mistakes",
    "/v1/jobs",
    "/v1/jobs/{id}",
    "/v1/jobs/{id}/plan",
    "/v1/jobs/{id}/company",
    "/v1/jobs/{id}/company/cards",
    "/v1/skill-requests",
    "/v1/hours/week",
    "/v1/me/marks",
    "/v1/me/record",
    "/v1/me/stamps",
    "/v1/tracks/{trackId}/skills",
    "/v1/progress",
    "/v1/today",
    "/v1/approvals",
    "/v1/me/export",
    "/v1/me/sessions",
  ];

  it("are in no answer to a GET route that can be called without Postgres", async () => {
    const content = await builtContent();
    const points = content.chapters.flatMap((chapter) =>
      (chapter.checklists ?? []).flatMap((checklist) => checklist.points),
    );
    expect(points.length).toBeGreaterThan(0);
    const trackId = content.chapters[0]?.trackId ?? "";

    // With every store that's left out by default, so no route is missing
    const api = await start(
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      content,
      undefined,
      {
        jobs: NO_RECALL as never,
        skillRequests: NO_RECALL as never,
        approvals: NO_RECALL as never,
        companyFacts: NO_RECALL as never,
      },
    );
    const spec = (await api.inject("/v1/openapi.json")).json() as {
      paths: Record<string, Record<string, unknown>>;
    };
    const routes = Object.keys(spec.paths).filter(
      (route) => spec.paths[route]?.get !== undefined,
    );
    expect(LEFT_OUT.filter((route) => !routes.includes(route))).toEqual([]);

    const called = routes.filter((route) => !LEFT_OUT.includes(route));
    expect(called).toContain("/v1/content");
    for (const route of called) {
      const res = await api.inject({
        url: route.replace("{trackId}", trackId),
        headers: { cookie: "session=good" },
      });
      expect(res.statusCode, route).toBe(200);
      expect(res.body, route).not.toContain("checklist");
      for (const point of points) {
        expect(res.body, route).not.toContain(point.id);
        // As it would look inside a JSON string
        expect(res.body, route).not.toContain(
          JSON.stringify(point.text).slice(1, -1),
        );
      }
    }
  });
});

describe("openapi", () => {
  it("documents the versioned routes", async () => {
    const res = await (await start(true)).inject("/v1/openapi.json");
    const spec = res.json();
    expect(spec.openapi).toMatch(/^3\./);
    expect(Object.keys(spec.paths)).toEqual(
      expect.arrayContaining([
        "/v1/health/live",
        "/v1/health/ready",
        "/v1/me",
        "/v1/content",
        "/v1/recall/due",
        "/v1/recall/session",
        "/v1/recall/reviews",
        "/v1/me/time-zone",
      ]),
    );
  });
});
