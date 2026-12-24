import { randomBytes, randomUUID } from "node:crypto";
import { SQL_ATTACKS } from "@meritory/security-testing";
import {
  createDatabase,
  createPracticeEmailStore,
  createRecordStore,
  createUnsubscribeLinks,
  type PracticeEmailKind,
  UNSUBSCRIBE_PATH,
} from "@meritory/server";
import { testUsers } from "@meritory/server/testing";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { buildApp } from "./app.ts";
import type { CurrentSession } from "./session.ts";
import { builtContent } from "./test-content.ts";
import { UNSUBSCRIBES_PER_MINUTE } from "./unsubscribe.ts";

// Building the whole curriculum can take longer than one test's time limit when every file runs at once
beforeAll(async () => {
  await builtContent();
}, 60000);

const ORIGIN = "https://meritory.test";
const ROWAN = "0b6f8f1e-6d2a-4c47-9a39-2f4a1c1d5e10";
const SAM = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

const links = createUnsubscribeLinks(randomBytes(32), `${ORIGIN}/api`);
/** The path the API sees for a link, once the edge has taken /api off */
const pathOf = (userId: string, kind: PracticeEmailKind) =>
  links.url({ userId, kind }).slice(`${ORIGIN}/api`.length);

const SESSION: CurrentSession = {
  user: { id: ROWAN, name: "Rowan", email: "rowan@meritory.test" },
  sessionId: "11111111-1111-4111-8111-111111111111",
  fresh: true,
};

// No test here reaches a store, since every request stops at the door
const UNREACHABLE = new Proxy(
  {},
  {
    get: () => () => {
      throw new Error("Not used in these tests");
    },
  },
) as never;

let app: Awaited<ReturnType<typeof buildApp>> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function start(
  turnOff?: (userId: string, kind: PracticeEmailKind) => Promise<void>,
  edgeIpHeaders?: string[],
) {
  const turnedOff: string[] = [];
  const currentSession = vi.fn(async (headers: Headers) =>
    headers.get("cookie") === "session=good" ? SESSION : null,
  );
  app = await buildApp({
    pingDatabase: async () => true,
    handleAuth: async () => new Response(null),
    publicApiUrl: `${ORIGIN}/api`,
    webOrigin: ORIGIN,
    currentSession,
    unsubscribe: {
      edgeIpHeaders,
      readUnsubscribe: links.read,
      turnOffEmail: async (userId, kind) => {
        turnedOff.push(`${kind} ${userId}`);
        await turnOff?.(userId, kind);
      },
    },
    accountSessions: UNREACHABLE,
    signInMethods: UNREACHABLE,
    accountDeletion: UNREACHABLE,
    dataExport: UNREACHABLE,
    content: await builtContent(),
    approvals: UNREACHABLE,
    recall: UNREACHABLE,
    practice: UNREACHABLE,
    mistakes: UNREACHABLE,
    marks: UNREACHABLE,
    record: UNREACHABLE,
    ranks: UNREACHABLE,
    stamps: UNREACHABLE,
    jobs: UNREACHABLE,
    skillRequests: UNREACHABLE,
    ai: UNREACHABLE,
    isOwner: () => true,
  });
  return { app, turnedOff, currentSession };
}

const ONE_CLICK = {
  headers: { "content-type": "application/x-www-form-urlencoded" },
  payload: "List-Unsubscribe=One-Click",
};

describe("one-click unsubscribe", () => {
  it("is the address the emails carry", () => {
    expect(pathOf(ROWAN, "summary").startsWith(`${UNSUBSCRIBE_PATH}/`)).toBe(
      true,
    );
  });

  it("turns off the one email in the link, with no session, cookie, or Origin", async () => {
    const { app, turnedOff, currentSession } = await start();
    const res = await app.inject({
      method: "POST",
      url: pathOf(ROWAN, "summary"),
      ...ONE_CLICK,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok" });
    expect(turnedOff).toEqual([`summary ${ROWAN}`]);
    expect(currentSession).not.toHaveBeenCalled();
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("turns off only its own email, for only its own learner", async () => {
    const { app, turnedOff } = await start();
    await app.inject({ method: "POST", url: pathOf(SAM, "reminder") });
    expect(turnedOff).toEqual([`reminder ${SAM}`]);
  });

  it.each([
    ["a mail provider's servers", { origin: "https://mail.example" }],
    ["a cross-site fetch", { "sec-fetch-site": "cross-site" }],
    ["no site at all", { origin: "null", "sec-fetch-site": "none" }],
    ["our own site", { origin: ORIGIN, "sec-fetch-site": "same-origin" }],
    // The token is the only proof, so a session neither helps nor is read
    ["someone else's browser", { cookie: "session=good" }],
  ])("works when the POST comes from %s", async (_name, headers) => {
    const { app, turnedOff, currentSession } = await start();
    const res = await app.inject({
      method: "POST",
      url: pathOf(SAM, "summary"),
      headers: { ...ONE_CLICK.headers, ...headers },
      payload: ONE_CLICK.payload,
    });
    expect(res.statusCode).toBe(200);
    expect(turnedOff).toEqual([`summary ${SAM}`]);
    expect(currentSession).not.toHaveBeenCalled();
  });

  it.each([
    ["a form", ONE_CLICK.headers, ONE_CLICK.payload],
    [
      "a multipart form",
      { "content-type": "multipart/form-data; boundary=---x" },
      '-----x\r\nContent-Disposition: form-data; name="List-Unsubscribe"\r\n\r\nOne-Click\r\n-----x--\r\n',
    ],
    ["no body", {}, undefined],
    ["a body with no type", {}, "List-Unsubscribe=One-Click"],
    ["JSON", { "content-type": "application/json" }, '{"userId":"x"}'],
    ["broken JSON", { "content-type": "application/json" }, "{"],
    ["plain text", { "content-type": "text/plain" }, "anything"],
  ])("takes %s and reads nothing from it", async (_name, headers, payload) => {
    const { app, turnedOff } = await start();
    const res = await app.inject({
      method: "POST",
      url: pathOf(ROWAN, "reminder"),
      headers,
      payload,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok" });
    expect(turnedOff).toEqual([`reminder ${ROWAN}`]);
  });

  it("refuses a body far larger than any mail client sends", async () => {
    const { app, turnedOff } = await start();
    const res = await app.inject({
      method: "POST",
      url: pathOf(ROWAN, "summary"),
      headers: ONE_CLICK.headers,
      payload: "a".repeat(100_000),
    });
    expect(res.statusCode).toBe(413);
    expect(turnedOff).toEqual([]);
  });

  it("answers a second POST the same way", async () => {
    const { app } = await start();
    const url = pathOf(ROWAN, "summary");
    const first = await app.inject({ method: "POST", url, ...ONE_CLICK });
    const second = await app.inject({ method: "POST", url, ...ONE_CLICK });
    expect(second.statusCode).toBe(first.statusCode);
    expect(second.body).toBe(first.body);
  });

  it("refuses a changed token, a token moved to the other email, and junk, all the same way", async () => {
    const { app, turnedOff } = await start();
    const good = pathOf(ROWAN, "summary");
    const flipped = good.at(-1) === "A" ? "B" : "A";
    const bad = [
      `${good.slice(0, -1)}${flipped}`,
      good.replace("summary", "reminder"),
      good.replace(ROWAN, SAM),
      `${good}=`,
      good.slice(0, -1),
      `${UNSUBSCRIBE_PATH}/not-a-real-token`,
      `${UNSUBSCRIBE_PATH}/v1.summary.${ROWAN}`,
      `${UNSUBSCRIBE_PATH}/${"a".repeat(500)}`,
      `${UNSUBSCRIBE_PATH}/`,
      `${good}/`,
      `${good}/extra`,
      ...SQL_ATTACKS.map(
        (attack) => `${UNSUBSCRIBE_PATH}/${encodeURIComponent(attack)}`,
      ),
    ];
    // What an address that was never a route answers
    const missing = await app.inject({ method: "POST", url: "/v1/nope" });
    for (const url of bad) {
      const res = await app.inject({ method: "POST", url, ...ONE_CLICK });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({
        ...missing.json(),
        message: `No route for POST ${url}`,
      });
    }
    expect(turnedOff).toEqual([]);
  });

  it("changes nothing on GET or HEAD, and sends a person to Account", async () => {
    const { app, turnedOff, currentSession } = await start();
    for (const url of [
      pathOf(ROWAN, "summary"),
      pathOf(ROWAN, "reminder"),
      // The same answer, so a GET can't be used to test a token
      `${UNSUBSCRIBE_PATH}/not-a-real-token`,
    ]) {
      for (const method of ["GET", "HEAD"] as const) {
        const res = await app.inject({ method, url });
        expect(res.statusCode).toBe(303);
        expect(res.headers.location).toBe(`${ORIGIN}/account`);
        expect(res.headers["cache-control"]).toBe("no-store");
      }
    }
    expect(turnedOff).toEqual([]);
    expect(currentSession).not.toHaveBeenCalled();
  });

  it("takes no other method", async () => {
    const { app, turnedOff } = await start();
    for (const method of ["PUT", "PATCH", "DELETE"] as const) {
      const res = await app.inject({ method, url: pathOf(ROWAN, "summary") });
      expect(res.statusCode).toBe(404);
    }
    expect(turnedOff).toEqual([]);
  });

  it("limits how often one address can try, good token or bad", async () => {
    const { app, turnedOff } = await start();
    const good = pathOf(ROWAN, "summary");
    const bad = `${UNSUBSCRIBE_PATH}/not-a-real-token`;
    for (let i = 0; i < UNSUBSCRIBES_PER_MINUTE; i++) {
      const res = await app.inject({
        method: "POST",
        url: i % 2 ? good : bad,
      });
      expect(res.statusCode).toBe(i % 2 ? 200 : 404);
    }
    for (const url of [good, bad]) {
      const res = await app.inject({ method: "POST", url });
      expect(res.statusCode).toBe(429);
      expect(res.json()).toMatchObject({ code: "rate_limited" });
    }
    expect(turnedOff).toHaveLength(UNSUBSCRIBES_PER_MINUTE / 2);
    // Another address still gets through
    const other = await app.inject({
      method: "POST",
      url: good,
      remoteAddress: "203.0.113.9",
    });
    expect(other.statusCode).toBe(200);
  });

  it("counts each client by the edge's header, since every request comes from the proxy's address", async () => {
    const { app, turnedOff } = await start(undefined, ["cf-connecting-ip"]);
    const bad = `${UNSUBSCRIBE_PATH}/not-a-real-token`;
    // One client uses up its own tries, all through the same proxy address
    for (let i = 0; i <= UNSUBSCRIBES_PER_MINUTE; i++) {
      const res = await app.inject({
        method: "GET",
        url: bad,
        headers: { "cf-connecting-ip": "198.51.100.7" },
      });
      expect(res.statusCode).toBe(i < UNSUBSCRIBES_PER_MINUTE ? 303 : 429);
    }
    // A mail provider's one-click from another address still gets through
    const provider = await app.inject({
      method: "POST",
      url: pathOf(ROWAN, "summary"),
      headers: { "cf-connecting-ip": "203.0.113.9" },
    });
    expect(provider.statusCode).toBe(200);
    expect(turnedOff).toHaveLength(1);
  });

  it("doesn't let a header any client can set pick the bucket", async () => {
    const { app } = await start(undefined, ["cf-connecting-ip"]);
    const bad = `${UNSUBSCRIBE_PATH}/not-a-real-token`;
    // A new X-Forwarded-For on each try, with no header from the edge
    for (let i = 0; i <= UNSUBSCRIBES_PER_MINUTE; i++) {
      const res = await app.inject({
        method: "GET",
        url: bad,
        headers: { "x-forwarded-for": `192.0.2.${i}` },
      });
      expect(res.statusCode).toBe(i < UNSUBSCRIBES_PER_MINUTE ? 303 : 429);
    }
  });

  it("counts GET toward the same limit", async () => {
    const { app, turnedOff } = await start();
    const url = pathOf(ROWAN, "summary");
    for (let i = 0; i < UNSUBSCRIBES_PER_MINUTE; i++) {
      expect((await app.inject(url)).statusCode).toBe(303);
    }
    expect((await app.inject(url)).statusCode).toBe(429);
    expect((await app.inject({ method: "POST", url })).statusCode).toBe(429);
    expect(turnedOff).toEqual([]);
  });

  it("is in the API description, with the token as the last part", async () => {
    const { app } = await start();
    const spec = (await app.inject("/v1/openapi.json")).json();
    const [path] = Object.keys(spec.paths).filter((name) =>
      name.startsWith(UNSUBSCRIBE_PATH),
    );
    expect(Object.keys(spec.paths[path ?? ""]).sort()).toEqual(["get", "post"]);
  });
});

describe("every other route that changes data", () => {
  const WRITES = ["post", "put", "patch", "delete"];
  const filled = (path: string) => path.replace(/\{[^}]+\}/g, ROWAN);

  async function writeRoutes() {
    const { app } = await start();
    const spec = (await app.inject("/v1/openapi.json")).json() as {
      paths: Record<string, Record<string, unknown>>;
    };
    const routes = Object.entries(spec.paths).flatMap(([path, methods]) =>
      Object.keys(methods)
        .filter((method) => WRITES.includes(method))
        .map((method) => ({
          method: method.toUpperCase() as "POST",
          url: filled(path),
        })),
    );
    const open = routes.filter(({ url }) => url.startsWith(UNSUBSCRIBE_PATH));
    const rest = routes.filter(({ url }) => !url.startsWith(UNSUBSCRIBE_PATH));
    return { app, open, rest };
  }

  it("lists the unsubscribe POST as the only one open to other sites", async () => {
    const { open, rest } = await writeRoutes();
    expect(open).toEqual([
      { method: "POST", url: `${UNSUBSCRIBE_PATH}/${ROWAN}` },
    ]);
    // Enough to know the list really is the API's routes
    expect(rest.length).toBeGreaterThan(30);
    expect(rest).toContainEqual({
      method: "PUT",
      url: "/v1/me/practice-emails",
    });
    expect(rest).toContainEqual({ method: "DELETE", url: "/v1/me" });
  });

  it.each([
    ["another site's Origin", { origin: "https://evil.example" }],
    ["a mail provider's Origin", { origin: "https://mail.example" }],
    ["a cross-site fetch", { "sec-fetch-site": "cross-site" }],
    ["a sibling subdomain", { "sec-fetch-site": "same-site" }],
  ])("still refuses %s, signed in or not", async (_name, headers) => {
    const { app, rest } = await writeRoutes();
    for (const route of rest) {
      for (const cookie of ["session=good", ""]) {
        const res = await app.inject({
          ...route,
          headers: { cookie, ...headers },
        });
        expect([route, res.statusCode]).toEqual([route, 403]);
        expect(res.json()).toMatchObject({ code: "forbidden" });
      }
    }
  });

  it("still needs a session", async () => {
    const { app, rest } = await writeRoutes();
    for (const route of rest) {
      const res = await app.inject({
        ...route,
        headers: { origin: ORIGIN, "sec-fetch-site": "same-origin" },
      });
      expect([route, res.statusCode]).toEqual([route, 401]);
    }
  });
});

const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("one-click unsubscribe against Postgres", () => {
  const database = createDatabase(databaseUrl ?? "");
  const record = createRecordStore(database.db);
  const store = createPracticeEmailStore(database.db);
  const people = testUsers(database.db);
  const BOTH_ON = { weeklySummary: true, reminderDay: "friday" } as const;

  afterAll(async () => {
    await people.removeAll();
    await database.close();
  });

  const post = async (url: string) => {
    const { app } = await start(store.turnOff);
    const res = await app.inject({ method: "POST", url, ...ONE_CLICK });
    await app.close();
    return res;
  };

  it("turns off the one email and leaves the other, and everyone else's", async () => {
    const [me, other] = [await people.create(), await people.create()];
    await record.setEmails(me, BOTH_ON);
    await record.setEmails(other, BOTH_ON);

    const first = await post(pathOf(me, "summary"));
    expect(first.statusCode).toBe(200);
    expect(await record.emails(me)).toEqual({
      weeklySummary: false,
      reminderDay: "friday",
    });

    // A second POST answers the same and changes nothing more
    const second = await post(pathOf(me, "summary"));
    expect([second.statusCode, second.body]).toEqual([200, first.body]);
    expect(await record.emails(me)).toEqual({
      weeklySummary: false,
      reminderDay: "friday",
    });

    await post(pathOf(me, "reminder"));
    expect(await record.emails(me)).toEqual({
      weeklySummary: false,
      reminderDay: null,
    });
    expect(await record.emails(other)).toEqual(BOTH_ON);
  });

  it("changes nothing on GET", async () => {
    const me = await people.create();
    await record.setEmails(me, BOTH_ON);
    const { app } = await start(store.turnOff);
    const res = await app.inject(pathOf(me, "summary"));
    expect(res.statusCode).toBe(303);
    expect(await record.emails(me)).toEqual(BOTH_ON);
  });

  it("changes nothing for a token that isn't ours", async () => {
    const me = await people.create();
    await record.setEmails(me, BOTH_ON);
    const forged = createUnsubscribeLinks(randomBytes(32), `${ORIGIN}/api`)
      .url({ userId: me, kind: "summary" })
      .slice(`${ORIGIN}/api`.length);
    for (const url of [
      forged,
      pathOf(me, "summary").replace("summary", "reminder"),
    ]) {
      expect((await post(url)).statusCode).toBe(404);
    }
    expect(await record.emails(me)).toEqual(BOTH_ON);
  });

  it("answers a link from old mail the same when the account is gone", async () => {
    const me = await people.create();
    await record.setEmails(me, BOTH_ON);
    const mine = await post(pathOf(me, "summary"));
    const gone = await post(pathOf(randomUUID(), "summary"));
    expect([gone.statusCode, gone.body]).toEqual([200, mine.body]);
  });
});
