import { randomUUID } from "node:crypto";
import {
  DEADLINE_GRACE_MS,
  LISTED_SESSIONS,
  MAX_RUNS,
  type Mistake,
  PRACTICE_CAUSES,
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
import { MISTAKE_LIMITS } from "./mistakes.ts";
import type { CurrentSession } from "./session.ts";
import { builtContent } from "./test-content.ts";

const url = process.env.TEST_DATABASE_URL;

const ORIGIN = "https://meritory.test";
const CHAPTER = { trackId: "sample", chapterId: "splitting-amounts" };
const TRIP = {
  ...CHAPTER,
  exerciseId: "group-trip-costs",
  title: "An app that splits a trip's costs",
};
const SERVER = {
  ...CHAPTER,
  exerciseId: "shared-server-bill",
  title: "Billing teams for the servers they share",
};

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
const UNREACHABLE = new Proxy({} as MistakeStore, {
  get: () => () => {
    throw new Error("A refused request reached the store");
  },
});

const signedIn = (id: string): CurrentSession => ({
  user: { id, name: "Test learner", email: "learner@example.com" },
  sessionId: randomUUID(),
  fresh: true,
});

async function start(options: {
  mistakes: MistakeStore;
  practice?: PracticeStore;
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
    content: { ...content, chapters: options.chapters ?? content.chapters },
    recall: options.recall ?? (UNREACHABLE as never),
    practice: options.practice ?? (UNREACHABLE as never),
    mistakes: options.mistakes,
    marks: UNREACHABLE as never,
    record: options.record ?? (UNREACHABLE as never),
    ranks: options.ranks ?? (UNREACHABLE as never),
    stamps: options.stamps ?? (UNREACHABLE as never),
    now: options.now,
  });
  return app;
}

const recallBody = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  step: "recall-1",
  rating: "got-it",
  ...over,
});

describe("mistake routes refuse bad requests before the database", () => {
  const recalls = `/v1/mistakes/${randomUUID()}/recalls`;
  const headers = { cookie: "session=good", origin: ORIGIN };

  it("answers 401 without a session", async () => {
    const api = await start({ mistakes: UNREACHABLE });
    for (const route of [
      { method: "GET" as const, url: "/v1/mistakes" },
      { method: "POST" as const, url: recalls, payload: recallBody() },
    ]) {
      const res = await api.inject({ ...route, headers: { origin: ORIGIN } });
      expect(res.statusCode, route.url).toBe(401);
    }
  });

  it("refuses changes from another site", async () => {
    const api = await start({ mistakes: UNREACHABLE });
    for (const from of [
      { origin: "https://evil.example" },
      { "sec-fetch-site": "cross-site" },
    ]) {
      const res = await api.inject({
        method: "POST",
        url: recalls,
        headers: { cookie: "session=good", ...from },
        payload: recallBody(),
      });
      expect(res.statusCode).toBe(403);
    }
  });

  it("refuses attack strings in every id and field", async () => {
    const api = await start({ mistakes: UNREACHABLE });
    for (const attack of [...SQL_ATTACKS, ...HTML_ATTACKS]) {
      for (const [url, payload] of [
        [`/v1/mistakes/${encodeURIComponent(attack)}/recalls`, recallBody()],
        [recalls, recallBody({ id: attack })],
        [recalls, recallBody({ step: attack })],
        [recalls, recallBody({ rating: attack })],
        [recalls, recallBody({ answeredAt: attack })],
      ] as const) {
        const res = await api.inject({ method: "POST", url, headers, payload });
        expect(res.statusCode, `${url} ${attack}`).toBe(400);
        expect(res.headers["content-type"]).toContain("application/json");
      }
    }
  });

  it("refuses a rating for the check, a time that isn't one, and the typed answer", async () => {
    const api = await start({ mistakes: UNREACHABLE });
    for (const payload of [
      recallBody({ step: "check" }),
      recallBody({ answer: "What I typed" }),
      { step: "recall-1", rating: "got-it" },
      recallBody({ answeredAt: "2026-12-03" }),
      recallBody({ answeredAt: "2026-02-30T10:00:00Z" }),
      recallBody({ answeredAt: 1_796_000_000_000 }),
      recallBody({ answeredAt: null }),
    ]) {
      const res = await api.inject({
        method: "POST",
        url: recalls,
        headers,
        payload,
      });
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
    }
  });
});

/** A design Debrief with the same level for each criterion */
const debrief = (level: number) => ({
  scores: Object.fromEntries(
    (findExercise(content.chapters, TRIP)?.rubric.criteria ?? [])
      .filter((c) => c.scoredBy === "self")
      .map((c) => [c.id, level]),
  ),
  lookedUp: false,
  explained: true,
});

describe.skipIf(!url)("mistake routes against Postgres", () => {
  const database = createDatabase(url ?? "");
  const practice = createPracticeStore(database.db, {
    maxRuns: MAX_RUNS,
    deadlineGraceMs: DEADLINE_GRACE_MS,
    listed: LISTED_SESSIONS,
  });
  const recall = createRecallStore(database.db);
  const mistakes = createMistakeStore(database.db);
  const ranks = createRankStore(database.db);
  const record = createRecordStore(database.db);
  const stamps = createStampStore(database.db);
  const users = testUsers(database.db);

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  let clock: Date;
  /** 3 p.m. in Toronto on this day */
  const on = (day: string) => {
    clock = new Date(`${day}T20:00:00Z`);
  };

  async function learners(
    options: {
      chapters?: ServedContent["chapters"];
      /** The same people again, with other content */
      ids?: readonly [string, string];
    } = {},
  ) {
    const ids =
      options.ids ?? ([await users.create(), await users.create()] as const);
    on("2026-12-02");
    for (const id of ids) {
      await recall.saveSettings(id, { timeZone: "America/Toronto" });
    }
    const api = await start({
      practice,
      recall,
      mistakes,
      ranks,
      record,
      stamps,
      chapters: options.chapters,
      sessions: {
        "session=0": signedIn(ids[0]),
        "session=1": signedIn(ids[1]),
      },
      now: () => clock,
    });
    const as = (learner: 0 | 1) => {
      const send = (method: "GET" | "POST", url: string, payload?: object) =>
        api.inject({
          method,
          url,
          headers: { cookie: `session=${learner}`, origin: ORIGIN },
          payload,
        });
      return {
        id: ids[learner],
        send,
        start: async (exercise: { exerciseId: string }) =>
          (
            await send("POST", "/v1/practice/sessions", {
              id: randomUUID(),
              ...CHAPTER,
              exerciseId: exercise.exerciseId,
              mode: "practice",
            })
          ).json(),
        async finish(sessionId: string, level: number, over: object = {}) {
          const finished = await send(
            "POST",
            `/v1/practice/sessions/${sessionId}/finish`,
            { ...debrief(level), ...over },
          );
          expect(finished.statusCode, finished.body).toBe(200);
          return finished.json();
        },
        list: async (): Promise<Mistake[]> =>
          (await send("GET", "/v1/mistakes")).json().mistakes,
        checks: async () =>
          (await send("GET", "/v1/practice/transfer-checks")).json().checks,
        recall: (mistakeId: string, over: Record<string, unknown> = {}) =>
          send("POST", `/v1/mistakes/${mistakeId}/recalls`, recallBody(over)),
      };
    };
    return { learner: as(0), other: as(1) };
  }

  type Learner = Awaited<ReturnType<typeof learners>>["learner"];

  const pass = async (
    learner: Learner,
    exercise: { exerciseId: string },
    over: object = {},
  ) => learner.finish((await learner.start(exercise)).id, 3, over);

  const miss = async (
    learner: Learner,
    exercise: { exerciseId: string },
    over: object = {},
  ) =>
    learner.finish((await learner.start(exercise)).id, 1, {
      cause: "unknown-approach",
      lesson: "Add up the shares first",
      ...over,
    });

  /** Misses the trip exercise on December 2 and recalls it twice, so its check is due on the 9th */
  async function atCheck(learner: Learner) {
    on("2026-12-02");
    await miss(learner, TRIP, { lesson: "Settle up at the end" });
    const id = (await learner.list())[0]?.id as string;
    on("2026-12-03");
    await learner.recall(id);
    on("2026-12-05");
    await learner.recall(id, { step: "recall-2" });
    return id;
  }

  /** The sample track with only the two design exercises */
  const designOnly = () => only(TRIP.exerciseId, SERVER.exerciseId);
  const only = (...ids: string[]) =>
    content.chapters.map((chapter) => ({
      ...chapter,
      exercises: chapter.exercises?.filter(({ id }) => ids.includes(id)),
    }));

  it("takes a miss through both recalls and a transfer check", async () => {
    const { learner } = await learners();
    await miss(learner, TRIP, {
      cause: "missed-edge-case",
      lesson: "Settle up at the end",
    });
    const listed = await learner.send("GET", "/v1/mistakes");
    expect(listed.statusCode).toBe(200);
    expect(listed.headers["cache-control"]).toBe("no-store");
    const first = {
      id: expect.any(String),
      ...TRIP,
      cardId: null,
      missedOn: "2026-12-02",
      cause: "missed-edge-case",
      line: "Settle up at the end",
      lineFor: TRIP,
      recall1On: null,
      recall2On: null,
      step: "recall-1",
      dueOn: "2026-12-03",
      due: false,
      check: null,
    };
    expect(listed.json()).toEqual({ mistakes: [first] });
    const id = listed.json().mistakes[0].id;

    on("2026-12-03");
    expect(await learner.list()).toEqual([{ ...first, due: true }]);
    const one = await learner.recall(id);
    expect(one.statusCode).toBe(200);
    expect(one.json()).toEqual({
      next: { step: "recall-2", dueOn: "2026-12-05" },
    });

    on("2026-12-05");
    expect((await learner.recall(id, { step: "recall-2" })).json()).toEqual({
      next: { step: "check", dueOn: "2026-12-09" },
    });
    on("2026-12-08");
    expect(await learner.checks()).toEqual([]);
    expect((await learner.list())[0]).toMatchObject({
      due: false,
      check: null,
    });

    on("2026-12-09");
    expect((await learner.list())[0]).toMatchObject({
      recall1On: "2026-12-03",
      recall2On: "2026-12-05",
      due: true,
      check: SERVER,
    });
    expect(await learner.checks()).toEqual([
      {
        id,
        ...SERVER,
        kind: "design",
        forTitle: TRIP.title,
        dueOn: "2026-12-09",
      },
    ]);
    const checking = await learner.start(SERVER);
    expect(checking).toMatchObject({ checkFor: TRIP, nextCheck: null });
    await learner.finish(checking.id, 3);
    expect(await learner.list()).toEqual([]);
    expect(await learner.checks()).toEqual([]);
  });

  it("needs a line on a miss that recall can fix, and saves nothing without one", async () => {
    const { learner } = await learners();
    const { id } = await learner.start(TRIP);
    const save = (over: object) =>
      learner.send("POST", `/v1/practice/sessions/${id}/finish`, {
        ...debrief(1),
        ...over,
      });
    const gaps = PRACTICE_CAUSES.filter(
      (cause) => cause !== "out-of-time" && cause !== "froze",
    );
    expect(gaps).toHaveLength(6);
    for (const cause of gaps) {
      for (const line of [{}, { lesson: "" }, { lesson: "   " }]) {
        const res = await save({ cause, ...line });
        expect(res.statusCode, cause).toBe(400);
        expect(res.json()).toEqual({
          code: "practice_line_needed",
          message:
            "Write one line to remember. The recall tomorrow asks for it.",
        });
      }
    }
    const open = await learner.send("GET", `/v1/practice/sessions/${id}`);
    expect(open.json()).toMatchObject({ finishedAt: null, scores: {} });
    expect(await learner.list()).toEqual([]);
  });

  it("asks for no line on a pass, or when time or nerves caused the miss", async () => {
    const { learner } = await learners();
    for (const cause of ["out-of-time", "froze"]) {
      const saved = await miss(learner, TRIP, { cause, lesson: undefined });
      expect(saved).toMatchObject({ cause, lesson: null });
    }
    expect((await pass(learner, TRIP)).lesson).toBeNull();
    expect(await learner.list()).toEqual([]);
  });

  it("says what a miss would set, before it's saved", async () => {
    const { learner } = await learners();
    const first = await learner.start(TRIP);
    expect(first.ifMissed).toEqual({
      recallOn: "2026-12-03",
      check: true,
      checkAgainOn: null,
    });
    const missed = await learner.finish(first.id, 1, {
      cause: "code-bug",
      lesson: "Settle up at the end",
    });
    expect(missed.ifMissed).toBeNull();
    expect((await learner.list())[0]?.dueOn).toBe("2026-12-03");

    await atCheck(learner);
    on("2026-12-09");
    expect((await learner.start(SERVER)).ifMissed).toEqual({
      recallOn: "2026-12-10",
      check: true,
      checkAgainOn: "2026-12-12",
    });
  });

  it("promises no transfer check once everything on the skill is solved", async () => {
    const { learner } = await learners({ chapters: designOnly() });
    await pass(learner, TRIP);
    // The other one is still unsolved, so it can check a miss
    expect((await learner.start(TRIP)).ifMissed?.check).toBe(true);
    await pass(learner, SERVER);
    expect((await learner.start(TRIP)).ifMissed?.check).toBe(false);
  });

  it("sets the day 3 check for a pass, and none while a mistake is open", async () => {
    const { learner } = await learners();
    const passed = await pass(learner, SERVER);
    expect(passed.nextCheck).toEqual({ ...TRIP, dueOn: "2026-12-05" });

    const { other } = await learners();
    const missed = await miss(other, TRIP);
    expect(missed.nextCheck).toBeNull();
    // Trying it again doesn't promise one either
    expect((await other.start(TRIP)).nextCheck).toBeNull();
  });

  it("uses each learner's own day", async () => {
    const { learner, other } = await learners();
    await recall.saveSettings(other.id, { timeZone: "Asia/Tokyo" });
    // 3 p.m. on December 2 in Toronto is already December 3 in Tokyo
    await miss(learner, TRIP);
    await miss(other, TRIP);
    expect((await learner.list())[0]?.dueOn).toBe("2026-12-03");
    expect((await other.list())[0]?.dueOn).toBe("2026-12-04");
    // 3 a.m. on December 3 is still December 2's day in Toronto
    clock = new Date("2026-12-03T08:00:00Z");
    expect((await learner.list())[0]?.due).toBe(false);
    clock = new Date("2026-12-03T09:00:00Z");
    expect((await learner.list())[0]?.due).toBe(true);
  });

  it("keeps a missed recall due, and says when one isn't", async () => {
    const { learner } = await learners();
    await miss(learner, TRIP);
    const id = (await learner.list())[0]?.id as string;
    const early = await learner.recall(id);
    expect(early.statusCode).toBe(409);
    expect(early.json().code).toBe("mistake_not_due");
    on("2026-12-03");
    const missed = await learner.recall(id, { rating: "missed" });
    expect(missed.json()).toEqual({
      next: { step: "recall-1", dueOn: "2026-12-03" },
    });
    expect((await learner.list())[0]).toMatchObject({
      step: "recall-1",
      due: true,
    });
  });

  it("counts a retry once, and refuses its id for another answer", async () => {
    const { learner } = await learners();
    await miss(learner, TRIP);
    const mistakeId = (await learner.list())[0]?.id as string;
    on("2026-12-03");
    const id = randomUUID();
    const saved = await learner.recall(mistakeId, { id });
    const again = await learner.recall(mistakeId, { id });
    expect([again.statusCode, again.json()]).toEqual([200, saved.json()]);
    const changed = await learner.recall(mistakeId, { id, rating: "missed" });
    expect(changed.statusCode).toBe(422);
    expect(changed.json().code).toBe("mistake_recall_id_reused");
  });

  describe("an answer given without a connection", () => {
    /** 3 p.m. in Toronto on this day */
    const given = (day: string) => ({ answeredAt: `${day}T20:00:00Z` });

    async function missed() {
      const { learner, other } = await learners();
      await miss(learner, TRIP);
      return { learner, other, id: (await learner.list())[0]?.id as string };
    }

    it("counts on the day it was given, so two can arrive together", async () => {
      const { learner, id } = await missed();
      on("2026-12-06");
      expect((await learner.recall(id, given("2026-12-03"))).json()).toEqual({
        next: { step: "recall-2", dueOn: "2026-12-05" },
      });
      const second = { step: "recall-2", ...given("2026-12-05") };
      expect((await learner.recall(id, second)).json()).toEqual({
        next: { step: "check", dueOn: "2026-12-09" },
      });
      expect((await learner.list())[0]).toMatchObject({
        recall1On: "2026-12-03",
        recall2On: "2026-12-05",
      });
    });

    it("uses the learner's own day, which starts at 4 a.m.", async () => {
      const { learner, id } = await missed();
      on("2026-12-06");
      // 3:59 a.m. in Toronto on the 3rd still belongs to the 2nd
      const early = { answeredAt: "2026-12-03T08:59:00Z" };
      expect((await learner.recall(id, early)).statusCode).toBe(409);
      const onTime = { answeredAt: "2026-12-03T04:00:00-05:00" };
      expect((await learner.recall(id, onTime)).json()).toEqual({
        next: { step: "recall-2", dueOn: "2026-12-05" },
      });
    });

    it("counts once however often it's sent", async () => {
      const { learner, id } = await missed();
      on("2026-12-06");
      const body = { id: randomUUID(), ...given("2026-12-03") };
      const first = await learner.recall(id, body);
      on("2026-12-07");
      const again = await learner.recall(id, body);
      expect(again.statusCode).toBe(200);
      expect(again.json()).toEqual(first.json());
    });

    it("can't be from the future", async () => {
      const { learner, id } = await missed();
      const ahead = given("2026-12-03");
      expect((await learner.recall(id, ahead)).statusCode).toBe(409);
      on("2026-12-03");
      expect((await learner.recall(id, given("2027-12-03"))).json()).toEqual({
        next: { step: "recall-2", dueOn: "2026-12-05" },
      });
    });

    it("isn't needed once the recall was done elsewhere", async () => {
      const { learner, id } = await missed();
      on("2026-12-04");
      await learner.recall(id);
      const late = await learner.recall(id, given("2026-12-03"));
      expect(late.statusCode).toBe(409);
      expect(late.json().code).toBe("mistake_not_due");
      expect((await learner.list())[0]).toMatchObject({
        step: "recall-2",
        dueOn: "2026-12-06",
      });
    });

    it("can't count for a miss that came after it", async () => {
      const { learner, id } = await missed();
      on("2026-12-04");
      await miss(learner, TRIP);
      on("2026-12-06");
      const late = await learner.recall(id, given("2026-12-03"));
      expect(late.statusCode).toBe(409);
      expect((await learner.list())[0]).toMatchObject({
        step: "recall-1",
        dueOn: "2026-12-05",
      });
    });

    it("is dated no earlier than the last answer, so a slow clock can't undo one", async () => {
      const { learner, id } = await missed();
      on("2026-12-05");
      await learner.recall(id, { rating: "missed" });
      on("2026-12-06");
      expect((await learner.recall(id, given("2026-12-03"))).json()).toEqual({
        next: { step: "recall-2", dueOn: "2026-12-07" },
      });
    });

    it("leaves the mistake open when its lessons left before it arrived", async () => {
      const { learner, other, id } = await missed();
      on("2026-12-06");
      await learner.recall(id, given("2026-12-03"));
      const ids = [learner.id, other.id] as const;
      const { learner: without } = await learners({ chapters: [], ids });
      on("2026-12-06");
      const late = { step: "recall-2", ...given("2026-12-05") };
      const next = { step: "check", dueOn: "2026-12-09" };
      expect((await without.recall(id, late)).json()).toEqual({ next });
      expect(await without.list()).toEqual([]);
      // Back with the lessons, and still to be checked
      expect(await learner.list()).toMatchObject([{ id, ...next }]);
    });

    it("answers 404 to anyone but the owner", async () => {
      const { other, id } = await missed();
      on("2026-12-06");
      const res = await other.recall(id, given("2026-12-03"));
      expect(res.statusCode).toBe(404);
    });
  });

  it("answers 404 to anyone but the owner", async () => {
    const { learner, other } = await learners();
    await miss(learner, TRIP);
    const id = (await learner.list())[0]?.id as string;
    on("2026-12-03");
    expect(await other.list()).toEqual([]);
    const theirs = await other.recall(id);
    const gone = await other.recall(randomUUID());
    expect(theirs.statusCode).toBe(404);
    // The answer doesn't tell them that it exists
    expect(theirs.json()).toEqual(gone.json());
    expect((await learner.list())[0]?.step).toBe("recall-1");
  });

  it("never checks with an exercise solved in between", async () => {
    const { learner } = await learners();
    await atCheck(learner);
    on("2026-12-07");
    // Solved with a look at the answer still counts
    await pass(learner, SERVER, { lookedUp: true });
    on("2026-12-09");
    const check = (await learner.list())[0]?.check;
    expect(["share-the-bill", "council-seats"]).toContain(check?.exerciseId);
    expect(await learner.checks()).toMatchObject([check]);
  });

  it("gives two mistakes two different checks", async () => {
    const { learner } = await learners();
    await miss(learner, TRIP);
    await miss(learner, SERVER);
    const ids = (await learner.list()).map(({ id }) => id);
    on("2026-12-03");
    for (const id of ids) await learner.recall(id);
    on("2026-12-05");
    for (const id of ids) await learner.recall(id, { step: "recall-2" });
    on("2026-12-09");
    const checks = (await learner.list()).map(({ check }) => check?.exerciseId);
    expect(checks).toEqual([SERVER.exerciseId, TRIP.exerciseId]);
    // Starting either one checks the other
    expect((await learner.start(TRIP)).checkFor).toEqual({
      ...SERVER,
      cardId: null,
    });
  });

  it("lists an exercise once when a Debrief and a mistake wait on it", async () => {
    // Without the coding pair, each design exercise only has the other
    const { learner } = await learners({ chapters: designOnly() });
    // Passed and then missed on the same day, so each one waits on the sibling
    await pass(learner, TRIP);
    await atCheck(learner);
    on("2026-12-09");
    expect(await learner.checks()).toMatchObject([
      { ...SERVER, forTitle: TRIP.title },
    ]);
    await pass(learner, SERVER);
    expect(await learner.checks()).toEqual([]);
    expect(await learner.list()).toEqual([]);
  });

  it("goes back to Recall 1 with the check's own line when it's missed", async () => {
    const { learner } = await learners();
    await atCheck(learner);
    on("2026-12-09");
    await miss(learner, SERVER, { lesson: "Count hours, not servers" });
    expect(await learner.list()).toMatchObject([
      {
        ...TRIP,
        step: "recall-1",
        missedOn: "2026-12-09",
        dueOn: "2026-12-10",
        line: "Count hours, not servers",
        lineFor: SERVER,
      },
    ]);
  });

  it("asks the check again 3 days later after freezing", async () => {
    const { learner } = await learners();
    await atCheck(learner);
    on("2026-12-09");
    const finished = await miss(learner, SERVER, { cause: "froze" });
    expect(finished.checkFor).toEqual({ ...TRIP, cardId: null });
    expect(await learner.checks()).toEqual([]);
    expect((await learner.list())[0]).toMatchObject({
      step: "check",
      dueOn: "2026-12-12",
      line: "Settle up at the end",
    });
    on("2026-12-12");
    expect(await learner.checks()).toMatchObject([SERVER]);
  });

  it("closes after Recall 2 when everything on the skill is solved", async () => {
    const { learner } = await learners({ chapters: designOnly() });
    await miss(learner, TRIP);
    const id = (await learner.list())[0]?.id as string;
    await pass(learner, SERVER);
    on("2026-12-03");
    await learner.recall(id);
    await pass(learner, TRIP);
    on("2026-12-05");
    const second = await learner.recall(id, { step: "recall-2" });
    expect(second.json()).toEqual({ next: null });
    expect(await learner.list()).toEqual([]);
  });

  it("closes one waiting on its check when the last exercise is solved", async () => {
    const { learner } = await learners({ chapters: designOnly() });
    await atCheck(learner);
    on("2026-12-06");
    await pass(learner, SERVER);
    // The missed one is still unsolved, so it can still be the check
    expect((await learner.list())[0]?.step).toBe("check");
    await pass(learner, TRIP);
    expect(await mistakes.open(learner.id)).toEqual([]);
  });

  it("leaves out a mistake while its exercise isn't in the content", async () => {
    const { learner } = await learners({ chapters: only(SERVER.exerciseId) });
    const session = {
      id: randomUUID(),
      userId: learner.id,
      ...CHAPTER,
      exerciseId: TRIP.exerciseId,
      exerciseVersion: 1,
      kind: "design" as const,
      rubricId: "design-review",
      rubricVersion: 1,
      mode: "practice" as const,
      startedAt: clock,
      endsAt: null,
    };
    await practice.start(session);
    await practice.finish(
      learner.id,
      session.id,
      { scores: {}, total: 0, max: 0, passed: false, cause: "code-bug" },
      clock,
      null,
      { today: "2026-12-02", uncheckable: [] },
    );
    expect(await learner.list()).toEqual([]);
    // It's kept, in case the exercise comes back
    await pass(learner, SERVER);
    expect(await mistakes.open(learner.id)).toHaveLength(1);
  });

  it("reads the list without changing anything", async () => {
    const { learner } = await learners();
    await atCheck(learner);
    on("2026-12-20");
    const before = await mistakes.open(learner.id);
    await learner.list();
    await learner.checks();
    expect(await mistakes.open(learner.id)).toEqual(before);
  });

  it("sends attack strings in a line back as JSON text", async () => {
    const { learner } = await learners();
    for (const attack of [...SQL_ATTACKS, ...HTML_ATTACKS]) {
      const lesson = attack.replace(/\s+/g, " ").trim().slice(0, 140).trim();
      await miss(learner, TRIP, { lesson });
      const res = await learner.send("GET", "/v1/mistakes");
      expect(res.headers["content-type"]).toContain("application/json");
      expect(res.json().mistakes).toMatchObject([{ line: lesson }]);
    }
  });

  it("limits how often recalls are saved, for each learner", async () => {
    const { learner, other } = await learners();
    const missing = randomUUID();
    const statuses = await Promise.all(
      Array.from(
        { length: MISTAKE_LIMITS.recalls + 1 },
        async () => (await learner.recall(missing)).statusCode,
      ),
    );
    expect(statuses.filter((status) => status === 429)).toHaveLength(1);
    expect((await other.recall(missing)).statusCode).toBe(404);
  });

  describe("a card missed on 3 days", () => {
    const card = (cardId: string) => ({ ...CHAPTER, cardId });
    const REMAINDERS = card("why-whole-remainders");
    const REMAINDERS_TITLE =
      "Why compare (total * weight) % sum instead of the decimal part of each share?";
    // No exercise practises this card's skill
    const DECIMALS = card("why-not-decimals");

    async function answer(
      learner: Learner,
      which: ReturnType<typeof card>,
      rating: "again" | "good",
    ): Promise<string> {
      const res = await learner.send("POST", "/v1/recall/reviews", {
        id: randomUUID(),
        ...which,
        cardVersion:
          content.chapters
            .flatMap(({ cards }) => cards)
            .find(({ id }) => id === which.cardId)?.version ?? 1,
        rating,
        answeredAt: clock.toISOString(),
        durationMs: 3000,
      });
      expect(res.statusCode, res.body).toBe(200);
      return res.json().id;
    }

    /** Starts the chapter in Recall and misses the card on December 2, 3, and 4 */
    async function missedThrice(
      learner: Learner,
      which: ReturnType<typeof card>,
    ) {
      const started = await learner.send(
        "POST",
        "/v1/recall/tracks/sample/chapters/splitting-amounts/start",
      );
      expect(started.statusCode, started.body).toBe(200);
      let last = "";
      for (const day of ["2026-12-02", "2026-12-03", "2026-12-04"]) {
        on(day);
        last = await answer(learner, which, "again");
      }
      return last;
    }

    /** Then gets it right on December 5 and 7, so its check is due on the 11th */
    async function recalled(learner: Learner, which: ReturnType<typeof card>) {
      await missedThrice(learner, which);
      on("2026-12-05");
      await answer(learner, which, "good");
      on("2026-12-07");
      await answer(learner, which, "good");
    }

    it("is listed under its question, and Recall brings it back", async () => {
      const { learner, other } = await learners();
      await missedThrice(learner, REMAINDERS);
      const [mistake] = await learner.list();
      expect(mistake).toMatchObject({
        ...CHAPTER,
        exerciseId: null,
        cardId: "why-whole-remainders",
        title: REMAINDERS_TITLE,
        missedOn: "2026-12-04",
        cause: null,
        line: null,
        lineFor: null,
        step: "recall-1",
        dueOn: "2026-12-05",
        due: false,
        check: null,
      });
      expect(await other.list()).toEqual([]);

      on("2026-12-05");
      expect((await learner.list())[0]?.due).toBe(true);
      // Recall asks it, so the Mistakes recall page doesn't
      const refused = await learner.recall(mistake?.id as string);
      expect(refused.statusCode).toBe(409);
      expect(refused.json().code).toBe("mistake_not_due");
    });

    it("is gone again when its third miss is undone", async () => {
      const { learner } = await learners();
      const third = await missedThrice(learner, REMAINDERS);
      expect(await learner.list()).toHaveLength(1);
      const undone = await learner.send(
        "POST",
        `/v1/recall/reviews/${third}/undo`,
      );
      expect(undone.statusCode, undone.body).toBe(200);
      expect(await learner.list()).toEqual([]);
    });

    it("closes after Recall 2 when no exercise is on its skill", async () => {
      // whole-cents is left with no exercise, which shipped content can't do
      const { learner } = await learners({ chapters: designOnly() });
      await missedThrice(learner, DECIMALS);
      on("2026-12-05");
      await answer(learner, DECIMALS, "good");
      expect(await learner.list()).toMatchObject([
        {
          title:
            "Why is it risky to keep a price like 0.10 as a floating-point number?",
          step: "recall-2",
          recall1On: "2026-12-05",
        },
      ]);
      on("2026-12-07");
      await answer(learner, DECIMALS, "good");
      expect(await learner.list()).toEqual([]);
    });

    it("is checked by an exercise on its skill, named by its question", async () => {
      const { learner } = await learners({ chapters: designOnly() });
      await recalled(learner, REMAINDERS);
      expect((await learner.list())[0]).toMatchObject({
        step: "check",
        recall1On: "2026-12-05",
        recall2On: "2026-12-07",
        dueOn: "2026-12-11",
        due: false,
      });

      on("2026-12-11");
      const [check] = await learner.checks();
      expect([TRIP.exerciseId, SERVER.exerciseId]).toContain(check.exerciseId);
      expect(check.forTitle).toBe(REMAINDERS_TITLE);
      expect((await learner.list())[0]?.check?.exerciseId).toBe(
        check.exerciseId,
      );
      const session = await learner.start(check);
      expect(session.checkFor).toEqual({
        ...CHAPTER,
        exerciseId: null,
        cardId: "why-whole-remainders",
        title: REMAINDERS_TITLE,
      });
      await learner.finish(session.id, 3);
      expect(await learner.list()).toEqual([]);
    });

    it("goes to the Mistakes recall page with a line after a missed check", async () => {
      const { learner } = await learners({ chapters: designOnly() });
      await recalled(learner, REMAINDERS);
      on("2026-12-11");
      const [check] = await learner.checks();
      await miss(learner, check, { lesson: "Compare whole remainders" });
      const [mistake] = await learner.list();
      expect(mistake).toMatchObject({
        cardId: "why-whole-remainders",
        title: REMAINDERS_TITLE,
        line: "Compare whole remainders",
        lineFor: { ...CHAPTER, exerciseId: check.exerciseId },
        step: "recall-1",
        dueOn: "2026-12-12",
      });
      on("2026-12-12");
      expect((await learner.recall(mistake?.id as string)).statusCode).toBe(
        200,
      );
    });
  });
});
