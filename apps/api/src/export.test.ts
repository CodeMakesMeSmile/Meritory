import { randomUUID } from "node:crypto";
import { SUGGESTED_SETTINGS } from "@meritory/learning";
import {
  createDatabase,
  createDataExport,
  createPracticeStore,
  createRecallStore,
  type DataExport,
  type LearnerExport,
} from "@meritory/server";
import { testUsers } from "@meritory/server/testing";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import type { ServedContent } from "./content.ts";
import { EXPORTS_PER_MINUTE, exportFileName } from "./export.ts";
import type { CurrentSession } from "./session.ts";

const url = process.env.TEST_DATABASE_URL;

const ORIGIN = "https://meritory.test";
// 9 p.m. on December 22 in Toronto, already the 23rd in UTC
const NOW = new Date("2026-12-23T02:00:00Z");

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

const signedIn = (id: string): CurrentSession => ({
  user: { id, name: "Anna", email: "anna@example.com" },
  sessionId: randomUUID(),
  fresh: true,
});

const ANNA = signedIn(randomUUID());
const BRYN = signedIn(randomUUID());
const SESSIONS = { anna: ANNA, bryn: BRYN };

function exportOf(userId: string): LearnerExport {
  return {
    exportedAt: NOW.toISOString(),
    format: 1,
    account: { name: `name-${userId}`, email: `${userId}@meritory.test` },
    settings: {
      ...SUGGESTED_SETTINGS,
      timeZone: "America/Toronto",
      interviewDate: null,
    },
    practiceSessions: [],
    mistakes: [],
    recallReviews: [
      {
        trackId: "dsa",
        chapterId: "arrays",
        cardId: `card-${userId}`,
        cardVersion: 1,
        rating: 3,
        answeredAt: NOW.toISOString(),
        durationMs: 1000,
        undone: false,
      },
    ],
  };
}

// Answers with each user's own copy, and records who asked
function fakeExport() {
  const asked: string[] = [];
  const store: DataExport = {
    async export(userId) {
      asked.push(userId);
      return exportOf(userId);
    },
  };
  return { store, asked };
}

async function start(
  dataExport: DataExport,
  sessions: Record<string, CurrentSession> = SESSIONS,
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
    dataExport,
    content: { chapters: [] } as unknown as ServedContent,
    recall: UNREACHABLE as never,
    practice: UNREACHABLE as never,
    mistakes: UNREACHABLE as never,
    marks: UNREACHABLE as never,
    record: UNREACHABLE as never,
    ranks: UNREACHABLE as never,
    stamps: UNREACHABLE as never,
    now: () => NOW,
  });
  return app;
}

const download = (cookie?: string) =>
  app?.inject({
    method: "GET",
    url: "/v1/me/export",
    headers: cookie ? { cookie } : {},
  });

describe("data export", () => {
  it("answers 401 without a session, before reading anything", async () => {
    await start(UNREACHABLE as DataExport);
    const res = await download();
    expect(res?.statusCode).toBe(401);
    expect(res?.headers["content-disposition"]).toBeUndefined();
    expect(res?.headers["cache-control"]).toBe("no-store");
  });

  it("downloads as a dated JSON file no cache keeps", async () => {
    await start(fakeExport().store);
    const res = await download("anna");
    expect(res?.statusCode).toBe(200);
    expect(res?.headers["content-type"]).toBe(
      "application/json; charset=utf-8",
    );
    expect(res?.headers["content-disposition"]).toBe(
      'attachment; filename="meritory-export-2026-12-22.json"',
    );
    expect(res?.headers["cache-control"]).toBe("no-store");
    expect(res?.headers["x-content-type-options"]).toBe("nosniff");
    expect(res?.json()).toEqual(exportOf(ANNA.user.id));
  });

  it("names the file for the learner's own day", () => {
    expect(exportFileName(NOW, "UTC")).toBe("meritory-export-2026-12-23.json");
    expect(exportFileName(NOW, "America/Toronto")).toBe(
      "meritory-export-2026-12-22.json",
    );
  });

  it("reads only the signed-in learner's data", async () => {
    const { store, asked } = fakeExport();
    await start(store);
    const anna = await download("anna");
    const bryn = await download("bryn");
    expect(asked).toEqual([ANNA.user.id, BRYN.user.id]);
    expect(anna?.body).not.toContain(BRYN.user.id);
    expect(bryn?.body).not.toContain(ANNA.user.id);
  });

  it("sends only the fields the export names", async () => {
    await start({
      async export(userId) {
        const data = exportOf(userId);
        return {
          ...data,
          userId,
          account: { ...data.account, password: "scrypt-hash" },
          recallReviews: data.recallReviews.map((review) => ({
            ...review,
            id: "review-id",
            revlog: { s: 1 },
          })),
        } as LearnerExport;
      },
    });
    const res = await download("anna");
    expect(res?.statusCode).toBe(200);
    expect(res?.body).not.toContain("scrypt-hash");
    expect(res?.body).not.toContain("review-id");
    expect(res?.body).not.toContain("revlog");
    expect(res?.body).not.toContain('"userId"');
  });

  it("answers 404 when the account is gone", async () => {
    await start({ export: async () => null });
    const res = await download("anna");
    expect(res?.statusCode).toBe(404);
    expect(res?.headers["content-disposition"]).toBeUndefined();
  });

  it("has no route that changes anything", async () => {
    await start(UNREACHABLE as DataExport);
    for (const method of ["POST", "PUT", "DELETE"] as const) {
      const res = await app?.inject({
        method,
        url: "/v1/me/export",
        headers: { cookie: "anna", origin: ORIGIN },
      });
      expect(res?.statusCode).toBe(404);
    }
  });

  it(`allows ${EXPORTS_PER_MINUTE} downloads a minute for each learner`, async () => {
    await start(fakeExport().store);
    for (let i = 0; i < EXPORTS_PER_MINUTE; i += 1) {
      expect((await download("anna"))?.statusCode).toBe(200);
    }
    const limited = await download("anna");
    expect(limited?.statusCode).toBe(429);
    expect(limited?.json()).toMatchObject({ code: "rate_limited" });
    expect(limited?.headers["content-disposition"]).toBeUndefined();
    // Someone else's count is their own
    expect((await download("bryn"))?.statusCode).toBe(200);
  });
});

describe.skipIf(!url)("data export against Postgres", () => {
  const database = createDatabase(url ?? "");
  const practice = createPracticeStore(database.db, {
    maxRuns: 100,
    deadlineGraceMs: 30_000,
    listed: 20,
  });
  const recall = createRecallStore(database.db);
  const people = testUsers(database.db);

  afterAll(async () => {
    await people.removeAll();
    await database.close();
  });

  async function practised(userId: string, exerciseId: string) {
    const id = randomUUID();
    await practice.start({
      id,
      userId,
      trackId: "dsa",
      chapterId: "arrays",
      exerciseId,
      exerciseVersion: 1,
      kind: "design",
      rubricId: "design-review",
      rubricVersion: 1,
      mode: "practice",
      startedAt: new Date("2026-12-20T14:00:00Z"),
      endsAt: null,
    });
    return id;
  }

  it("never puts another learner's sessions or settings in the file", async () => {
    const anna = await people.create();
    const bryn = await people.create();
    await practised(anna, "anna-exercise");
    const brynSession = await practised(bryn, "bryn-exercise");
    await recall.saveSettings(bryn, { timeZone: "Asia/Tokyo" });
    await start(createDataExport(database.db), {
      anna: signedIn(anna),
      bryn: signedIn(bryn),
    });

    const res = await download("anna");

    expect(res?.statusCode).toBe(200);
    const data = res?.json() as LearnerExport;
    expect(data.account.email).toBe(`test-${anna}@meritory.test`);
    expect(data.practiceSessions.map(({ exerciseId }) => exerciseId)).toEqual([
      "anna-exercise",
    ]);
    expect(data.settings.timeZone).toBe("UTC");
    expect(res?.body).not.toContain(bryn);
    expect(res?.body).not.toContain(brynSession);
    expect(res?.body).not.toContain("bryn-exercise");
    expect(res?.body).not.toContain("Asia/Tokyo");
  });
});
