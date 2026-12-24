import { randomUUID } from "node:crypto";
import {
  DEADLINE_GRACE_MS,
  LISTED_SESSIONS,
  MAX_RUNS,
} from "@meritory/contracts";
import { HTML_ATTACKS, SQL_ATTACKS } from "@meritory/security-testing";
import {
  createDatabase,
  createMistakeStore,
  createPracticeStore,
  createRankStore,
  createRecallStore,
  createRecordStore,
  createStampStore,
  type MistakeStore,
  type PracticeStore,
  type RankStore,
  type RecallStore,
  type RecordStore,
  type StampStore,
} from "@meritory/server";
import { testUsers } from "@meritory/server/testing";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import { findExercise, type ServedContent } from "./content.ts";
import type { CurrentSession } from "./session.ts";
import { builtContent } from "./test-content.ts";

const url = process.env.TEST_DATABASE_URL;

const ORIGIN = "https://meritory.test";
const MINUTE = 60 * 1000;
const NOW = new Date("2026-12-02T14:00:00Z");

const CODING = {
  trackId: "sample",
  chapterId: "splitting-amounts",
  exerciseId: "share-the-bill",
};
const DESIGN = {
  trackId: "sample",
  chapterId: "splitting-amounts",
  exerciseId: "group-trip-costs",
};

const DEBRIEF = { lookedUp: false, explained: true };

let app: Awaited<ReturnType<typeof buildApp>> | undefined;
let content: ServedContent;

beforeAll(async () => {
  content = await builtContent();
});

afterEach(async () => {
  await app?.close();
  app = undefined;
});

// Fails the test if a refused request ever reaches the database
const UNREACHABLE = new Proxy({} as PracticeStore, {
  get: () => () => {
    throw new Error("A refused request reached the store");
  },
});

const signedIn = (id: string): CurrentSession => ({
  user: { id, name: "Anna", email: "anna@example.com" },
  sessionId: randomUUID(),
  fresh: true,
});

async function start(options: {
  practice: PracticeStore;
  mistakes?: MistakeStore;
  recall?: RecallStore;
  ranks?: RankStore;
  record?: RecordStore;
  stamps?: StampStore;
  chapters?: ServedContent["chapters"];
  sessions?: Record<string, CurrentSession>;
  now?: () => Date;
}) {
  const sessions = options.sessions ?? {
    "session=good": signedIn(randomUUID()),
  };
  app = await buildApp({
    pingDatabase: async () => true,
    handleAuth: async () => new Response(null),
    publicApiUrl: `${ORIGIN}/api`,
    webOrigin: ORIGIN,
    currentSession: async (headers) =>
      sessions[headers.get("cookie") ?? ""] ?? null,
    accountSessions: UNREACHABLE as never,
    signInMethods: UNREACHABLE as never,
    accountDeletion: UNREACHABLE as never,
    dataExport: UNREACHABLE as never,
    content: options.chapters
      ? { ...content, chapters: options.chapters }
      : content,
    recall: options.recall ?? (UNREACHABLE as unknown as RecallStore),
    practice: options.practice,
    mistakes: options.mistakes ?? (UNREACHABLE as unknown as MistakeStore),
    marks: UNREACHABLE as never,
    record: options.record ?? (UNREACHABLE as never),
    ranks: options.ranks ?? (UNREACHABLE as never),
    stamps: options.stamps ?? (UNREACHABLE as never),
    now: options.now,
  });
  return app;
}

/** The served chapters, with a brief on the design exercise whose one fact was checked that day */
const withBrief = (checkedOn: string): ServedContent["chapters"] =>
  content.chapters.map((chapter) => ({
    ...chapter,
    exercises: (chapter.exercises ?? []).map((exercise) =>
      exercise.id === DESIGN.exerciseId
        ? {
            ...exercise,
            brief: {
              patterns: [{ id: "split-a-cost" }, { id: "who-owes-whom" }],
              facts: ["rounding"],
              known: [{ id: "rounding", checkedOn }],
            },
          }
        : exercise,
    ),
  }));

const BRIEF_ROWS = [
  "split-a-cost",
  "who-owes-whom",
  "who-knows-it",
  "monthly-cost",
  "new-things",
];

const recordOption = (name: string) => ({
  name,
  cells: Object.fromEntries(BRIEF_ROWS.map((row) => [row, `${name}: ${row}`])),
});

/** A finished record against the brief above, as the text a session saves */
const record = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    options: [
      recordOption("A spreadsheet"),
      recordOption("A small database"),
      { name: "", cells: {} },
    ],
    pick: 0,
    decision: "We will keep the spreadsheet.",
    consequences: "Nothing new to run, and no history of changes.",
    revisit: "More than one group uses it.",
    ...over,
  });

const startBody = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  ...CODING,
  mode: "practice",
  ...over,
});

describe("practice routes refuse bad requests before the database", () => {
  const id = randomUUID();
  const routes = [
    {
      method: "POST" as const,
      url: "/v1/practice/sessions",
      payload: startBody(),
    },
    {
      method: "GET" as const,
      url: "/v1/practice/sessions?trackId=sample&exerciseId=share-the-bill",
    },
    { method: "GET" as const, url: `/v1/practice/sessions/${id}` },
    { method: "GET" as const, url: "/v1/practice/transfer-checks" },
    {
      method: "POST" as const,
      url: `/v1/practice/sessions/${id}/lock`,
      payload: { answer: "x" },
    },
    {
      method: "POST" as const,
      url: `/v1/practice/sessions/${id}/draft`,
      payload: { answer: "x" },
    },
    {
      method: "POST" as const,
      url: `/v1/practice/sessions/${id}/finish`,
      payload: { scores: {}, ...DEBRIEF },
    },
    {
      method: "POST" as const,
      url: `/v1/practice/sessions/${id}/time`,
      payload: { id: randomUUID(), seconds: 60 },
    },
  ];

  it("answers 401 without a session", async () => {
    const api = await start({ practice: UNREACHABLE });
    for (const route of routes) {
      const res = await api.inject({ ...route, headers: { origin: ORIGIN } });
      expect(res.statusCode, `${route.method} ${route.url}`).toBe(401);
    }
  });

  it("refuses changes from another site", async () => {
    const api = await start({ practice: UNREACHABLE });
    for (const route of routes.filter((r) => r.method !== "GET")) {
      for (const headers of [
        { origin: "https://evil.example" },
        { "sec-fetch-site": "cross-site" },
      ]) {
        const res = await api.inject({
          ...route,
          headers: { cookie: "session=good", ...headers },
        });
        expect(res.statusCode, `${route.method} ${route.url}`).toBe(403);
      }
    }
  });

  it("refuses attack strings in every id and field", async () => {
    const api = await start({ practice: UNREACHABLE });
    const headers = { cookie: "session=good", origin: ORIGIN };
    for (const attack of SQL_ATTACKS) {
      const part = encodeURIComponent(attack);
      for (const route of [
        { method: "GET" as const, url: `/v1/practice/sessions/${part}` },
        {
          method: "GET" as const,
          url: `/v1/practice/sessions?trackId=${part}&exerciseId=share-the-bill`,
        },
        {
          method: "POST" as const,
          url: "/v1/practice/sessions",
          payload: startBody({ exerciseId: attack }),
        },
        {
          method: "POST" as const,
          url: `/v1/practice/sessions/${id}/finish`,
          payload: { scores: { [attack]: 3 }, ...DEBRIEF },
        },
        {
          method: "POST" as const,
          url: `/v1/practice/sessions/${id}/finish`,
          payload: { scores: {}, cause: attack, ...DEBRIEF },
        },
        {
          method: "POST" as const,
          url: `/v1/practice/sessions/${id}/time`,
          payload: { id: attack, seconds: 60 },
        },
      ]) {
        const res = await api.inject({ ...route, headers });
        expect(res.statusCode, `${route.url} ${attack}`).toBe(400);
      }
    }
  });

  it("refuses NUL in answers and line breaks in a lesson", async () => {
    const api = await start({ practice: UNREACHABLE });
    const headers = { cookie: "session=good", origin: ORIGIN };
    for (const payload of [
      { answer: "a\u0000b" },
      { answer: "x".repeat(20001) },
    ]) {
      const res = await api.inject({
        method: "POST",
        url: `/v1/practice/sessions/${id}/lock`,
        headers,
        payload,
      });
      expect(res.statusCode).toBe(400);
    }
    for (const lesson of ["one\ntwo", "x".repeat(201)]) {
      const res = await api.inject({
        method: "POST",
        url: `/v1/practice/sessions/${id}/finish`,
        headers,
        payload: { scores: {}, lesson, ...DEBRIEF },
      });
      expect(res.statusCode).toBe(400);
    }
  });

  it("refuses time that isn't a whole number of seconds up to a day", async () => {
    const api = await start({ practice: UNREACHABLE });
    for (const seconds of [0, -5, 1.5, 86401, "60"]) {
      const res = await api.inject({
        method: "POST",
        url: `/v1/practice/sessions/${id}/time`,
        headers: { cookie: "session=good", origin: ORIGIN },
        payload: { id: randomUUID(), seconds },
      });
      expect(res.statusCode, String(seconds)).toBe(400);
    }
  });

  it("refuses unknown exercises and minutes that don't fit the mode", async () => {
    const api = await start({ practice: UNREACHABLE });
    const headers = { cookie: "session=good", origin: ORIGIN };
    for (const [payload, status] of [
      [startBody({ exerciseId: "nope" }), 404],
      [startBody({ minutes: 45 }), 400],
      [startBody({ mode: "rehearsal", minutes: 45 }), 400],
      [startBody({ ...DESIGN, mode: "rehearsal" }), 400],
      [startBody({ ...DESIGN, mode: "rehearsal", minutes: 91 }), 400],
    ] as const) {
      const res = await api.inject({
        method: "POST",
        url: "/v1/practice/sessions",
        headers,
        payload,
      });
      expect(res.statusCode, JSON.stringify(payload)).toBe(status);
    }
  });

  it("won't start a brief whose fact is due for a recheck", async () => {
    // Checked on 1 June, so due on 1 December, the day before the test's clock
    const api = await start({
      practice: UNREACHABLE,
      chapters: withBrief("2026-06-01"),
      now: () => NOW,
    });
    const res = await api.inject({
      method: "POST",
      url: "/v1/practice/sessions",
      headers: { cookie: "session=good", origin: ORIGIN },
      payload: startBody(DESIGN),
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("practice_paused");
  });

  it("won't start a brief when the track no longer has one of its facts", async () => {
    const chapters = withBrief("2026-11-20").map((chapter) => ({
      ...chapter,
      exercises: (chapter.exercises ?? []).map((exercise) =>
        exercise.brief
          ? { ...exercise, brief: { ...exercise.brief, known: [] } }
          : exercise,
      ),
    }));
    const api = await start({
      practice: UNREACHABLE,
      chapters,
      now: () => NOW,
    });
    const res = await api.inject({
      method: "POST",
      url: "/v1/practice/sessions",
      headers: { cookie: "session=good", origin: ORIGIN },
      payload: startBody(DESIGN),
    });
    expect(res.json().code).toBe("practice_paused");
  });

  it("won't rehearse a decision record against the clock", async () => {
    const api = await start({
      practice: UNREACHABLE,
      chapters: withBrief("2026-11-20"),
      now: () => NOW,
    });
    const res = await api.inject({
      method: "POST",
      url: "/v1/practice/sessions",
      headers: { cookie: "session=good", origin: ORIGIN },
      payload: startBody({ ...DESIGN, mode: "rehearsal", minutes: 45 }),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain("decision record");
  });
});

describe.skipIf(!url)("practice routes against Postgres", () => {
  const database = createDatabase(url ?? "");
  const store = createPracticeStore(database.db, {
    maxRuns: MAX_RUNS,
    deadlineGraceMs: DEADLINE_GRACE_MS,
    listed: LISTED_SESSIONS,
  });
  const recall = createRecallStore(database.db);
  const users = testUsers(database.db);

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  let clock = NOW;

  async function twoLearners(chapters?: ServedContent["chapters"]) {
    const [anna, other] = [await users.create(), await users.create()];
    clock = NOW;
    const api = await start({
      practice: store,
      mistakes: createMistakeStore(database.db),
      recall,
      ranks: createRankStore(database.db),
      record: createRecordStore(database.db),
      stamps: createStampStore(database.db),
      chapters,
      sessions: {
        "session=anna": signedIn(anna),
        "session=other": signedIn(other),
      },
      now: () => clock,
    });
    const as =
      (cookie: string) =>
      (method: "GET" | "POST", url: string, payload?: object) =>
        api.inject({
          method,
          url,
          headers: { cookie: `session=${cookie}`, origin: ORIGIN },
          payload,
        });
    return {
      anna: as("anna"),
      other: as("other"),
      annaId: anna,
      otherId: other,
    };
  }

  const designCriteria = () =>
    (findExercise(content.chapters, DESIGN)?.rubric.criteria ?? [])
      .filter((c) => c.scoredBy === "self")
      .map((c) => c.id);

  it("starts with the versions being served, and resumes the open one", async () => {
    const { anna } = await twoLearners();
    const served = findExercise(content.chapters, CODING);
    const first = await anna("POST", "/v1/practice/sessions", startBody());
    expect(first.statusCode).toBe(201);
    expect(first.headers["cache-control"]).toBe("no-store");
    expect(first.json()).toMatchObject({
      exerciseVersion: served?.version,
      rubricVersion: served?.rubric.version,
      startedAt: NOW.toISOString(),
      endsAt: null,
    });
    const again = await anna("POST", "/v1/practice/sessions", startBody());
    expect(again.statusCode).toBe(200);
    expect(again.json().id).toBe(first.json().id);
  });

  it("answers 404 to anyone but the owner", async () => {
    const { anna, other } = await twoLearners();
    const id = (await anna("POST", "/v1/practice/sessions", startBody())).json()
      .id;
    const base = `/v1/practice/sessions/${id}`;
    expect((await other("GET", base)).statusCode).toBe(404);
    expect(
      (await other("POST", `${base}/lock`, { answer: "x" })).statusCode,
    ).toBe(404);
    expect(
      (await other("POST", `${base}/finish`, { scores: {}, ...DEBRIEF }))
        .statusCode,
    ).toBe(404);
    const listed = await other(
      "GET",
      "/v1/practice/sessions?trackId=sample&exerciseId=share-the-bill",
    );
    expect(listed.json()).toEqual({ open: [], finished: [] });
    expect((await anna("GET", base)).statusCode).toBe(200);
  });

  it("saves time for the owner while the session is open", async () => {
    const { anna, other } = await twoLearners();
    const id = (await anna("POST", "/v1/practice/sessions", startBody())).json()
      .id;
    const time = `/v1/practice/sessions/${id}/time`;
    const part = { id: randomUUID(), seconds: 600 };
    const saved = await anna("POST", time, part);
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toEqual({ activeSeconds: 600 });
    // A retried save counts once
    expect((await anna("POST", time, part)).json()).toEqual({
      activeSeconds: 600,
    });
    expect(
      (await other("POST", time, { id: randomUUID(), seconds: 60 })).statusCode,
    ).toBe(404);
    const design = (
      await anna("POST", "/v1/practice/sessions", startBody(DESIGN))
    ).json().id;
    await anna("POST", `/v1/practice/sessions/${design}/time`, {
      id: randomUUID(),
      seconds: 300,
    });
    const finished = await anna(
      "POST",
      `/v1/practice/sessions/${design}/finish`,
      {
        scores: Object.fromEntries(designCriteria().map((c) => [c, 3])),
        activeSeconds: 420,
        ...DEBRIEF,
      },
    );
    expect(finished.statusCode).toBe(200);
    const late = await anna("POST", `/v1/practice/sessions/${design}/time`, {
      id: randomUUID(),
      seconds: 60,
    });
    expect(late.statusCode).toBe(409);
    expect(late.json().code).toBe("practice_finished");
  });

  const designFinish = (over: object = {}) => ({
    scores: Object.fromEntries(designCriteria().map((c) => [c, 3])),
    ...DEBRIEF,
    ...over,
  });

  const SIBLING = {
    trackId: "sample",
    chapterId: "splitting-amounts",
    exerciseId: "shared-server-bill",
    title: "Billing teams for the servers they share",
  };

  it("sets a transfer check 3 days out, on the learner's own day", async () => {
    const { anna, other, annaId, otherId } = await twoLearners();
    // 3 p.m. in Toronto on December 2 is already 5 a.m. on December 3 in Tokyo
    clock = new Date("2026-12-02T20:00:00Z");
    await recall.saveSettings(annaId, { timeZone: "America/Toronto" });
    await recall.saveSettings(otherId, { timeZone: "Asia/Tokyo" });
    for (const [who, dueOn] of [
      [anna, "2026-12-05"],
      [other, "2026-12-06"],
    ] as const) {
      const started = await who(
        "POST",
        "/v1/practice/sessions",
        startBody(DESIGN),
      );
      expect(started.json()).toMatchObject({
        checkFor: null,
        nextCheck: { ...SIBLING, dueOn },
      });
      const finished = await who(
        "POST",
        `/v1/practice/sessions/${started.json().id}/finish`,
        designFinish(),
      );
      expect(finished.json().nextCheck).toEqual({ ...SIBLING, dueOn });
    }
    // A second Debrief keeps the first date
    clock = new Date("2026-12-03T20:00:00Z");
    const again = await anna(
      "POST",
      "/v1/practice/sessions",
      startBody(DESIGN),
    );
    expect(again.json().nextCheck.dueOn).toBe("2026-12-05");
  });

  it("lists a check from its day, and the next session there is the check", async () => {
    const { anna, other, annaId } = await twoLearners();
    clock = new Date("2026-12-02T20:00:00Z");
    await recall.saveSettings(annaId, { timeZone: "America/Toronto" });
    const first = await anna(
      "POST",
      "/v1/practice/sessions",
      startBody(DESIGN),
    );
    await anna(
      "POST",
      `/v1/practice/sessions/${first.json().id}/finish`,
      designFinish(),
    );
    const checks = "/v1/practice/transfer-checks";
    // 3 a.m. on December 5 is still December 4's day
    clock = new Date("2026-12-05T08:00:00Z");
    expect((await anna("GET", checks)).json()).toEqual({ checks: [] });
    clock = new Date("2026-12-05T09:00:00Z");
    const due = await anna("GET", checks);
    expect(due.statusCode).toBe(200);
    expect(due.headers["cache-control"]).toBe("no-store");
    expect(due.json()).toEqual({
      checks: [
        {
          id: expect.any(String),
          ...SIBLING,
          kind: "design",
          forTitle: "An app that splits a trip's costs",
          dueOn: "2026-12-05",
        },
      ],
    });
    expect((await other("GET", checks)).json()).toEqual({ checks: [] });

    const checking = await anna(
      "POST",
      "/v1/practice/sessions",
      startBody({ ...DESIGN, exerciseId: SIBLING.exerciseId }),
    );
    expect(checking.json()).toMatchObject({
      checkFor: {
        trackId: "sample",
        chapterId: "splitting-amounts",
        exerciseId: "group-trip-costs",
        title: "An app that splits a trip's costs",
      },
      nextCheck: null,
    });
    await anna(
      "POST",
      `/v1/practice/sessions/${checking.json().id}/finish`,
      designFinish(),
    );
    expect((await anna("GET", checks)).json()).toEqual({ checks: [] });
  });

  it("sets no check when the sibling isn't in the content", async () => {
    const chapters = content.chapters.map((chapter) => ({
      ...chapter,
      exercises: chapter.exercises?.map((exercise) =>
        exercise.id === "group-trip-costs"
          ? { ...exercise, sibling: "not-in-the-content" }
          : exercise,
      ),
    }));
    const { anna } = await twoLearners(chapters);
    const started = await anna(
      "POST",
      "/v1/practice/sessions",
      startBody(DESIGN),
    );
    expect(started.json().nextCheck).toBeNull();
    const finished = await anna(
      "POST",
      `/v1/practice/sessions/${started.json().id}/finish`,
      designFinish(),
    );
    expect(finished.statusCode).toBe(200);
    expect(finished.json().nextCheck).toBeNull();
    clock = new Date("2026-12-20T20:00:00Z");
    expect((await anna("GET", "/v1/practice/transfer-checks")).json()).toEqual({
      checks: [],
    });
  });

  it("runs a rehearsal from start to finish", async () => {
    const { anna } = await twoLearners();
    const started = await anna(
      "POST",
      "/v1/practice/sessions",
      startBody({ ...DESIGN, mode: "rehearsal", minutes: 45 }),
    );
    expect(started.json().endsAt).toBe(
      new Date(NOW.getTime() + 45 * MINUTE).toISOString(),
    );
    const base = `/v1/practice/sessions/${started.json().id}`;
    const scores = Object.fromEntries(designCriteria().map((id) => [id, 2]));
    const debrief = { scores, cause: "froze", ...DEBRIEF };
    expect((await anna("POST", `${base}/finish`, debrief)).json().code).toBe(
      "practice_not_locked",
    );
    clock = new Date(NOW.getTime() + 30 * MINUTE);
    const answer = HTML_ATTACKS.join("\n");
    const locked = await anna("POST", `${base}/lock`, { answer });
    expect(locked.json()).toMatchObject({ answer });
    expect(
      (await anna("POST", `${base}/finish`, { ...debrief, answer: "x" }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await anna("POST", `${base}/finish`, {
          ...debrief,
          firstPassSeconds: 60,
        })
      ).statusCode,
    ).toBe(400);
    const finished = await anna("POST", `${base}/finish`, {
      ...debrief,
      lesson: "Say the trade-off out loud",
      activeSeconds: 1800,
    });
    expect(finished.statusCode).toBe(200);
    expect(finished.json()).toMatchObject({
      total: 2 * designCriteria().length,
      passed: false,
      cause: "froze",
      lesson: "Say the trade-off out loud",
      lookedUp: false,
      explained: true,
      finishedAt: clock.toISOString(),
    });
    expect((await anna("POST", `${base}/finish`, debrief)).json().code).toBe(
      "practice_finished",
    );
    const listed = await anna(
      "GET",
      `/v1/practice/sessions?trackId=${DESIGN.trackId}&exerciseId=${DESIGN.exerciseId}`,
    );
    expect(listed.json().finished).toEqual([
      expect.objectContaining({ id: started.json().id, mode: "rehearsal" }),
    ]);
  });

  it("refuses a rehearsal answer after the clock and its grace", async () => {
    const { anna } = await twoLearners();
    const id = (
      await anna(
        "POST",
        "/v1/practice/sessions",
        startBody({ ...DESIGN, mode: "rehearsal", minutes: 5 }),
      )
    ).json().id;
    clock = new Date(NOW.getTime() + 5 * MINUTE + DEADLINE_GRACE_MS + 1000);
    const late = await anna("POST", `/v1/practice/sessions/${id}/lock`, {
      answer: "late",
    });
    expect(late.statusCode).toBe(409);
    expect(late.json().code).toBe("practice_deadline_passed");
  });

  it("keeps the last draft when the lock comes after the grace", async () => {
    const { anna, other } = await twoLearners();
    const id = (
      await anna(
        "POST",
        "/v1/practice/sessions",
        startBody({ ...DESIGN, mode: "rehearsal", minutes: 5 }),
      )
    ).json().id;
    const base = `/v1/practice/sessions/${id}`;
    expect(
      (await other("POST", `${base}/draft`, { answer: "x" })).statusCode,
    ).toBe(404);
    clock = new Date(NOW.getTime() + 4 * MINUTE);
    const draft = await anna("POST", `${base}/draft`, { answer: "So far" });
    expect(draft.statusCode).toBe(204);
    clock = new Date(NOW.getTime() + 5 * MINUTE + DEADLINE_GRACE_MS + 1000);
    const tooLate = await anna("POST", `${base}/draft`, { answer: "More" });
    expect(tooLate.statusCode).toBe(409);
    const late = await anna("POST", `${base}/lock`, { answer: "More" });
    expect(late.statusCode).toBe(200);
    expect(late.json()).toMatchObject({ answer: "So far" });
    // The answer can't change once it's locked
    const after = await anna("POST", `${base}/draft`, { answer: "Changed" });
    expect(after.statusCode).toBe(409);
    expect((await anna("GET", base)).json()).toMatchObject({
      answer: "So far",
    });
  });

  it("keeps drafts for rehearsals only", async () => {
    const { anna } = await twoLearners();
    const id = (
      await anna("POST", "/v1/practice/sessions", startBody(DESIGN))
    ).json().id;
    const res = await anna("POST", `/v1/practice/sessions/${id}/draft`, {
      answer: "x",
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("practice_not_rehearsal");
  });

  it("finishes a brief only with a whole decision record", async () => {
    const { anna } = await twoLearners(withBrief("2026-11-20"));
    const started = await anna(
      "POST",
      "/v1/practice/sessions",
      startBody(DESIGN),
    );
    expect(started.statusCode).toBe(201);
    const base = `/v1/practice/sessions/${started.json().id}/finish`;
    const scores = Object.fromEntries(designCriteria().map((c) => [c, 4]));
    for (const answer of [
      undefined,
      "Keep the spreadsheet.",
      record({ pick: null }),
      record({ revisit: "" }),
      record({
        options: [
          recordOption("Only one"),
          { name: "", cells: {} },
          { name: "", cells: {} },
        ],
      }),
      record({ score: 4 }),
      ...HTML_ATTACKS.slice(0, 3),
    ]) {
      const res = await anna("POST", base, { scores, answer, ...DEBRIEF });
      expect(res.statusCode, String(answer)).toBe(400);
      expect(res.json().code).toBe("practice_record_incomplete");
    }
    const answer = record();
    const done = await anna("POST", base, { scores, answer, ...DEBRIEF });
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({ passed: true, answer });
  });

  it("keeps a record's text as it was sent, attack strings included", async () => {
    const { anna } = await twoLearners(withBrief("2026-11-20"));
    const id = (
      await anna("POST", "/v1/practice/sessions", startBody(DESIGN))
    ).json().id;
    const scores = Object.fromEntries(designCriteria().map((c) => [c, 4]));
    const answer = record({
      decision: HTML_ATTACKS[0],
      revisit: SQL_ATTACKS[0],
    });
    const done = await anna("POST", `/v1/practice/sessions/${id}/finish`, {
      scores,
      answer,
      ...DEBRIEF,
    });
    expect(done.statusCode).toBe(200);
    expect(JSON.parse(done.json().answer).decision).toBe(HTML_ATTACKS[0]);
  });

  it("checks scores against the rubric the session started on", async () => {
    const { anna } = await twoLearners();
    const id = (
      await anna("POST", "/v1/practice/sessions", startBody(DESIGN))
    ).json().id;
    const base = `/v1/practice/sessions/${id}/finish`;
    const [first, ...rest] = designCriteria();
    const some = Object.fromEntries(rest.map((c) => [c, 4]));
    for (const scores of [some, { ...some, [first as string]: 4, extra: 2 }]) {
      const res = await anna("POST", base, { scores, ...DEBRIEF });
      expect(res.json().code).toBe("practice_scores_dont_match");
    }
    const all = { ...some, [first as string]: 4 };
    const withCause = { scores: all, cause: "froze", ...DEBRIEF };
    expect((await anna("POST", base, withCause)).json().code).toBe(
      "practice_cause_doesnt_fit",
    );
    const done = await anna("POST", base, {
      scores: all,
      answer: "Answer",
      ...DEBRIEF,
    });
    expect(done.json()).toMatchObject({ passed: true, answer: "Answer" });
  });

  it("sets Correctness from the last run and asks for a cause on a miss", async () => {
    const { anna, annaId } = await twoLearners();
    const id = (await anna("POST", "/v1/practice/sessions", startBody())).json()
      .id;
    const base = `/v1/practice/sessions/${id}/finish`;
    const self = { approach: 3, "code-quality": 3, communication: 2 };
    expect(
      (await anna("POST", base, { scores: self, ...DEBRIEF })).json().code,
    ).toBe("practice_no_run");
    const tests = (passing: number) =>
      Array.from({ length: 11 }, (_, i) => ({
        name: `case ${i}`,
        status: i < passing ? ("pass" as const) : ("fail" as const),
      }));
    for (const passing of [11, 8]) {
      await store.addRun(annaId, id, {
        language: "typescript",
        status: passing === 11 ? "pass" : "fail",
        tests: tests(passing),
        code: "export {}",
        durationMs: 40,
        ranAt: new Date(NOW.getTime() + (11 - passing) * 1000),
      });
    }
    expect(
      (await anna("POST", base, { scores: self, ...DEBRIEF })).json().code,
    ).toBe("practice_cause_doesnt_fit");
    const miss = {
      scores: self,
      cause: "code-bug",
      lesson: "Round down first",
      ...DEBRIEF,
    };
    expect(
      (
        await anna("POST", base, {
          ...miss,
          activeSeconds: 600,
          firstPassSeconds: 900,
        })
      ).statusCode,
    ).toBe(400);
    const done = await anna("POST", base, {
      ...miss,
      activeSeconds: 900,
      firstPassSeconds: 600,
    });
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({
      scores: { ...self, correctness: 2 },
      total: 10,
      max: 16,
      passed: false,
      cause: "code-bug",
    });
  });
});
