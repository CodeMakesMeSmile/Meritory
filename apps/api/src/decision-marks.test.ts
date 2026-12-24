import { randomUUID } from "node:crypto";
import {
  DEADLINE_GRACE_MS,
  LISTED_SESSIONS,
  MAX_RUNS,
} from "@meritory/contracts";
import {
  createDatabase,
  createMarkStore,
  createMistakeStore,
  createPracticeStore,
  createRankStore,
  createRecallStore,
  createRecordStore,
  createStampStore,
} from "@meritory/server";
import { testUsers } from "@meritory/server/testing";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import type { ServedChapter, ServedContent } from "./content.ts";
import type { CurrentSession } from "./session.ts";

const url = process.env.TEST_DATABASE_URL;

const ORIGIN = "https://meritory.test";
const MINUTE = 60 * 1000;
// Wednesday at noon in Toronto
const NOW = new Date("2026-12-23T17:00:00Z");

const UNREACHABLE = new Proxy(
  {},
  {
    get: () => () => {
      throw new Error("A refused request reached the store");
    },
  },
);

const rubric = {
  id: "decision-record",
  version: 1,
  criteria: ["limits", "pick-fits"].map((id) => ({
    id,
    name: id,
    scoredBy: "self",
  })),
  pass: { total: 6, lowest: 2 },
};

const scenario = (id: string, sibling: string) => ({
  id,
  title: id,
  kind: "design" as const,
  difficulty: "medium" as const,
  sibling,
  version: 1,
  requires: ["pick-fits"],
  rubric,
  brief: {
    patterns: [{ id: "lend-a-tool" }, { id: "overdue-list" }],
    facts: ["page-limit"],
    known: [{ id: "page-limit", checkedOn: "2026-12-01" }],
  },
});

/** One skill, practised by a pair of scenarios with briefs */
const STACK_DECISIONS: ServedChapter = {
  trackId: "stack-decisions",
  chapterId: "weighing-options",
  cards: [],
  exercises: [
    scenario("tool-library", "seed-swap"),
    scenario("seed-swap", "tool-library"),
  ],
  skills: [
    {
      id: "weighing-options",
      cards: [],
      exercises: ["tool-library", "seed-swap"],
    },
  ],
};

/** A second track with nothing done in it */
const OTHER_TRACK: ServedChapter = {
  trackId: "dsa",
  chapterId: "arrays",
  cards: [{ id: "card-a", version: 1, title: "card-a" }],
  exercises: [],
  skills: [{ id: "indexing", cards: ["card-a"], exercises: [] }],
};

const ROWS = [
  "lend-a-tool",
  "overdue-list",
  "who-knows-it",
  "monthly-cost",
  "new-things",
];

const option = (name: string) => ({
  name,
  cells: Object.fromEntries(ROWS.map((row) => [row, `${name}: ${row}`])),
});

const record = JSON.stringify({
  options: [
    option("A spreadsheet"),
    option("A small database"),
    { name: "", cells: {} },
  ],
  pick: 0,
  decision: "We will keep the spreadsheet.",
  consequences: "Nothing new to run, and no history of changes.",
  revisit: "A second branch opens.",
});

let app: Awaited<ReturnType<typeof buildApp>> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe.skipIf(!url)(
  "a decision record counts like other checked work",
  () => {
    const database = createDatabase(url ?? "");
    const recall = createRecallStore(database.db);
    const ranks = createRankStore(database.db);
    const users = testUsers(database.db);

    afterAll(async () => {
      await users.removeAll();
      await database.close();
    });

    let clock = NOW;

    async function learner() {
      const id = await users.create();
      await recall.saveSettings(
        id,
        { timeZone: "America/Toronto" },
        new Date("2026-09-01T00:00:00Z"),
      );
      const session: CurrentSession = {
        user: { id, name: "Anna", email: "anna@example.com" },
        sessionId: randomUUID(),
        fresh: true,
      };
      app = await buildApp({
        pingDatabase: async () => true,
        handleAuth: async () => new Response(null),
        publicApiUrl: `${ORIGIN}/api`,
        webOrigin: ORIGIN,
        accountSessions: UNREACHABLE as never,
        signInMethods: UNREACHABLE as never,
        accountDeletion: UNREACHABLE as never,
        dataExport: UNREACHABLE as never,
        currentSession: async (headers) =>
          headers.get("cookie") === "s=me" ? session : null,
        content: { chapters: [STACK_DECISIONS, OTHER_TRACK] } as ServedContent,
        recall,
        practice: createPracticeStore(database.db, {
          maxRuns: MAX_RUNS,
          deadlineGraceMs: DEADLINE_GRACE_MS,
          listed: LISTED_SESSIONS,
        }),
        mistakes: createMistakeStore(database.db),
        marks: createMarkStore(database.db),
        record: createRecordStore(database.db),
        ranks,
        stamps: createStampStore(database.db),
        now: () => clock,
      });
      const api = app;
      const headers = { cookie: "s=me", origin: ORIGIN };
      const read = async (path: string) => {
        const res = await api.inject({ url: path, headers });
        expect(res.statusCode, res.body).toBe(200);
        return res.json();
      };
      return {
        id,
        /** Finishes one record with these two scores, a minute after the last */
        async finish(
          limits: number,
          pickFits: number,
          exerciseId = "tool-library",
        ) {
          clock = new Date(clock.getTime() + MINUTE);
          const started = await api.inject({
            method: "POST",
            url: "/v1/practice/sessions",
            headers,
            payload: {
              id: randomUUID(),
              trackId: "stack-decisions",
              chapterId: "weighing-options",
              exerciseId,
              mode: "practice",
            },
          });
          expect(started.statusCode, started.body).toBe(201);
          const res = await api.inject({
            method: "POST",
            url: `/v1/practice/sessions/${started.json().id}/finish`,
            headers,
            payload: {
              scores: { limits, "pick-fits": pickFits },
              answer: record,
              lookedUp: false,
              explained: true,
            },
          });
          expect(res.statusCode, res.body).toBe(200);
          return res.json() as { passed: boolean };
        },
        marks: async () => (await read("/v1/me/marks")).thisWeek as number,
        ranks: async () => (await read("/v1/progress")).ranks,
        stamps: async () =>
          (await read("/v1/me/stamps")).stamps as Record<string, unknown>[],
      };
    }

    it("earns 5 marks for the first record, and 3 for each of two revisions that score higher", async () => {
      clock = NOW;
      const me = await learner();
      expect((await me.finish(3, 3)).passed).toBe(true);
      expect(await me.marks()).toBe(5);
      // The same score again earns nothing
      await me.finish(3, 3);
      expect(await me.marks()).toBe(5);
      await me.finish(4, 3);
      expect(await me.marks()).toBe(8);
      await me.finish(4, 4);
      expect(await me.marks()).toBe(11);
      // The scale tops out at 8, and two revisions are the limit anyway
      await me.finish(4, 4);
      expect(await me.marks()).toBe(11);
    });

    it("gives the sibling scenario its own first marks and its own revisions", async () => {
      clock = NOW;
      const me = await learner();
      await me.finish(4, 4);
      await me.finish(3, 3, "seed-swap");
      expect(await me.marks()).toBe(10);
      await me.finish(4, 4, "seed-swap");
      expect(await me.marks()).toBe(13);
    });

    it("raises the track's own rank and leaves the other track at Draft", async () => {
      clock = NOW;
      const me = await learner();
      expect(await ranks.highest(me.id)).toEqual(new Map());
      await me.finish(3, 3);
      expect(await ranks.highest(me.id)).toEqual(
        new Map([["stack-decisions", "checked"]]),
      );
      expect(await me.ranks()).toEqual([
        { trackId: "stack-decisions", rank: "checked", recheckDue: false },
        { trackId: "dsa", rank: "draft", recheckDue: false },
      ]);
    });

    it("stamps First entry and the track's rank once each, with their date", async () => {
      clock = NOW;
      const me = await learner();
      await me.finish(3, 3);
      const first = clock.toISOString();
      await me.finish(4, 4);
      const stamps = await me.stamps();
      expect(stamps.filter((stamp) => stamp.kind === "first-entry")).toEqual([
        expect.objectContaining({ kind: "first-entry", earnedAt: first }),
      ]);
      expect(stamps.filter((stamp) => stamp.kind === "rank")).toEqual([
        {
          kind: "rank",
          trackId: "stack-decisions",
          rank: "checked",
          earnedAt: first,
        },
      ]);
    });

    it("isn't a pass when the pick misses an access pattern, and still earns its first marks", async () => {
      clock = NOW;
      const me = await learner();
      const api = app;
      if (!api) throw new Error("no app");
      const headers = { cookie: "s=me", origin: ORIGIN };
      const started = await api.inject({
        method: "POST",
        url: "/v1/practice/sessions",
        headers,
        payload: {
          id: randomUUID(),
          trackId: "stack-decisions",
          chapterId: "weighing-options",
          exerciseId: "tool-library",
          mode: "practice",
        },
      });
      const res = await api.inject({
        method: "POST",
        url: `/v1/practice/sessions/${started.json().id}/finish`,
        headers,
        payload: {
          scores: { limits: 4, "pick-fits": 2 },
          answer: record,
          cause: "out-of-time",
          lookedUp: false,
          explained: true,
        },
      });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().passed).toBe(false);
      expect(await me.marks()).toBe(5);
    });
  },
);
