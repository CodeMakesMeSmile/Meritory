import { randomUUID } from "node:crypto";
import {
  DEADLINE_GRACE_MS,
  LISTED_SESSIONS,
  MAX_RUNS,
  type Mistake,
  type RecallDueResponse,
  TODAY_SHOWN,
  type TodayItem,
  type TransferChecksResponse,
} from "@meritory/contracts";
import {
  createDatabase,
  createMistakeStore,
  createPracticeStore,
  createRankStore,
  createRecallStore,
  createRecordStore,
  createStampStore,
} from "@meritory/server";
import { testUsers } from "@meritory/server/testing";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import { findExercise, type ServedContent } from "./content.ts";
import type { CurrentSession } from "./session.ts";
import { builtContent } from "./test-content.ts";
import { rankToday, TODAY_LIMITS } from "./today.ts";

const url = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://meritory.test";

const CHAPTERS = [
  { trackId: "dsa", chapterId: "arrays" },
  { trackId: "dsa", chapterId: "hashing" },
  { trackId: "dsa", chapterId: "graphs" },
];

const check = (
  id: string,
  dueOn: string,
): TransferChecksResponse["checks"][number] => ({
  id,
  trackId: "dsa",
  chapterId: "arrays",
  exerciseId: `exercise-${id}`,
  title: `Exercise ${id}`,
  kind: "coding",
  forTitle: "Same letters",
  dueOn,
});

const mistake = (over: Partial<Mistake> = {}): Mistake => ({
  id: randomUUID(),
  trackId: "dsa",
  chapterId: "arrays",
  exerciseId: "pairs",
  cardId: null,
  title: "Count the coins",
  missedOn: "2026-12-15",
  cause: null,
  line: "Count before you match",
  lineFor: {
    trackId: "dsa",
    chapterId: "arrays",
    exerciseId: "pairs",
    title: "Pairs",
  },
  recall1On: null,
  recall2On: null,
  step: "recall-1",
  dueOn: "2026-12-16",
  due: true,
  check: null,
  ...over,
});

const due = (
  chapters: { chapterId: string; due: number; offered: number }[],
): RecallDueResponse => ({
  newLeftToday: 10,
  newCardsPerDay: 10,
  waiting: 0,
  reviewsPerDay: null,
  reviewsLeftToday: null,
  dueTomorrow: 0,
  overdue: 0,
  dayEndsAt: "2026-12-18T09:00:00.000Z",
  chapters: chapters.map((counts) => ({
    trackId: "dsa",
    new: 0,
    learned: 0,
    total: 10,
    ...counts,
  })),
});

const kinds = (items: { kind: string }[]) => items.map(({ kind }) => kind);

describe("rankToday", () => {
  it("puts checks and mistakes first, then recall in content order", () => {
    const { items } = rankToday({
      checks: [check("a", "2026-12-17")],
      mistakes: [mistake({ dueOn: "2026-12-16" })],
      due: due([
        { chapterId: "arrays", due: 4, offered: 0 },
        { chapterId: "hashing", due: 3, offered: 7 },
      ]),
      chapters: CHAPTERS,
    });
    expect(kinds(items)).toEqual(["mistakes", "check", "recall", "recall"]);
    expect(items.slice(2)).toEqual([
      {
        kind: "recall",
        trackId: "dsa",
        chapterId: "arrays",
        due: 4,
        offered: 0,
      },
      {
        kind: "recall",
        trackId: "dsa",
        chapterId: "hashing",
        due: 3,
        offered: 7,
      },
    ]);
  });

  it("orders the oldest due first, and a check before mistakes due the same day", () => {
    const { items } = rankToday({
      checks: [
        check("b", "2026-12-16"),
        check("a", "2026-12-16"),
        check("c", "2026-12-14"),
      ],
      mistakes: [mistake({ dueOn: "2026-12-16" })],
      due: due([]),
      chapters: CHAPTERS,
    });
    expect(
      items.map((item) => (item.kind === "check" ? item.id : item.kind)),
    ).toEqual(["c", "a", "b", "mistakes"]);
  });

  it("groups the mistakes Recall asks about into one item", () => {
    const { items } = rankToday({
      checks: [],
      mistakes: [
        mistake({ title: "Round the change", dueOn: "2026-12-17" }),
        mistake({ title: "Count the coins", missedOn: "2026-12-14" }),
        // Not due, waiting on its check, or asked in Recall itself
        mistake({ title: "Later", due: false }),
        mistake({ title: "Checked", step: "check" }),
        mistake({ title: "A card", lineFor: null, cardId: "c1" }),
      ],
      due: due([]),
      chapters: CHAPTERS,
    });
    expect(items).toEqual([
      {
        kind: "mistakes",
        titles: ["Round the change", "Count the coins"],
        missedOn: "2026-12-14",
        severalDays: true,
        dueOn: "2026-12-16",
      },
    ]);
  });

  it("puts mixed practice after recall, and leaves it out at 0", () => {
    const ranked = (mixed: number) =>
      rankToday({
        checks: [],
        mistakes: [],
        due: due([{ chapterId: "arrays", due: 2, offered: 0 }]),
        chapters: CHAPTERS,
        mixed,
      }).items;
    expect(ranked(3)).toEqual([
      {
        kind: "recall",
        trackId: "dsa",
        chapterId: "arrays",
        due: 2,
        offered: 0,
      },
      { kind: "mixed", patterns: 3 },
    ]);
    expect(kinds(ranked(0))).toEqual(["recall"]);
  });

  it("puts priority work last", () => {
    const priority = {
      trackId: "dsa",
      chapterId: "arrays",
      skillId: "counting",
      exerciseId: "pairs",
      exerciseKind: "coding" as const,
    };
    const { items } = rankToday({
      checks: [],
      mistakes: [],
      due: due([{ chapterId: "arrays", due: 2, offered: 0 }]),
      chapters: CHAPTERS,
      mixed: 2,
      priority,
    });
    expect(kinds(items)).toEqual(["recall", "mixed", "priority"]);
    expect(items.at(-1)).toEqual({ kind: "priority", ...priority });
  });

  describe("the week's rehearsal", () => {
    const rehearsal = {
      trackId: "dsa",
      chapterId: "arrays",
      exerciseId: "seat-map",
      minutes: 45,
      daysLeft: 12,
    };
    const priority = {
      trackId: "dsa",
      chapterId: "arrays",
      skillId: "counting",
      exerciseId: "pairs",
      exerciseKind: "coding" as const,
    };

    it("comes after everything owed, and before mixed practice and priority work", () => {
      const { items } = rankToday({
        checks: [check("a", "2026-12-17")],
        mistakes: [mistake()],
        due: due([{ chapterId: "arrays", due: 0, offered: 5 }]),
        chapters: CHAPTERS,
        rehearsal,
        mixed: 2,
        priority,
      });
      expect(kinds(items)).toEqual([
        "mistakes",
        "check",
        "recall",
        "rehearsal",
        "mixed",
        "priority",
      ]);
      expect(items[3]).toEqual({ kind: "rehearsal", ...rehearsal });
    });

    it("takes a free place in the top three ahead of the daily extras", () => {
      const { items } = rankToday({
        checks: [],
        mistakes: [],
        due: due([{ chapterId: "arrays", due: 2, offered: 0 }]),
        chapters: CHAPTERS,
        rehearsal,
        mixed: 2,
        priority,
      });
      expect(kinds(items.slice(0, TODAY_SHOWN))).toEqual([
        "recall",
        "rehearsal",
        "mixed",
      ]);
      expect(kinds(items.slice(TODAY_SHOWN))).toEqual(["priority"]);
    });

    it("never takes a top place from a check, mistakes, or recall", () => {
      const owed = {
        checks: [check("a", "2026-12-17")],
        mistakes: [mistake()],
        due: due([
          { chapterId: "arrays", due: 4, offered: 0 },
          { chapterId: "hashing", due: 1, offered: 0 },
        ]),
        chapters: CHAPTERS,
      };
      const without = rankToday(owed).items;
      const { items } = rankToday({ ...owed, rehearsal, mixed: 2 });
      expect(kinds(without)).toEqual(["mistakes", "check", "recall", "recall"]);
      // The owed work keeps its places, so the top three are the same
      expect(items.slice(0, without.length)).toEqual(without);
      expect(kinds(items.slice(without.length))).toEqual([
        "rehearsal",
        "mixed",
      ]);
    });

    it("is the only item when nothing else is left", () => {
      const { items } = rankToday({
        checks: [],
        mistakes: [],
        due: due([]),
        chapters: CHAPTERS,
        rehearsal,
      });
      expect(items).toEqual([{ kind: "rehearsal", ...rehearsal }]);
    });

    it("is left out when there's none", () => {
      const { items } = rankToday({
        checks: [],
        mistakes: [],
        due: due([{ chapterId: "arrays", due: 2, offered: 0 }]),
        chapters: CHAPTERS,
        rehearsal: null,
      });
      expect(kinds(items)).toEqual(["recall"]);
    });
  });

  it("leaves out chapters with nothing to do today", () => {
    const { items } = rankToday({
      checks: [],
      mistakes: [],
      due: due([{ chapterId: "arrays", due: 0, offered: 0 }]),
      chapters: CHAPTERS,
    });
    expect(items).toEqual([]);
  });

  it("names the first chapter not started as next, kept off the list", () => {
    const started = rankToday({
      checks: [],
      mistakes: [],
      due: due([
        { chapterId: "arrays", due: 0, offered: 0 },
        { chapterId: "graphs", due: 2, offered: 0 },
      ]),
      chapters: CHAPTERS,
    });
    expect(started.next).toEqual({ trackId: "dsa", chapterId: "hashing" });
    expect(kinds(started.items)).toEqual(["recall"]);

    const none = rankToday({
      checks: [],
      mistakes: [],
      due: due([]),
      chapters: CHAPTERS,
    });
    expect(none).toEqual({
      items: [],
      next: { trackId: "dsa", chapterId: "arrays" },
    });

    const all = rankToday({
      checks: [],
      mistakes: [],
      due: due(
        CHAPTERS.map(({ chapterId }) => ({ chapterId, due: 0, offered: 0 })),
      ),
      chapters: CHAPTERS,
    });
    expect(all.next).toBeNull();
  });
});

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
const UNREACHABLE = new Proxy(
  {},
  {
    get: () => () => {
      throw new Error("A refused request reached the store");
    },
  },
);

const signedIn = (id: string): CurrentSession => ({
  user: { id, name: "Test learner", email: "learner@example.com" },
  sessionId: randomUUID(),
  fresh: true,
});

async function start(
  stores: {
    recall: unknown;
    practice: unknown;
    mistakes: unknown;
    ranks?: unknown;
    record?: unknown;
    stamps?: unknown;
  },
  sessions: Record<string, CurrentSession>,
  now: () => Date,
) {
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
    content,
    recall: stores.recall as never,
    practice: stores.practice as never,
    mistakes: stores.mistakes as never,
    marks: UNREACHABLE as never,
    record: (stores.record ?? UNREACHABLE) as never,
    ranks: (stores.ranks ?? UNREACHABLE) as never,
    stamps: (stores.stamps ?? UNREACHABLE) as never,
    now,
  });
  return app;
}

describe("the Today route refuses bad requests before the database", () => {
  const stores = {
    recall: UNREACHABLE,
    practice: UNREACHABLE,
    mistakes: UNREACHABLE,
  };

  it("answers 401 without a session", async () => {
    const api = await start(stores, {}, () => new Date());
    const res = await api.inject({ method: "GET", url: "/v1/today" });
    expect(res.statusCode).toBe(401);
  });
});

/** The store methods a read may call, so a GET that writes fails the test */
const READS = new Set([
  "settings",
  "cards",
  "newSeenSince",
  "reviewsSince",
  "dueChecks",
  "finished",
  "finishedIn",
  "finishedStamp",
  "answers",
  "answersStamp",
  "open",
  "solved",
]);

function readOnly<T extends object>(store: T, called: Set<string>): T {
  return new Proxy(store, {
    get(target, name, receiver) {
      const value = Reflect.get(target, name, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        called.add(String(name));
        return value.apply(target, args);
      };
    },
  });
}

const CHAPTER = { trackId: "sample", chapterId: "splitting-amounts" };
const TRIP = { ...CHAPTER, exerciseId: "group-trip-costs" };

describe.skipIf(!url)("the Today route against Postgres", () => {
  const database = createDatabase(url ?? "");
  const practice = createPracticeStore(database.db, {
    maxRuns: MAX_RUNS,
    deadlineGraceMs: DEADLINE_GRACE_MS,
    listed: LISTED_SESSIONS,
  });
  const recall = createRecallStore(database.db);
  const mistakes = createMistakeStore(database.db);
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

  async function learners(called = new Set<string>()) {
    const ids = [await users.create(), await users.create()] as const;
    on("2026-12-02");
    for (const id of ids) {
      await recall.saveSettings(id, { timeZone: "America/Toronto" });
    }
    const api = await start(
      {
        recall,
        practice,
        mistakes,
        ranks: createRankStore(database.db),
        record: createRecordStore(database.db),
        stamps: createStampStore(database.db),
      },
      { "session=0": signedIn(ids[0]), "session=1": signedIn(ids[1]) },
      () => clock,
    );
    const send = (
      learner: 0 | 1,
      method: "GET" | "POST",
      path: string,
      payload?: object,
    ) =>
      api.inject({
        method,
        url: path,
        headers: { cookie: `session=${learner}`, origin: ORIGIN },
        payload,
      });
    return { api, send, called, ids };
  }

  const debrief = (level: number) => ({
    scores: Object.fromEntries(
      (findExercise(content.chapters, TRIP)?.rubric.criteria ?? [])
        .filter((c) => c.scoredBy === "self")
        .map((c) => [c.id, level]),
    ),
    lookedUp: false,
    explained: true,
    cause: "unknown-approach",
    lesson: "Add up the shares first",
  });

  it("ranks what the recall, mistakes, and checks routes say is due", async () => {
    const { send } = await learners();
    expect(
      (
        await send(
          0,
          "POST",
          `/v1/recall/tracks/${CHAPTER.trackId}/chapters/${CHAPTER.chapterId}/start`,
        )
      ).statusCode,
    ).toBe(200);
    const session = (
      await send(0, "POST", "/v1/practice/sessions", {
        id: randomUUID(),
        ...TRIP,
        mode: "practice",
      })
    ).json();
    const finished = await send(
      0,
      "POST",
      `/v1/practice/sessions/${session.id}/finish`,
      debrief(1),
    );
    expect(finished.statusCode, finished.body).toBe(200);

    on("2026-12-03");
    const res = await send(0, "GET", "/v1/today");
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const today = res.json();
    expect(today.today).toBe("2026-12-03");

    const recallDue: RecallDueResponse = (
      await send(0, "GET", "/v1/recall/due")
    ).json();
    const open: Mistake[] = (await send(0, "GET", "/v1/mistakes")).json()
      .mistakes;
    const { checks } = (
      await send(0, "GET", "/v1/practice/transfer-checks")
    ).json();
    const { items, next } = rankToday({
      checks,
      mistakes: open,
      due: recallDue,
      chapters: content.chapters,
    });
    const ranked = [...today.top, ...today.more];
    expect(ranked.slice(0, -1)).toEqual(items);
    expect(today.top.length).toBeLessThanOrEqual(3);
    expect(today.next).toEqual(next);
    // The missed exercise's recall comes before the chapter's cards
    expect(kinds(ranked)).toEqual(["mistakes", "recall", "priority"]);

    // Priority work is a skill the skill map shows as studied and not shown
    const priority = ranked.at(-1);
    const { skills } = (
      await send(0, "GET", `/v1/tracks/${CHAPTER.trackId}/skills`)
    ).json();
    const level = skills.find(
      (skill: { chapterId: string; skillId: string }) =>
        skill.chapterId === priority.chapterId &&
        skill.skillId === priority.skillId,
    );
    expect(level.level).toBe("learning");
    expect(level.passes).toEqual([]);
    expect(today.next).not.toEqual(CHAPTER);
  });

  it("suggests one timed rehearsal a week inside the interview weeks", async () => {
    const { send, ids } = await learners();
    const [first, second] = (
      content.chapters.find(
        ({ trackId, chapterId }) =>
          trackId === CHAPTER.trackId && chapterId === CHAPTER.chapterId,
      )?.exercises ?? []
    ).filter(({ kind }) => kind === "design");
    if (!first || !second)
      throw new Error("The sample needs 2 design exercises");
    const listed = async (learner: 0 | 1) => {
      const res = await send(learner, "GET", "/v1/today");
      expect(res.statusCode, res.body).toBe(200);
      const items: TodayItem[] = [...res.json().top, ...res.json().more];
      return {
        items,
        rehearsal: items.find(({ kind }) => kind === "rehearsal") ?? null,
      };
    };
    const levels = async () =>
      (await send(0, "GET", `/v1/tracks/${CHAPTER.trackId}/skills`))
        .json()
        .skills.map(
          ({ skillId, level }: { skillId: string; level: string }) =>
            `${skillId}: ${level}`,
        );
    /** Starts and finishes a session on the first design exercise */
    const finish = async (
      learner: 0 | 1,
      mode: "practice" | "rehearsal",
      pass: boolean,
    ) => {
      const timed = mode === "rehearsal";
      const started = await send(learner, "POST", "/v1/practice/sessions", {
        id: randomUUID(),
        ...CHAPTER,
        exerciseId: first.id,
        mode,
        ...(timed && { minutes: 45 }),
      });
      expect(started.statusCode, started.body).toBe(201);
      const base = `/v1/practice/sessions/${started.json().id}`;
      if (timed) {
        const locked = await send(learner, "POST", `${base}/lock`, {
          answer: "Split by nights stayed",
        });
        expect(locked.statusCode, locked.body).toBe(200);
      }
      const finished = await send(learner, "POST", `${base}/finish`, {
        scores: debrief(pass ? 3 : 1).scores,
        lookedUp: false,
        explained: true,
        // Not a gap in what they know, so it sets no mistake
        ...(!pass && { cause: "froze" }),
      });
      expect(finished.statusCode, finished.body).toBe(200);
      expect(finished.json().passed).toBe(pass);
    };

    // 12 days before the interview, and inside its 4 weeks
    await recall.saveSettings(ids[0], { interviewDate: "2026-12-14" });
    expect((await listed(0)).rehearsal).toBeNull();

    await finish(0, "practice", false);
    await finish(1, "practice", false);
    const { items, rehearsal } = await listed(0);
    expect(rehearsal).toEqual({
      kind: "rehearsal",
      ...CHAPTER,
      exerciseId: first.id,
      minutes: 45,
      daysLeft: 12,
    });
    const at = items.findIndex(({ kind }) => kind === "rehearsal");
    expect(
      kinds(items.slice(0, at)).filter(
        (kind) => !["check", "mistakes", "recall"].includes(kind),
      ),
    ).toEqual([]);
    expect(
      kinds(items.slice(at + 1)).filter(
        (kind) => !["mixed", "priority"].includes(kind),
      ),
    ).toEqual([]);
    // The same work with no interview date
    expect((await listed(1)).rehearsal).toBeNull();

    // The day before the interview weeks start
    await recall.saveSettings(ids[0], { interviewDate: "2026-12-31" });
    expect((await listed(0)).rehearsal).toBeNull();
    await recall.saveSettings(ids[0], { interviewDate: "2026-12-14" });

    await finish(0, "rehearsal", false);
    expect((await listed(0)).rehearsal).toBeNull();

    // Sunday is still the same week, and Monday starts the next one
    on("2026-12-06");
    expect((await listed(0)).rehearsal).toBeNull();
    on("2026-12-07");
    const monday = await listed(0);
    // The other exercise is owed as a check by now, so a rehearsal mustn't spoil it
    expect(monday.items).toContainEqual(
      expect.objectContaining({ kind: "check", exerciseId: second.id }),
    );
    expect(monday.rehearsal).toMatchObject({
      exerciseId: first.id,
      daysLeft: 7,
    });

    // Its first pass is under the clock, which raises no skill level
    const before = await levels();
    await finish(0, "rehearsal", true);
    expect(await levels()).toEqual(before);

    // A new week, but one exercise is passed and the other is held for its check
    on("2026-12-14");
    expect((await listed(0)).rehearsal).toBeNull();
  });

  it("shows nothing of another learner's work", async () => {
    const { send } = await learners();
    await send(
      0,
      "POST",
      `/v1/recall/tracks/${CHAPTER.trackId}/chapters/${CHAPTER.chapterId}/start`,
    );
    const res = await send(1, "GET", "/v1/today");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      today: "2026-12-02",
      top: [],
      more: [],
      next: {
        trackId: content.chapters[0]?.trackId,
        chapterId: content.chapters[0]?.chapterId,
      },
    });
  });

  it("never writes", async () => {
    const called = new Set<string>();
    const ids = [await users.create()] as const;
    on("2026-12-02");
    await recall.saveSettings(ids[0], { timeZone: "America/Toronto" });
    await recall.start(
      ids[0],
      content.chapters.find(
        ({ trackId, chapterId }) =>
          trackId === CHAPTER.trackId && chapterId === CHAPTER.chapterId,
      ) as never,
      clock,
    );
    const api = await start(
      {
        recall: readOnly(recall, called),
        practice: readOnly(practice, called),
        mistakes: readOnly(mistakes, called),
      },
      { "session=0": signedIn(ids[0]) },
      () => clock,
    );
    const res = await api.inject({
      method: "GET",
      url: "/v1/today",
      headers: { cookie: "session=0" },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect([...called].filter((name) => !READS.has(name))).toEqual([]);
  });

  it("limits each learner to its reads a minute", async () => {
    const { send } = await learners();
    for (let i = 0; i < TODAY_LIMITS.reads; i += 1) {
      expect((await send(0, "GET", "/v1/today")).statusCode).toBe(200);
    }
    expect((await send(0, "GET", "/v1/today")).statusCode).toBe(429);
    expect((await send(1, "GET", "/v1/today")).statusCode).toBe(200);
  });
});
