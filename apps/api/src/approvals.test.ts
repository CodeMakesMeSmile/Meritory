import { randomUUID } from "node:crypto";
import {
  APPROVAL_ERRORS,
  type ApprovalsResponse,
  type ContentResponse,
  type MeResponse,
  type RecallDueResponse,
  type RecallSessionResponse,
} from "@meritory/contracts";
import { HTML_ATTACKS } from "@meritory/security-testing";
import {
  createApprovalStore,
  createDatabase,
  createJobStore,
  createMarkStore,
  createMistakeStore,
  createPracticeStore,
  createRankStore,
  createRecallStore,
  createRecordStore,
  createSkillRequestStore,
  createStampStore,
} from "@meritory/server";
import { testUsers } from "@meritory/server/testing";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import type { ServedContent } from "./content.ts";
import type { CurrentSession } from "./session.ts";
import {
  builtContent,
  LESSON_CERTIFICATION,
  LESSON_TRACK,
  lessonContent,
} from "./test-content.ts";

const url = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://meritory.test";
const NOW = new Date("2026-12-23T15:00:00Z");
const CHAPTER = "splitting-amounts";
const CODING = "share-the-bill";

const UNREACHABLE = new Proxy(
  {},
  {
    get: () => () => {
      throw new Error("A refused request reached the store");
    },
  },
);

describe.skipIf(!url)("lessons for approved accounts", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const approvals = createApprovalStore(db);
  const recall = createRecallStore(db);
  const users = testUsers(db);
  const run = randomUUID();
  const emails = {
    owner: `owner-${run}@meritory.test`,
    approved: `approved-${run}@meritory.test`,
    plain: `plain-${run}@meritory.test`,
  };
  const ids = { owner: "", approved: "", plain: "" };

  let app: Awaited<ReturnType<typeof buildApp>> | undefined;
  let lessons: ServedContent;
  let sample: ServedContent;

  beforeAll(async () => {
    lessons = await lessonContent();
    sample = await builtContent();
    for (const who of ["owner", "approved", "plain"] as const) {
      ids[who] = await users.create();
    }
    await approvals.add(emails.approved);
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  afterAll(async () => {
    for (const row of await approvals.list()) {
      if (row.email.includes(run)) await approvals.remove(row.id);
    }
    await users.removeAll();
    await database.close();
  });

  const session = (
    who: keyof typeof ids,
    emailVerified = true,
  ): CurrentSession => ({
    user: { id: ids[who], name: "Test learner", email: emails[who] },
    sessionId: randomUUID(),
    fresh: true,
    emailVerified,
  });

  /** With held, lessons are for approved accounts. Without, every account gets them. */
  async function start(held = true) {
    const sessions: Record<string, CurrentSession> = {
      "session=owner": session("owner"),
      "session=approved": session("approved"),
      "session=plain": session("plain"),
      // The approved address, on an account that never confirmed it
      "session=unverified": session("approved", false),
    };
    app = await buildApp({
      pingDatabase: async () => true,
      handleAuth: async () => new Response(null),
      publicApiUrl: `${ORIGIN}/api`,
      webOrigin: ORIGIN,
      currentSession: async (headers) =>
        sessions[headers.get("cookie") ?? ""] ?? null,
      accountSessions: UNREACHABLE as never,
      signInMethods: {
        list: async () => ({
          passwordSetAt: null,
          providers: [],
          available: [],
          passkeys: [],
        }),
      } as never,
      accountDeletion: UNREACHABLE as never,
      dataExport: UNREACHABLE as never,
      content: lessons,
      sample: held ? sample : undefined,
      approvals,
      recall,
      practice: createPracticeStore(db, {
        maxRuns: 100,
        deadlineGraceMs: 30_000,
        listed: 20,
      }),
      mistakes: createMistakeStore(db),
      marks: createMarkStore(db),
      record: createRecordStore(db),
      ranks: createRankStore(db),
      stamps: createStampStore(db),
      jobs: createJobStore(db),
      skillRequests: createSkillRequestStore(db),
      now: () => NOW,
      isOwner: (email) => email === emails.owner,
    });
    return app;
  }

  const as = (who: keyof typeof ids) => ({
    cookie: `session=${who}`,
    origin: ORIGIN,
  });
  const get = (
    api: NonNullable<typeof app>,
    who: keyof typeof ids,
    path: string,
  ) => api.inject({ method: "GET", url: `/v1${path}`, headers: as(who) });
  const send = (
    api: NonNullable<typeof app>,
    who: keyof typeof ids,
    method: "POST" | "PUT" | "DELETE",
    path: string,
    payload?: object,
  ) => api.inject({ method, url: `/v1${path}`, headers: as(who), payload });

  const startChapter = (
    api: NonNullable<typeof app>,
    who: keyof typeof ids,
    track: string,
  ) =>
    send(api, who, "POST", `/recall/tracks/${track}/chapters/${CHAPTER}/start`);

  it("gives an account that isn't approved the sample, and never a lesson, on every route", async () => {
    const api = await start();
    const me = (await get(api, "plain", "/me")).json() as MeResponse;
    expect(me.lessons).toBe(false);

    const content = await get(api, "plain", "/content");
    expect(content.headers.etag).toBe(`"${sample.hash}"`);
    expect(
      (content.json() as ContentResponse).tracks.map((track) => track.id),
    ).toEqual(["sample"]);
    // The sample's own certifications, and none from the lessons
    expect(lessons.text).toContain(LESSON_CERTIFICATION);
    expect(content.body).toContain('"certifications"');
    expect(content.body).not.toContain(LESSON_CERTIFICATION);
    // Knowing the lessons' tag gets nothing more than the sample
    const guessed = await api.inject({
      method: "GET",
      url: "/v1/content",
      headers: { ...as("plain"), "if-none-match": `"${lessons.hash}"` },
    });
    expect(guessed.statusCode).toBe(200);
    expect(guessed.headers.etag).toBe(`"${sample.hash}"`);

    // A chapter in the sample works as usual
    expect((await startChapter(api, "plain", "sample")).statusCode).toBe(200);

    for (const path of [
      "/recall/due",
      "/recall/session",
      "/recall/session?company=true",
      "/progress",
      "/today",
      "/mistakes",
      `/practice/sessions?trackId=${LESSON_TRACK}&exerciseId=${CODING}`,
      "/practice/mixed",
      "/practice/transfer-checks",
      "/me/settings",
      "/me/marks",
      "/me/record",
      "/me/stamps",
      "/tracks/sample/skills",
    ]) {
      const res = await get(api, "plain", path);
      expect(res.statusCode, path).toBe(200);
      expect(res.body, path).not.toContain(`"${LESSON_TRACK}"`);
    }

    const refused: [string, Awaited<ReturnType<typeof get>>][] = [
      ["skill map", await get(api, "plain", `/tracks/${LESSON_TRACK}/skills`)],
      ["start a chapter", await startChapter(api, "plain", LESSON_TRACK)],
      [
        "practice",
        await send(api, "plain", "POST", "/practice/sessions", {
          id: randomUUID(),
          trackId: LESSON_TRACK,
          chapterId: CHAPTER,
          exerciseId: CODING,
          mode: "practice",
        }),
      ],
      [
        "rehearsal",
        await send(api, "plain", "POST", "/practice/sessions", {
          id: randomUUID(),
          trackId: LESSON_TRACK,
          chapterId: CHAPTER,
          exerciseId: CODING,
          mode: "rehearsal",
          minutes: 30,
        }),
      ],
      [
        "code run",
        await send(api, "plain", "POST", "/code/runs", {
          sessionId: randomUUID(),
          trackId: LESSON_TRACK,
          chapterId: CHAPTER,
          exerciseId: CODING,
          language: "typescript",
          code: "export {}",
        }),
      ],
      [
        "review",
        await send(api, "plain", "POST", "/recall/reviews", {
          id: randomUUID(),
          trackId: LESSON_TRACK,
          chapterId: CHAPTER,
          cardId: lessons.chapters[0]?.cards[0]?.id,
          cardVersion: 1,
          rating: "good",
          answeredAt: NOW.toISOString(),
        }),
      ],
    ];
    for (const [what, res] of refused) {
      expect(res.statusCode, what).toBe(404);
    }

    const limits = await send(api, "plain", "PUT", "/me/settings", {
      trackNewLimits: { [LESSON_TRACK]: 3 },
    });
    expect(limits.statusCode).toBe(400);

    for (const path of ["/jobs", "/skill-requests"]) {
      const res = await get(api, "plain", path);
      expect(res.statusCode, path).toBe(403);
      expect(res.json().code).toBe(APPROVAL_ERRORS.lessonsNotOpen);
    }
  });

  it("gives the owner and an approved account the lessons", async () => {
    const api = await start();
    for (const who of ["owner", "approved"] as const) {
      expect(((await get(api, who, "/me")).json() as MeResponse).lessons).toBe(
        true,
      );
      const content = await get(api, who, "/content");
      expect(content.headers.etag, who).toBe(`"${lessons.hash}"`);
      expect(content.body, who).toContain(LESSON_CERTIFICATION);
      expect(
        (await get(api, who, `/tracks/${LESSON_TRACK}/skills`)).statusCode,
      ).toBe(200);
      expect((await get(api, who, "/jobs")).statusCode).toBe(200);
    }
    expect((await startChapter(api, "approved", LESSON_TRACK)).statusCode).toBe(
      200,
    );
  });

  it("never sends a checklist, in the lessons or in the sample", async () => {
    const api = await start();
    for (const [who, served] of [
      ["approved", lessons],
      ["plain", sample],
    ] as const) {
      const points = served.chapters.flatMap((chapter) =>
        (chapter.checklists ?? []).flatMap((checklist) => checklist.points),
      );
      expect(points.length).toBeGreaterThan(0);
      const content = await get(api, who, "/content");
      expect(content.headers.etag).toBe(`"${served.hash}"`);
      expect(content.body).not.toContain('"checklist"');
      for (const point of points) {
        expect(content.body).not.toContain(point.id);
        // As it would look inside a JSON string
        expect(content.body).not.toContain(
          JSON.stringify(point.text).slice(1, -1),
        );
      }

      // The routes that answer from a store and from the chapters the server keeps
      const listed = served.chapters.find(
        (chapter) => (chapter.checklists ?? []).length > 0,
      );
      const trackId = listed?.trackId ?? "";
      const exerciseId = listed?.checklists?.[0]?.id ?? "";
      for (const path of [
        "/recall/ahead",
        "/recall/due",
        "/recall/session",
        "/progress",
        "/today",
        "/mistakes",
        `/practice/sessions?trackId=${trackId}&exerciseId=${exerciseId}`,
        `/practice/coding-rehearsal?trackId=${trackId}&exerciseId=${exerciseId}`,
        "/practice/mixed",
        "/practice/transfer-checks",
        "/me/settings",
        "/me/marks",
        "/me/record",
        "/me/stamps",
        "/hours/week",
        `/tracks/${trackId}/skills`,
      ]) {
        const res = await get(api, who, path);
        expect(res.statusCode, path).toBeLessThan(500);
        expect(res.body, path).not.toContain('"checklist');
        for (const point of points) {
          expect(res.body, path).not.toContain(point.id);
          expect(res.body, path).not.toContain(
            JSON.stringify(point.text).slice(1, -1),
          );
        }
      }
    }
  });

  it("doesn't count an approval for an address the account never confirmed", async () => {
    const api = await start();
    const headers = { cookie: "session=unverified", origin: ORIGIN };
    const me = await api.inject({ method: "GET", url: "/v1/me", headers });
    expect((me.json() as MeResponse).lessons).toBe(false);
    const content = await api.inject({
      method: "GET",
      url: "/v1/content",
      headers,
    });
    expect(content.headers.etag).toBe(`"${sample.hash}"`);
  });

  it("shows the lessons as soon as an address is approved, and keeps progress when it's taken back", async () => {
    const api = await start();
    const hashOf = async () =>
      ((await get(api, "plain", "/content")).json() as ContentResponse).hash;
    const lessonChapters = async () =>
      (
        (await get(api, "plain", "/recall/due")).json() as RecallDueResponse
      ).chapters.filter((chapter) => chapter.trackId === LESSON_TRACK);
    expect(await hashOf()).toBe(sample.hash);

    // Typed in another case, and the same session gets the lessons on its next request
    const added = await send(api, "owner", "POST", "/approvals", {
      email: emails.plain.toUpperCase(),
    });
    expect(added.statusCode).toBe(200);
    const row = (added.json() as ApprovalsResponse).approved.find(
      (one) => one.email === emails.plain,
    );
    // Stored with the database's own clock, so the day isn't fixed
    expect(row?.approvedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await hashOf()).toBe(lessons.hash);
    expect((await startChapter(api, "plain", LESSON_TRACK)).statusCode).toBe(
      200,
    );
    expect(await lessonChapters()).toHaveLength(1);

    const back = await send(api, "owner", "DELETE", `/approvals/${row?.id}`);
    expect(back.statusCode).toBe(200);
    expect(await hashOf()).toBe(sample.hash);
    expect(await lessonChapters()).toEqual([]);
    const sitting = (
      await get(api, "plain", "/recall/session")
    ).json() as RecallSessionResponse;
    expect(sitting.cards.some((card) => card.trackId === LESSON_TRACK)).toBe(
      false,
    );
    // Nothing was deleted, so approving again brings the chapter back as it was
    const kept = (await recall.cards(ids.plain)).filter(
      (card) => card.trackId === LESSON_TRACK,
    );
    expect(kept.length).toBeGreaterThan(0);
    await send(api, "owner", "POST", "/approvals", { email: emails.plain });
    expect(await lessonChapters()).toHaveLength(1);
    const again = (
      (await get(api, "owner", "/approvals")).json() as ApprovalsResponse
    ).approved.find((one) => one.email === emails.plain);
    await send(api, "owner", "DELETE", `/approvals/${again?.id}`);
  });

  it("keeps the list to the owner", async () => {
    const api = await start();
    const before = (await approvals.list()).length;
    for (const who of ["approved", "plain"] as const) {
      const tries = [
        await get(api, who, "/approvals"),
        await send(api, who, "POST", "/approvals", {
          email: `sneak-${run}@meritory.test`,
        }),
        await send(api, who, "DELETE", `/approvals/${randomUUID()}`),
      ];
      for (const res of tries) {
        expect(res.statusCode).toBe(403);
        expect(res.json().code).toBe(APPROVAL_ERRORS.ownerOnly);
        expect(res.body).not.toContain(emails.approved);
      }
    }
    expect((await approvals.list()).length).toBe(before);

    const elsewhere = await api.inject({
      method: "POST",
      url: "/v1/approvals",
      headers: { cookie: "session=owner", origin: "https://evil.example" },
      payload: { email: `sneak-${run}@meritory.test` },
    });
    expect(elsewhere.statusCode).toBe(403);
    expect((await approvals.list()).length).toBe(before);
  });

  it("checks an address before approving it, and keeps odd ones as plain text", async () => {
    const api = await start();
    for (const email of [
      "",
      "not an address",
      "two@signs@example.com",
      "spaced out@example.com",
      "nodot@example",
      `${"a".repeat(250)}@example.com`,
    ]) {
      const res = await send(api, "owner", "POST", "/approvals", { email });
      expect(res.statusCode, email).toBe(400);
    }
    expect(
      (await send(api, "owner", "DELETE", "/approvals/not-an-id")).statusCode,
    ).toBe(400);
    expect(
      (await send(api, "owner", "DELETE", `/approvals/${randomUUID()}`))
        .statusCode,
    ).toBe(404);

    const attack = HTML_ATTACKS.find((one) => !/\s/.test(one)) ?? "<b>";
    const email = `${attack}${run}@example.com`.toLowerCase();
    const res = await send(api, "owner", "POST", "/approvals", { email });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("application/json");
    expect(
      (res.json() as ApprovalsResponse).approved.map((one) => one.email),
    ).toContain(email);
  });

  it("gives every account the lessons where nothing holds them back", async () => {
    const api = await start(false);
    expect(
      ((await get(api, "plain", "/me")).json() as MeResponse).lessons,
    ).toBe(true);
    expect((await get(api, "plain", "/content")).headers.etag).toBe(
      `"${lessons.hash}"`,
    );
    const list = (
      await get(api, "owner", "/approvals")
    ).json() as ApprovalsResponse;
    expect(list.on).toBe(false);
  });
});
