import { randomUUID } from "node:crypto";
import {
  DEADLINE_GRACE_MS,
  LISTED_SESSIONS,
  MAX_RUNS,
  type RecallSessionResponse,
} from "@meritory/contracts";
import {
  HTML_ATTACKS,
  SQL_ATTACKS,
  URL_ATTACKS,
} from "@meritory/security-testing";
import {
  createDatabase,
  createMistakeStore,
  createPracticeStore,
  createProgressStore,
  createRankStore,
  createRecallStore,
  createRecordStore,
  createStampStore,
  type ProgressStore,
  type StoredProgressCounts,
} from "@meritory/server";
import { testUsers } from "@meritory/server/testing";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import type { ServedContent } from "./content.ts";
import { RESET_LIMITS } from "./reset.ts";
import type { CurrentSession } from "./session.ts";

const ORIGIN = "https://meritory.test";
const NOW = new Date("2026-12-29T15:00:00Z");
const COUNTS = "/v1/me/progress";
const RESET = "/v1/me/progress/reset";

let app: Awaited<ReturnType<typeof buildApp>> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

// Fails the test if a request ever reaches a store it shouldn't
const UNREACHABLE = new Proxy(
  {},
  {
    get: () => () => {
      throw new Error("A refused request reached the store");
    },
  },
);

const signedIn = (name: string, fresh = true): CurrentSession => ({
  user: { id: randomUUID(), name, email: `${name}@meritory.test` },
  sessionId: randomUUID(),
  fresh,
});

const SESSIONS = {
  anna: signedIn("anna"),
  bryn: signedIn("bryn"),
  owner: signedIn("owner"),
  stale: signedIn("stale", false),
  staleOwner: { ...signedIn("owner", false) },
};

const counts = (cards: number): StoredProgressCounts => ({
  cards,
  attempts: 2,
  mistakes: 1,
  marks: 9,
});

function fakeProgress() {
  const resets: [string, string | null, Date][] = [];
  const store: ProgressStore = {
    async counts(userId) {
      const mine = userId === SESSIONS.anna.user.id;
      return {
        tracks: new Map(
          mine
            ? [
                ["system-design", counts(3)],
                ["job-company", counts(1)],
                ["dsa", counts(4)],
              ]
            : [],
        ),
        everything: mine ? counts(8) : counts(0),
      };
    },
    async reset(userId, trackId, now) {
      resets.push([userId, trackId, now]);
    },
  };
  return { store, resets };
}

const chapter = (trackId: string, chapterId: string) => ({
  trackId,
  chapterId,
  cards: [],
});

async function start(progress: ProgressStore = fakeProgress().store) {
  app = await buildApp({
    pingDatabase: async () => true,
    handleAuth: async () => new Response(null),
    publicApiUrl: `${ORIGIN}/api`,
    webOrigin: ORIGIN,
    currentSession: async (headers) =>
      SESSIONS[(headers.get("cookie") ?? "") as keyof typeof SESSIONS] ?? null,
    accountSessions: UNREACHABLE as never,
    signInMethods: UNREACHABLE as never,
    accountDeletion: UNREACHABLE as never,
    dataExport: UNREACHABLE as never,
    content: {
      chapters: [
        chapter("dsa", "arrays"),
        chapter("dsa", "graphs"),
        chapter("system-design", "webhooks"),
      ],
    } as unknown as ServedContent,
    recall: UNREACHABLE as never,
    practice: UNREACHABLE as never,
    mistakes: UNREACHABLE as never,
    marks: UNREACHABLE as never,
    record: UNREACHABLE as never,
    ranks: UNREACHABLE as never,
    stamps: UNREACHABLE as never,
    progress,
    isOwner: (email) => email === "owner@meritory.test",
    now: () => NOW,
  });
  return app;
}

type Who = keyof typeof SESSIONS | "nobody";

const send = (who: Who, payload: unknown, origin: string | null = ORIGIN) =>
  (app as NonNullable<typeof app>).inject({
    method: "POST",
    url: RESET,
    headers: {
      cookie: who,
      "content-type": "application/json",
      ...(origin ? { origin } : {}),
    },
    payload: JSON.stringify(payload),
  });

describe("what a reset would clear", () => {
  it("lists the content's tracks once each, with everything's total", async () => {
    await start();
    const res = await (app as NonNullable<typeof app>).inject({
      url: COUNTS,
      headers: { cookie: "anna" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toContain("no-store");
    expect(res.json()).toEqual({
      tracks: [
        { trackId: "dsa", counts: counts(4) },
        { trackId: "system-design", counts: counts(3) },
      ],
      everything: counts(8),
    });
  });

  it("gives each account only its own, and nobody else any", async () => {
    const api = await start();
    const bryn = await api.inject({ url: COUNTS, headers: { cookie: "bryn" } });
    expect(bryn.json()).toEqual({ tracks: [], everything: counts(0) });
    const res = await api.inject({ url: COUNTS });
    expect(res.statusCode).toBe(401);
  });
});

describe("resetting", () => {
  it("clears one track or everything, for the signed-in account", async () => {
    const { store, resets } = fakeProgress();
    await start(store);
    const one = await send("anna", { trackId: "dsa", confirm: " Reset " });
    expect([one.statusCode, one.body]).toEqual([204, ""]);
    const all = await send("bryn", {
      everything: true,
      confirm: "RESET everything",
    });
    expect(all.statusCode).toBe(204);
    expect(resets).toEqual([
      [SESSIONS.anna.user.id, "dsa", NOW],
      [SESSIONS.bryn.user.id, null, NOW],
    ]);
  });

  it("needs the words that go with what's being cleared", async () => {
    const { store, resets } = fakeProgress();
    await start(store);
    const dsa = { trackId: "dsa" };
    const all = { everything: true };
    for (const body of [
      dsa,
      { ...dsa, confirm: "" },
      { ...dsa, confirm: "rest" },
      { ...dsa, confirm: "reset everything" },
      all,
      { ...all, confirm: "reset" },
    ]) {
      const res = await send("anna", body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json().code).toBe("confirm_reset");
    }
    expect(resets).toEqual([]);
  });

  it("lets only the owner skip the words, and only for their own account", async () => {
    const { store, resets } = fakeProgress();
    await start(store);
    expect((await send("owner", { trackId: "dsa" })).statusCode).toBe(204);
    expect((await send("owner", { everything: true })).statusCode).toBe(204);
    expect(resets.map(([userId]) => userId)).toEqual([
      SESSIONS.owner.user.id,
      SESSIONS.owner.user.id,
    ]);
    const other = await send("owner", {
      everything: true,
      userId: SESSIONS.anna.user.id,
    });
    expect(other.statusCode).toBe(400);
    expect(resets).toHaveLength(2);
  });

  it("asks an old sign-in to confirm first, the owner's too", async () => {
    await start(UNREACHABLE as never);
    for (const who of ["stale", "staleOwner"] as const) {
      const res = await send(who, { trackId: "dsa", confirm: "reset" });
      expect(res.statusCode, who).toBe(403);
      expect(res.json().code).toBe("confirm_password");
    }
  });

  it("refuses no session, and any other site", async () => {
    await start(UNREACHABLE as never);
    const body = { trackId: "dsa", confirm: "reset" };
    expect((await send("nobody", body)).statusCode).toBe(401);
    for (const origin of ["https://evil.example", "null"]) {
      const res = await send("anna", body, origin);
      expect(res.statusCode, origin).toBe(403);
    }
    const crossSite = await (app as NonNullable<typeof app>).inject({
      method: "POST",
      url: RESET,
      headers: { cookie: "anna", "sec-fetch-site": "cross-site" },
      payload: body,
    });
    expect(crossSite.statusCode).toBe(403);
  });

  it("refuses a body that doesn't say exactly what to clear", async () => {
    await start(UNREACHABLE as never);
    const confirm = "reset everything";
    for (const body of [
      {},
      { confirm },
      { everything: false, confirm },
      { everything: "true", confirm },
      { trackId: "dsa", everything: true, confirm },
      { trackId: null, confirm },
      { trackId: ["dsa"], confirm },
      { trackId: "", confirm },
      [],
      null,
      { trackId: "dsa", confirm: "x".repeat(101) },
    ]) {
      const res = await send("anna", body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
    const huge = { trackId: "dsa", confirm: "x".repeat(5000) };
    expect((await send("anna", huge)).statusCode).toBe(413);
  });

  it("refuses attack strings, and a track that isn't there", async () => {
    await start(UNREACHABLE as never);
    for (const attack of [...SQL_ATTACKS, ...HTML_ATTACKS, ...URL_ATTACKS]) {
      const asTrack = await send("anna", { trackId: attack, confirm: "reset" });
      expect(asTrack.statusCode, attack).toBe(400);
      const asWords = await send("anna", { trackId: "dsa", confirm: attack });
      expect(asWords.statusCode, attack).toBe(400);
      expect(asWords.json().message).toBe('Type "reset" to confirm.');
      await app?.close();
      await start(UNREACHABLE as never);
    }
    // Company cards belong to saved jobs, so they aren't a track to pick
    for (const trackId of ["no-such-track", "job-company"]) {
      const res = await send("anna", { trackId, confirm: "reset" });
      expect(res.statusCode).toBe(404);
      expect(res.json().code).toBe("not_found");
    }
  });

  it("limits each account on its own", async () => {
    await start();
    const body = { trackId: "dsa", confirm: "reset" };
    for (let i = 0; i < RESET_LIMITS.resets; i++) {
      expect((await send("anna", body)).statusCode).toBe(204);
    }
    expect((await send("anna", body)).statusCode).toBe(429);
    expect((await send("bryn", body)).statusCode).toBe(204);
  });

  it("answers a failure without saying what broke", async () => {
    const { store } = fakeProgress();
    await start({
      ...store,
      reset: async () => {
        throw new Error("deadlock on recall_cards");
      },
    });
    const res = await send("anna", { trackId: "dsa", confirm: "reset" });
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain("recall_cards");
  });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("a reset against Postgres, through the routes", () => {
  const database = createDatabase(url ?? "");
  const people = testUsers(database.db);

  afterAll(async () => {
    await people.removeAll();
    await database.close();
  });

  async function open(userId: string) {
    app = await buildApp({
      pingDatabase: async () => true,
      handleAuth: async () => new Response(null),
      publicApiUrl: `${ORIGIN}/api`,
      webOrigin: ORIGIN,
      currentSession: async () => ({
        user: { id: userId, name: "Anna", email: "anna@meritory.test" },
        sessionId: randomUUID(),
        fresh: true,
      }),
      accountSessions: UNREACHABLE as never,
      signInMethods: UNREACHABLE as never,
      accountDeletion: UNREACHABLE as never,
      dataExport: UNREACHABLE as never,
      content: {
        chapters: [
          {
            trackId: "dsa",
            chapterId: "arrays",
            cards: [{ id: "card-a", version: 1, title: "A" }],
            skills: [{ id: "a", cards: ["card-a"], exercises: [] }],
          },
        ],
      } as unknown as ServedContent,
      recall: createRecallStore(database.db),
      practice: createPracticeStore(database.db, {
        maxRuns: MAX_RUNS,
        deadlineGraceMs: DEADLINE_GRACE_MS,
        listed: LISTED_SESSIONS,
      }),
      mistakes: createMistakeStore(database.db),
      marks: UNREACHABLE as never,
      record: createRecordStore(database.db),
      ranks: createRankStore(database.db),
      stamps: createStampStore(database.db),
      progress: createProgressStore(database.db),
      now: () => new Date(),
    });
    const api = app;
    return {
      get: async (path: string) => {
        const res = await api.inject({ url: `/v1${path}` });
        expect(res.statusCode, res.body).toBe(200);
        return res.json();
      },
      post: (path: string, payload?: object) =>
        api.inject({
          method: "POST",
          url: `/v1${path}`,
          headers: { origin: ORIGIN },
          ...(payload ? { payload } : {}),
        }),
    };
  }

  it("clears the study, keeps the rank, and never takes a held answer later", async () => {
    const { get, post } = await open(await people.create());
    const begin = () => post("/recall/tracks/dsa/chapters/arrays/start");
    const served = async () =>
      ((await get("/recall/session")) as RecallSessionResponse).cards[0];
    const answer = (addedAt: string | undefined, answeredAt: Date) => ({
      id: randomUUID(),
      trackId: "dsa",
      chapterId: "arrays",
      cardId: "card-a",
      cardVersion: 1,
      rating: "good",
      answeredAt: answeredAt.toISOString(),
      ...(addedAt ? { addedAt } : {}),
    });

    await begin();
    const first = await served();
    const before = new Date();
    expect(first?.addedAt).toBeDefined();
    expect((await get("/recall/ahead")).cards[0].addedAt).toBe(first?.addedAt);
    const saved = answer(first?.addedAt, before);
    expect((await post("/recall/reviews", saved)).statusCode).toBe(200);
    expect((await get("/progress")).ranks).toEqual([
      { trackId: "dsa", rank: "checked", recheckDue: false },
    ]);

    const reset = await post("/me/progress/reset", {
      trackId: "dsa",
      confirm: "reset",
    });
    expect(reset.statusCode).toBe(204);
    expect((await get("/me/progress")).tracks).toEqual([]);
    expect((await get("/progress")).ranks[0].recheckDue).toBe(false);

    await begin();
    const second = await served();
    expect(second?.isNew).toBe(true);
    // The same answer again, one the phone held, and one from an older build
    for (const body of [
      saved,
      answer(first?.addedAt, new Date()),
      answer(undefined, before),
    ]) {
      const res = await post("/recall/reviews", body);
      expect(res.statusCode, res.body).toBe(404);
      expect(res.json().code).toBe("recall_not_started");
    }
    expect((await served())?.isNew).toBe(true);
    const fresh = await post(
      "/recall/reviews",
      answer(second?.addedAt, new Date()),
    );
    expect(fresh.statusCode, fresh.body).toBe(200);

    const gone = await post(`/mistakes/${randomUUID()}/recalls`, {
      id: randomUUID(),
      step: "recall-1",
      rating: "got-it",
      answeredAt: new Date().toISOString(),
    });
    expect(gone.statusCode, gone.body).toBe(404);
    expect(gone.json().code).toBe("mistake_gone");
  });

  it("refuses a join time that isn't a real date", async () => {
    const { post } = await open(await people.create());
    const res = await post("/recall/reviews", {
      id: randomUUID(),
      trackId: "dsa",
      chapterId: "arrays",
      cardId: "card-a",
      cardVersion: 1,
      rating: "good",
      answeredAt: new Date().toISOString(),
      addedAt: "2026-12-29T15:00:00+99:99",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe("validation_failed");
  });
});
