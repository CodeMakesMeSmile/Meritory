import { randomUUID } from "node:crypto";
import type { CompanyRequest, RequirementsRequest } from "@meritory/ai";
import {
  COMPANY_TRACK,
  type CompanyCardsResponse,
  type CompanyResponse,
  JOB_ERRORS,
  type JobResponse,
  type RecallSessionResponse,
  type TodayResponse,
} from "@meritory/contracts";
import { HTML_ATTACKS } from "@meritory/security-testing";
import {
  type AiOutcome,
  type AiStatus,
  type CompanyStore,
  createCompanyStore,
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
  type JobStore,
  type SkillRequestStore,
  COMPANY_TRACK as STORED_COMPANY_TRACK,
} from "@meritory/server";
import { testUsers } from "@meritory/server/testing";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import type { ServedContent } from "./content.ts";
import { JOB_LIMITS, READ_TIMEOUT_MS, skillChoices } from "./jobs.ts";
import type { CurrentSession, SessionDependencies } from "./session.ts";
import { builtContent } from "./test-content.ts";

const url = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://meritory.test";
const NOW = new Date("2026-12-23T15:00:00Z");

const POSTING = `About the role
You'll keep two requests from charging a card twice.
- Store money as whole cents in every table
- Split an amount so the parts add up, a plus
- Kotlin services on the JVM`;

const CENTS = {
  trackId: "sample",
  chapterId: "splitting-amounts",
  skillId: "whole-cents",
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

// Fails the test if a refused request ever reaches the store
const UNREACHABLE = new Proxy({} as JobStore, {
  get: () => () => {
    throw new Error("A refused request reached the store");
  },
});

const signedIn = (id: string): CurrentSession => ({
  user: { id, name: "Test learner", email: "learner@example.com" },
  sessionId: randomUUID(),
  fresh: true,
});

/** An AI service that answers from what the test sets, and remembers what it was asked */
function fakeAi(status: AiStatus = "ready") {
  const sent: RequirementsRequest[] = [];
  const lookups: CompanyRequest[] = [];
  const replies = new Map<string, AiOutcome>();
  const forgotten: string[] = [];
  const ai: NonNullable<SessionDependencies["ai"]> = {
    status: async () => status,
    requestRequirements: async (_user, request) => {
      if (status !== "ready") return { status, jobId: null };
      sent.push(request);
      return { status, jobId: request.requestId };
    },
    requestCompany: async (_user, request) => {
      if (status !== "ready") return { status, jobId: null };
      lookups.push(request);
      return { status, jobId: request.requestId };
    },
    result: async (_user, jobId) => replies.get(jobId) ?? null,
    forget: async (jobId) => {
      forgotten.push(jobId);
    },
  };
  return { ai, sent, lookups, replies, forgotten };
}

async function start(options: {
  jobs: JobStore;
  ai?: SessionDependencies["ai"];
  sessions?: Record<string, CurrentSession>;
  now?: () => Date;
  /** Real stores for the plan and Today, which read levels and started chapters */
  stores?: Pick<
    SessionDependencies,
    "recall" | "practice" | "mistakes" | "marks" | "record" | "ranks" | "stamps"
  >;
  requests?: SkillRequestStore;
  company?: CompanyStore;
  /** The owner's email, who alone sees requested skills */
  owner?: string;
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
    content,
    recall: UNREACHABLE as never,
    practice: UNREACHABLE as never,
    mistakes: UNREACHABLE as never,
    marks: UNREACHABLE as never,
    record: UNREACHABLE as never,
    ranks: UNREACHABLE as never,
    stamps: UNREACHABLE as never,
    ...options.stores,
    jobs: options.jobs,
    skillRequests:
      options.requests ?? (UNREACHABLE as unknown as SkillRequestStore),
    companyFacts: options.company,
    ai: options.ai,
    now: options.now ?? (() => NOW),
    isOwner: (email) => email === options.owner,
  });
  return app;
}

const newJob = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  title: "Backend Developer",
  company: "Larkspur Payments",
  interviewOn: "2027-01-12",
  posting: POSTING,
  ...over,
});

const headers = (cookie = "session=good") => ({ cookie, origin: ORIGIN });

describe("job routes refuse bad requests before the store", () => {
  it("answers 401 without a session", async () => {
    const api = await start({ jobs: UNREACHABLE });
    const id = randomUUID();
    for (const route of [
      { method: "GET" as const, url: "/v1/jobs" },
      { method: "POST" as const, url: "/v1/jobs", payload: newJob() },
      { method: "GET" as const, url: `/v1/jobs/${id}` },
      { method: "DELETE" as const, url: `/v1/jobs/${id}` },
    ]) {
      const res = await api.inject({ ...route, headers: { origin: ORIGIN } });
      expect(res.statusCode, route.url).toBe(401);
    }
  });

  it("refuses a posting from another site", async () => {
    const api = await start({ jobs: UNREACHABLE });
    const res = await api.inject({
      method: "POST",
      url: "/v1/jobs",
      headers: { cookie: "session=good", origin: "https://evil.test" },
      payload: newJob(),
    });
    expect(res.statusCode).toBe(403);
  });

  it("refuses a posting that's too long, holds control characters, or has extra fields", async () => {
    const api = await start({ jobs: UNREACHABLE });
    for (const payload of [
      newJob({ posting: "a".repeat(20001) }),
      newJob({ posting: "Design APIs\u0000" }),
      newJob({ title: "" }),
      newJob({ interviewOn: "next week" }),
      { ...newJob(), userId: randomUUID() },
    ]) {
      const res = await api.inject({
        method: "POST",
        url: "/v1/jobs",
        headers: headers(),
        payload,
      });
      expect(res.statusCode).toBe(400);
    }
  });

  it("refuses an id that isn't a UUID", async () => {
    const api = await start({ jobs: UNREACHABLE });
    const res = await api.inject({
      method: "GET",
      url: "/v1/jobs/1",
      headers: headers(),
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("skill choices", () => {
  it("lists every skill in the lessons with its name and track", () => {
    expect(skillChoices(content.chapters)).toContainEqual({
      ...CENTS,
      name: "Store money as whole cents",
      track: "Sample track",
    });
  });
});

describe.skipIf(!url)("job routes against Postgres", () => {
  const database = createDatabase(url ?? "");
  const store = createJobStore(database.db);
  const requests = createSkillRequestStore(database.db);
  const company = createCompanyStore(database.db);
  const users = testUsers(database.db);
  const stores = {
    recall: createRecallStore(database.db),
    practice: createPracticeStore(database.db, {
      maxRuns: 100,
      deadlineGraceMs: 30_000,
      listed: 20,
    }),
    mistakes: createMistakeStore(database.db),
    // A review earns marks and can raise a rank or a stamp
    marks: createMarkStore(database.db),
    record: createRecordStore(database.db),
    ranks: createRankStore(database.db),
    stamps: createStampStore(database.db),
  };

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  async function learner() {
    const id = await users.create();
    return { "session=good": signedIn(id) };
  }

  async function create(api: NonNullable<typeof app>, payload = newJob()) {
    const res = await api.inject({
      method: "POST",
      url: "/v1/jobs",
      headers: headers(),
      payload,
    });
    return { res, body: res.json() as JobResponse, payload };
  }

  it("says why a posting can't be sent, and keeps nothing", async () => {
    const cases: [AiStatus, number, string][] = [
      ["off", 403, JOB_ERRORS.aiOff],
      ["not_allowed", 403, JOB_ERRORS.aiNotAllowed],
      ["cap_reached", 409, JOB_ERRORS.aiCapReached],
    ];
    for (const [status, code, error] of cases) {
      const sessions = await learner();
      const api = await start({
        jobs: store,
        requests,
        ai: fakeAi(status).ai,
        sessions,
      });
      const { res } = await create(api);
      expect(res.statusCode).toBe(code);
      expect(res.json().code).toBe(error);
      const list = await api.inject({
        method: "GET",
        url: "/v1/jobs",
        headers: headers(),
      });
      expect(list.json().jobs).toEqual([]);
      await api.close();
      app = undefined;
    }
  });

  it("sends the posting with the skill list, and stores a retry once", async () => {
    const { ai, sent } = fakeAi();
    const api = await start({
      jobs: store,
      requests,
      ai,
      sessions: await learner(),
    });
    const { res, body, payload } = await create(api);
    expect(res.statusCode).toBe(201);
    expect(body).toMatchObject({ status: "reading", requirements: [] });
    expect(sent[0]?.posting).toBe(POSTING);
    expect(sent[0]?.skills).toContainEqual({
      key: "sample/splitting-amounts/whole-cents",
      name: "Store money as whole cents",
      track: "Sample track",
    });
    const again = await create(api, payload);
    expect(again.res.statusCode).toBe(200);
    expect(sent).toHaveLength(1);
  });

  it("keeps only real quotes and real skills from the reply", async () => {
    const { ai, sent, replies, forgotten } = fakeAi();
    const api = await start({
      jobs: store,
      requests,
      ai,
      sessions: await learner(),
    });
    const { body } = await create(api);
    const requestId = sent[0]?.requestId ?? "";
    replies.set(requestId, {
      outcome: "done",
      final: true,
      result: {
        requirements: [
          {
            quote: "Store money as whole cents in every table",
            required: true,
            skill: "sample/splitting-amounts/whole-cents",
          },
          // Not in the posting, so it's never shown
          { quote: "Ten years of Rust", required: true, skill: null },
          // A made-up skill becomes not covered
          {
            quote: "Kotlin services on the JVM",
            required: true,
            skill: "sample/kotlin/jvm",
          },
        ],
      },
    });
    const res = await api.inject({
      method: "GET",
      url: `/v1/jobs/${body.id}`,
      headers: headers(),
    });
    const job = res.json() as JobResponse;
    expect(job.status).toBe("checking");
    expect(job.requirements).toEqual([
      {
        quote: "Store money as whole cents in every table",
        required: true,
        skill: {
          ...CENTS,
          name: "Store money as whole cents",
          track: "Sample track",
        },
        added: false,
      },
      {
        quote: "Kotlin services on the JVM",
        required: true,
        skill: null,
        added: false,
      },
    ]);
    expect(job.choices.length).toBeGreaterThan(0);
    // The reply's copy of the posting's lines is dropped once it's saved
    expect(forgotten).toContain(requestId);
  });

  it("marks a failed read, and reads it again on request", async () => {
    const { ai, sent, replies } = fakeAi();
    const api = await start({
      jobs: store,
      requests,
      ai,
      sessions: await learner(),
    });
    const { body } = await create(api);
    replies.set(sent[0]?.requestId ?? "", {
      outcome: "timed_out",
      final: true,
      result: null,
    });
    const listed = await api.inject({
      method: "GET",
      url: "/v1/jobs",
      headers: headers(),
    });
    expect(listed.json().jobs[0]).toMatchObject({ status: "read_failed" });

    const retry = await api.inject({
      method: "POST",
      url: `/v1/jobs/${body.id}/read`,
      headers: headers(),
    });
    expect(retry.statusCode).toBe(200);
    expect(retry.json().status).toBe("reading");
    expect(sent).toHaveLength(2);
    expect(sent[1]?.requestId).not.toBe(sent[0]?.requestId);
  });

  it("gives up on a read that never answers", async () => {
    let at = NOW;
    const { ai } = fakeAi();
    const api = await start({
      jobs: store,
      requests,
      ai,
      sessions: await learner(),
      now: () => at,
    });
    const { body } = await create(api);
    at = new Date(NOW.getTime() + READ_TIMEOUT_MS + 1000);
    const res = await api.inject({
      method: "GET",
      url: `/v1/jobs/${body.id}`,
      headers: headers(),
    });
    expect(res.json().status).toBe("read_failed");
  });

  it("saves the learner's match, marks their own lines, and refuses unknown skills", async () => {
    const { ai, sent, replies } = fakeAi();
    const api = await start({
      jobs: store,
      requests,
      ai,
      sessions: await learner(),
    });
    const { body } = await create(api);
    replies.set(sent[0]?.requestId ?? "", {
      outcome: "done",
      final: true,
      result: { requirements: [] },
    });
    // Nothing is planned until the match is checked
    const early = await api.inject({
      method: "POST",
      url: `/v1/jobs/${body.id}/active`,
      headers: headers(),
    });
    expect(early.statusCode).toBe(409);

    const unknown = await api.inject({
      method: "PUT",
      url: `/v1/jobs/${body.id}/requirements`,
      headers: headers(),
      payload: {
        requirements: [
          {
            quote: "Kotlin",
            required: true,
            skill: { ...CENTS, skillId: "made-up" },
          },
        ],
      },
    });
    expect(unknown.statusCode).toBe(422);
    expect(unknown.json().code).toBe(JOB_ERRORS.unknownSkill);

    const saved = await api.inject({
      method: "PUT",
      url: `/v1/jobs/${body.id}/requirements`,
      headers: headers(),
      payload: {
        requirements: [
          { quote: "Store money as whole cents", required: true, skill: CENTS },
          { quote: "Talks to customers", required: false, skill: null },
        ],
      },
    });
    expect(saved.statusCode).toBe(200);
    const job = saved.json() as JobResponse;
    expect(job).toMatchObject({
      status: "confirmed",
      active: true,
      total: 2,
      covered: 1,
    });
    expect(job.requirements.map((item) => item.added)).toEqual([false, true]);
  });

  /** A job whose match the learner has saved */
  async function confirmed(
    api: NonNullable<typeof app>,
    fake: ReturnType<typeof fakeAi>,
    open = "Talks to customers",
  ) {
    const { body } = await create(api);
    fake.replies.set(fake.sent.at(-1)?.requestId ?? "", {
      outcome: "done",
      final: true,
      result: { requirements: [] },
    });
    const res = await api.inject({
      method: "PUT",
      url: `/v1/jobs/${body.id}/requirements`,
      headers: headers(),
      payload: {
        requirements: [
          {
            quote: "Split an amount",
            required: false,
            skill: { ...CENTS, skillId: "fair-split" },
          },
          { quote: "Store money as whole cents", required: true, skill: CENTS },
          { quote: open, required: true, skill: null },
        ],
      },
    });
    expect(res.statusCode).toBe(200);
    return body.id;
  }

  it("plans a confirmed job: required skills first, then what no lesson covers", async () => {
    const fake = fakeAi();
    const { ai, sent, replies } = fake;
    const api = await start({
      jobs: store,
      requests,
      ai,
      sessions: await learner(),
      stores,
    });
    const reading = await create(api);
    replies.set(sent[0]?.requestId ?? "", {
      outcome: "done",
      final: true,
      result: { requirements: [] },
    });
    const early = await api.inject({
      method: "GET",
      url: `/v1/jobs/${reading.body.id}/plan`,
      headers: headers(),
    });
    // Nothing is planned until the match is checked
    expect(early.statusCode).toBe(409);
    await api.inject({
      method: "DELETE",
      url: `/v1/jobs/${reading.body.id}`,
      headers: headers(),
    });

    const id = await confirmed(api, fake);
    const res = await api.inject({
      method: "GET",
      url: `/v1/jobs/${id}/plan`,
      headers: headers(),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      job: { id, active: true, total: 3, covered: 2 },
      daysLeft: 20,
      learnFirst: [
        { skillId: "whole-cents", required: true, asked: 1, level: "unseen" },
        { skillId: "fair-split", required: false, asked: 1, level: "unseen" },
      ],
      notCovered: [{ quote: "Talks to customers", required: true }],
      next: { trackId: "sample", chapterId: "splitting-amounts" },
    });
  });

  it("changes a job's interview date, which recall then uses", async () => {
    const fake = fakeAi();
    const { ai } = fake;
    const sessions = await learner();
    const api = await start({ jobs: store, requests, ai, sessions, stores });
    const id = await confirmed(api, fake);
    const userId = sessions["session=good"]?.user.id ?? "";
    const bad = await api.inject({
      method: "PUT",
      url: `/v1/jobs/${id}/interview`,
      headers: headers(),
      payload: { interviewOn: "soon" },
    });
    expect(bad.statusCode).toBe(400);
    const res = await api.inject({
      method: "PUT",
      url: `/v1/jobs/${id}/interview`,
      headers: headers(),
      payload: { interviewOn: "2027-02-01" },
    });
    expect(res.statusCode).toBe(204);
    expect((await stores.recall.settings(userId)).interviewDate).toBe(
      "2027-02-01",
    );
    const plan = await api.inject({
      method: "GET",
      url: `/v1/jobs/${id}/plan`,
      headers: headers(),
    });
    expect(plan.json().daysLeft).toBe(40);

    // A passed date still plans, counting back
    await api.inject({
      method: "PUT",
      url: `/v1/jobs/${id}/interview`,
      headers: headers(),
      payload: { interviewOn: "2026-12-20" },
    });
    const passed = await api.inject({
      method: "GET",
      url: `/v1/jobs/${id}/plan`,
      headers: headers(),
    });
    expect(passed.json().daysLeft).toBe(-3);

    await api.inject({
      method: "PUT",
      url: `/v1/jobs/${id}/interview`,
      headers: headers(),
      payload: { interviewOn: null },
    });
    const none = await api.inject({
      method: "GET",
      url: `/v1/jobs/${id}/plan`,
      headers: headers(),
    });
    expect(none.json().daysLeft).toBeNull();
  });

  it("switches the plan and the date to the job made active", async () => {
    const fake = fakeAi();
    const sessions = await learner();
    const userId = sessions["session=good"]?.user.id ?? "";
    const api = await start({
      jobs: store,
      requests,
      ai: fake.ai,
      sessions,
      stores,
    });
    const first = await confirmed(api, fake);
    const second = await confirmed(api, fake);
    await api.inject({
      method: "PUT",
      url: `/v1/jobs/${second}/interview`,
      headers: headers(),
      payload: { interviewOn: "2027-03-01" },
    });
    const plan = async (id: string) =>
      (
        await api.inject({
          method: "GET",
          url: `/v1/jobs/${id}/plan`,
          headers: headers(),
        })
      ).json();
    // The first confirmed job stays active until another is chosen
    expect((await plan(first)).next).not.toBeNull();
    expect((await plan(second)).next).toBeNull();
    expect((await stores.recall.settings(userId)).interviewDate).toBe(
      "2027-01-12",
    );

    const res = await api.inject({
      method: "POST",
      url: `/v1/jobs/${second}/active`,
      headers: headers(),
    });
    expect(res.statusCode).toBe(204);
    expect((await plan(first)).next).toBeNull();
    expect((await plan(second)).next).not.toBeNull();
    expect((await stores.recall.settings(userId)).interviewDate).toBe(
      "2027-03-01",
    );
  });

  it("points Today at the active job's next chapter and moves nothing due", async () => {
    const fake = fakeAi();
    const { ai } = fake;
    const api = await start({
      jobs: store,
      requests,
      ai,
      sessions: await learner(),
      stores,
    });
    const before = await api.inject({
      method: "GET",
      url: "/v1/today",
      headers: headers(),
    });
    const id = await confirmed(api, fake);
    const after = await api.inject({
      method: "GET",
      url: "/v1/today",
      headers: headers(),
    });
    expect(after.statusCode).toBe(200);
    expect(after.json().next).toEqual({
      trackId: "sample",
      chapterId: "splitting-amounts",
    });
    expect(after.json().top).toEqual(before.json().top);
    expect(after.json().more).toEqual(before.json().more);

    // Deleting the active job puts the usual order back
    await api.inject({
      method: "DELETE",
      url: `/v1/jobs/${id}`,
      headers: headers(),
    });
    const gone = await api.inject({
      method: "GET",
      url: "/v1/today",
      headers: headers(),
    });
    expect(gone.json()).toEqual(before.json());
  });

  it("requests a line no lesson covers, once, and shows where it stands", async () => {
    const fake = fakeAi();
    const api = await start({
      jobs: store,
      requests,
      ai: fake.ai,
      sessions: await learner(),
      stores,
    });
    const line = `Terraform modules ${randomUUID().slice(0, 8)}`;
    const id = await confirmed(api, fake, line);
    const ask = (quote: string) =>
      api.inject({
        method: "POST",
        url: `/v1/jobs/${id}/requests`,
        headers: headers(),
        payload: { quote },
      });
    expect((await ask(line)).statusCode).toBe(204);
    expect((await ask(line)).statusCode).toBe(204);
    const covered = await ask("Store money as whole cents");
    expect(covered.statusCode).toBe(409);
    expect(covered.json().code).toBe(JOB_ERRORS.lineCovered);
    expect((await ask("Not in the match")).statusCode).toBe(404);
    expect((await ask("Kotlin\u0000")).statusCode).toBe(400);
    const plan = await api.inject({
      method: "GET",
      url: `/v1/jobs/${id}/plan`,
      headers: headers(),
    });
    expect(plan.json().notCovered).toEqual([
      {
        quote: line,
        required: true,
        // Stored with the database's own clock, so the day isn't fixed
        request: {
          status: "requested",
          requestedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        },
      },
    ]);
  });

  it("shows requested skills to the owner only, and never a posting, company, or person", async () => {
    const fake = fakeAi();
    const sessions = await learner();
    const line = `GraphQL schema design ${randomUUID().slice(0, 8)}`;
    const learnerApi = await start({
      jobs: store,
      requests,
      ai: fake.ai,
      sessions,
      stores,
    });
    const id = await confirmed(learnerApi, fake, line);
    await learnerApi.inject({
      method: "POST",
      url: `/v1/jobs/${id}/requests`,
      headers: headers(),
      payload: { quote: line },
    });
    const list = await learnerApi.inject({
      method: "GET",
      url: "/v1/skill-requests",
      headers: headers(),
    });
    expect(list.statusCode).toBe(403);
    expect(list.json().code).toBe(JOB_ERRORS.ownerOnly);
    await learnerApi.close();

    const api = await start({
      jobs: store,
      requests,
      ai: fake.ai,
      sessions,
      stores,
      owner: "learner@example.com",
    });
    const res = await api.inject({
      method: "GET",
      url: "/v1/skill-requests",
      headers: headers(),
    });
    expect(res.statusCode).toBe(200);
    const found = res
      .json()
      .requests.find((item: { name: string }) => item.name === line);
    expect(found).toMatchObject({
      status: "requested",
      postings: 1,
      people: 1,
      soonest: "2027-01-12",
    });
    expect(res.body).not.toContain("Larkspur");
    expect(res.body).not.toContain("learner@example.com");

    const set = (payload: Record<string, unknown>, target = found.id) =>
      api.inject({
        method: "PUT",
        url: `/v1/skill-requests/${target}`,
        headers: headers(),
        payload,
      });
    expect((await set({ status: "planned", skill: null })).statusCode).toBe(
      204,
    );
    const needs = await set({ status: "added", skill: null });
    expect(needs.statusCode).toBe(422);
    expect(needs.json().code).toBe(JOB_ERRORS.addedNeedsSkill);
    const unknown = await set({
      status: "added",
      skill: { ...CENTS, skillId: "made-up" },
    });
    expect(unknown.json().code).toBe(JOB_ERRORS.unknownSkill);
    expect(
      (await set({ status: "planned", skill: null }, randomUUID())).statusCode,
    ).toBe(404);
    expect(
      (
        await set({
          status: "added",
          skill: { ...CENTS, skillId: "record-split" },
        })
      ).statusCode,
    ).toBe(204);

    // The plan picks up the added skill for the line that asked for it
    const plan = await api.inject({
      method: "GET",
      url: `/v1/jobs/${id}/plan`,
      headers: headers(),
    });
    expect(plan.json().notCovered).toEqual([]);
    expect(
      plan.json().learnFirst.map((skill: { skillId: string }) => skill.skillId),
    ).toContain("record-split");

    const merge = (into: string) =>
      api.inject({
        method: "POST",
        url: `/v1/skill-requests/${found.id}/merge`,
        headers: headers(),
        payload: { into },
      });
    expect((await merge(found.id)).json().code).toBe(JOB_ERRORS.cantMerge);
    expect((await merge(randomUUID())).statusCode).toBe(404);
  });

  it("answers 404 for another learner's job, everywhere", async () => {
    const { ai } = fakeAi();
    const owner = await start({
      jobs: store,
      requests,
      ai,
      sessions: await learner(),
    });
    const { body } = await create(owner);
    await owner.close();
    const api = await start({
      jobs: store,
      requests,
      company,
      ai,
      sessions: await learner(),
    });
    const id = body.id;
    for (const route of [
      { method: "GET" as const, url: `/v1/jobs/${id}` },
      { method: "POST" as const, url: `/v1/jobs/${id}/read` },
      { method: "POST" as const, url: `/v1/jobs/${id}/active` },
      {
        method: "PUT" as const,
        url: `/v1/jobs/${id}/requirements`,
        payload: { requirements: [] },
      },
      { method: "GET" as const, url: `/v1/jobs/${id}/plan` },
      {
        method: "POST" as const,
        url: `/v1/jobs/${id}/requests`,
        payload: { quote: "Kotlin" },
      },
      {
        method: "PUT" as const,
        url: `/v1/jobs/${id}/interview`,
        payload: { interviewOn: null },
      },
      { method: "GET" as const, url: `/v1/jobs/${id}/company` },
      {
        method: "POST" as const,
        url: `/v1/jobs/${id}/company`,
        payload: { website: "https://larkspur.example" },
      },
      {
        method: "PUT" as const,
        url: `/v1/jobs/${id}/company/facts`,
        payload: { facts: [] },
      },
      {
        method: "POST" as const,
        url: `/v1/jobs/${id}/company/notes`,
        payload: { fact: "Note" },
      },
      {
        method: "DELETE" as const,
        url: `/v1/jobs/${id}/company/facts/${randomUUID()}`,
      },
      { method: "DELETE" as const, url: `/v1/jobs/${id}` },
    ]) {
      const res = await api.inject({ ...route, headers: headers() });
      expect(res.statusCode, `${route.method} ${route.url}`).toBe(404);
    }
    // Reusing the id from another account doesn't reach their job
    const taken = await create(api, newJob({ id }));
    expect(taken.res.statusCode).toBe(422);
  });

  it("looks up the company from its website, and uses nothing until it's kept", async () => {
    const { ai, lookups, replies, forgotten } = fakeAi();
    const api = await start({
      jobs: store,
      requests,
      company,
      stores,
      ai,
      sessions: await learner(),
    });
    const { body } = await create(api);
    const url = `/v1/jobs/${body.id}/company`;
    const none = await api.inject({ method: "GET", url, headers: headers() });
    expect(none.json()).toEqual({
      company: "Larkspur Payments",
      status: "none",
      website: null,
      facts: [],
    });
    const bad = await api.inject({
      method: "POST",
      url,
      headers: headers(),
      payload: { website: "https://localhost" },
    });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().code).toBe(JOB_ERRORS.badWebsite);
    const started = await api.inject({
      method: "POST",
      url,
      headers: headers(),
      payload: { website: "https://www.larkspur.example/about" },
    });
    expect(started.statusCode).toBe(202);
    expect(started.json()).toMatchObject({
      status: "looking",
      website: "https://larkspur.example",
    });
    // A common name is looked up by its website
    expect(lookups[0]).toMatchObject({
      company: "Larkspur Payments",
      website: "https://larkspur.example",
    });
    const requestId = lookups[0]?.requestId ?? "";
    replies.set(requestId, {
      outcome: "done",
      final: true,
      result: {
        facts: [
          {
            fact: "<img src=x onerror=alert(1)> Founded in 2014.",
            quote: "Since 2014, our team has helped small shops.",
            url: "https://larkspur.example/about",
          },
          {
            fact: "Third round is system design.",
            quote: "Third round was system design.",
            url: "https://interviewnotes.example/larkspur",
          },
          { fact: "Unsourced.", quote: "", url: "https://larkspur.example" },
        ],
      },
    });
    const found = await api.inject({ method: "GET", url, headers: headers() });
    const facts = (found.json() as CompanyResponse).facts;
    expect(found.json().status).toBe("found");
    expect(
      facts.map((item) => [
        item.fact,
        item.fromCompany,
        item.kept,
        item.foundOn,
      ]),
    ).toEqual([
      [
        "<img src=x onerror=alert(1)> Founded in 2014.",
        true,
        false,
        "2026-12-23",
      ],
      ["Third round is system design.", false, false, "2026-12-23"],
    ]);
    expect(forgotten).toContain(requestId);
    const [first, second] = facts;
    if (!first || !second) throw new Error("missing facts");
    const saved = await api.inject({
      method: "PUT",
      url: `${url}/facts`,
      headers: headers(),
      payload: {
        facts: [
          { id: first.id, kept: true, fact: first.fact },
          { id: second.id, kept: true, fact: "Round three is system design." },
        ],
      },
    });
    expect(saved.statusCode).toBe(200);
    expect(
      (saved.json() as CompanyResponse).facts.map((item) => [
        item.kept,
        item.edited,
      ]),
    ).toEqual([
      [true, false],
      [true, true],
    ]);
    const note = await api.inject({
      method: "POST",
      url: `${url}/notes`,
      headers: headers(),
      payload: { fact: "My recruiter is Sam." },
    });
    expect(note.statusCode).toBe(201);
    expect((note.json() as CompanyResponse).facts.at(-1)).toMatchObject({
      fact: "My recruiter is Sam.",
      mine: true,
      kept: true,
      url: null,
    });
    const dropped = await api.inject({
      method: "DELETE",
      url: `${url}/facts/${second.id}`,
      headers: headers(),
    });
    expect(dropped.statusCode).toBe(204);
    const unknown = await api.inject({
      method: "PUT",
      url: `${url}/facts`,
      headers: headers(),
      payload: { facts: [{ id: second.id, kept: true, fact: "x" }] },
    });
    expect(unknown.statusCode).toBe(422);
  });

  it("stores company cards under the track the contracts name", () => {
    expect(STORED_COMPANY_TRACK).toBe(COMPANY_TRACK);
  });

  it("makes kept facts recall cards for the website only, until the interview or the job goes", async () => {
    let clock = NOW;
    const sessions = await learner();
    const other = await learner();
    const userId = sessions["session=good"]?.user.id ?? "";
    const api = await start({
      jobs: store,
      requests,
      company,
      stores,
      ai: fakeAi().ai,
      sessions: { ...sessions, "session=other": other["session=good"] },
      now: () => clock,
    });
    const { body } = await create(api);
    const requestId = randomUUID();
    await company.startLookup(
      userId,
      body.id,
      "https://larkspur.example",
      requestId,
      NOW,
    );
    await company.settleLookup(
      body.id,
      requestId,
      [
        {
          fact: "It was founded in 2014.",
          question: "When was it founded?",
          quote: "Since 2014.",
          url: "https://larkspur.example/about",
          fromCompany: true,
        },
      ],
      "2026-12-23",
    );
    const url = `/v1/jobs/${body.id}/company`;
    const [fact] = (
      (
        await api.inject({ method: "GET", url, headers: headers() })
      ).json() as CompanyResponse
    ).facts;
    if (!fact) throw new Error("missing fact");
    // Nothing found becomes a card before it's kept
    const early = await api.inject({
      method: "PUT",
      url: `${url}/cards`,
      headers: headers(),
      payload: {
        cards: [{ id: fact.id, question: "When?", answer: fact.fact }],
      },
    });
    expect(early.statusCode).toBe(422);
    expect(early.json().code).toBe(JOB_ERRORS.notKept);
    await api.inject({
      method: "PUT",
      url: `${url}/facts`,
      headers: headers(),
      payload: { facts: [{ id: fact.id, kept: true, fact: fact.fact }] },
    });
    const note = (
      await api.inject({
        method: "POST",
        url: `${url}/notes`,
        headers: headers(),
        payload: { fact: "<b>Ask</b> about the payments team." },
      })
    ).json() as CompanyResponse;
    const mine = note.facts.at(-1);
    if (!mine) throw new Error("missing note");
    const preview = (
      await api.inject({
        method: "GET",
        url: `${url}/cards`,
        headers: headers(),
      })
    ).json() as CompanyCardsResponse;
    expect(preview).toMatchObject({
      company: "Larkspur Payments",
      interviewOn: "2027-01-12",
    });
    expect(preview.cards.map((card) => [card.question, card.added])).toEqual([
      ["When was it founded?", false],
      [null, false],
    ]);
    const empty = await api.inject({
      method: "PUT",
      url: `${url}/cards`,
      headers: headers(),
      payload: {
        cards: [{ id: mine.id, question: "   ", answer: mine.fact }],
      },
    });
    expect(empty.statusCode).toBe(422);
    const added = await api.inject({
      method: "PUT",
      url: `${url}/cards`,
      headers: headers(),
      payload: {
        cards: [
          { id: fact.id, question: "When was it founded?", answer: fact.fact },
          {
            id: mine.id,
            question: "What should you ask about?",
            answer: mine.fact,
          },
        ],
      },
    });
    expect(added.statusCode).toBe(200);
    expect(
      (added.json() as CompanyCardsResponse).cards.every((card) => card.added),
    ).toBe(true);

    // Another learner can't see, add, or remove them
    for (const [method, path] of [
      ["GET", `${url}/cards`],
      ["PUT", `${url}/cards`],
      ["DELETE", `${url}/cards/${fact.id}`],
    ] as const) {
      const res = await api.inject({
        method,
        url: path,
        headers: headers("session=other"),
        ...(method === "PUT"
          ? {
              payload: {
                cards: [{ id: fact.id, question: "Q?", answer: "A." }],
              },
            }
          : {}),
      });
      expect(res.statusCode, `${method} ${path}`).toBe(404);
    }

    const sitting = async (query = "?company=true", cookie = "session=good") =>
      (
        await api.inject({
          method: "GET",
          url: `/v1/recall/session${query}`,
          headers: headers(cookie),
        })
      ).json() as RecallSessionResponse;
    const served = (await sitting()).cards.filter(
      (card) => card.trackId === COMPANY_TRACK,
    );
    expect(served.map((card) => card.company)).toEqual([
      {
        company: "Larkspur Payments",
        question: "When was it founded?",
        answer: "It was founded in 2014.",
        url: "https://larkspur.example/about",
        foundOn: "2026-12-23",
      },
      {
        company: "Larkspur Payments",
        question: "What should you ask about?",
        answer: "<b>Ask</b> about the payments team.",
        url: null,
        foundOn: null,
      },
    ]);
    // Today lists them under the company, so Home offers Start recall
    const today = (
      await api.inject({ method: "GET", url: "/v1/today", headers: headers() })
    ).json() as TodayResponse;
    expect(
      [...today.top, ...today.more].filter((item) => item.kind === "company"),
    ).toEqual([
      {
        kind: "company",
        jobId: body.id,
        company: "Larkspur Payments",
        due: 0,
        offered: 2,
      },
    ]);
    // A client that doesn't ask, such as an older phone build, never gets a card it can't show
    expect(
      (await sitting("")).cards.some((card) => card.trackId === COMPANY_TRACK),
    ).toBe(false);
    expect((await sitting("?company=true", "session=other")).cards.length).toBe(
      0,
    );

    const review = (cardVersion: number) =>
      api.inject({
        method: "POST",
        url: "/v1/recall/reviews",
        headers: headers(),
        payload: {
          id: randomUUID(),
          trackId: COMPANY_TRACK,
          chapterId: body.id,
          cardId: fact.id,
          cardVersion,
          rating: "good",
          answeredAt: NOW.toISOString(),
        },
      });
    expect((await review(2)).statusCode).toBe(404);
    const rated = await review(1);
    expect(rated.statusCode).toBe(200);
    const undone = await api.inject({
      method: "POST",
      url: `/v1/recall/reviews/${rated.json().id}/undo`,
      headers: headers(),
    });
    expect(undone.statusCode).toBe(200);
    expect((await review(1)).statusCode).toBe(200);

    // Progress counts lesson answers only
    const progress = await api.inject({
      method: "GET",
      url: "/v1/progress",
      headers: headers(),
    });
    expect(progress.statusCode).toBe(200);
    expect(JSON.stringify(progress.json().recall)).not.toContain(fact.id);

    // New words raise the version, and the schedule stays
    await api.inject({
      method: "PUT",
      url: `${url}/cards`,
      headers: headers(),
      payload: {
        cards: [
          {
            id: fact.id,
            question: "What year was it founded?",
            answer: fact.fact,
          },
        ],
      },
    });
    expect((await review(2)).statusCode).toBe(200);

    const removed = await api.inject({
      method: "DELETE",
      url: `${url}/cards/${mine.id}`,
      headers: headers(),
    });
    expect(removed.statusCode).toBe(204);
    const keys = async () =>
      (await stores.recall.cards(userId))
        .filter((card) => card.trackId === COMPANY_TRACK)
        .map((card) => card.cardId);
    expect(await keys()).toEqual([fact.id]);

    // After the interview day they stop coming up
    clock = new Date("2027-01-14T15:00:00Z");
    expect(
      (await sitting()).cards.some((card) => card.trackId === COMPANY_TRACK),
    ).toBe(false);
    clock = NOW;

    const deleted = await api.inject({
      method: "DELETE",
      url: `/v1/jobs/${body.id}`,
      headers: headers(),
    });
    expect(deleted.statusCode).toBe(204);
    expect(await keys()).toEqual([]);
  });

  it("says why a company can't be looked up, and shows a failed look-up", async () => {
    const cases: [AiStatus, number, string][] = [
      ["off", 403, JOB_ERRORS.aiOff],
      ["not_allowed", 403, JOB_ERRORS.aiNotAllowed],
      ["cap_reached", 409, JOB_ERRORS.aiCapReached],
    ];
    const sessions = await learner();
    const { ai: ready, lookups, replies } = fakeAi();
    const owner = await start({
      jobs: store,
      requests,
      company,
      stores,
      ai: ready,
      sessions,
    });
    const { body } = await create(owner);
    await owner.close();
    const url = `/v1/jobs/${body.id}/company`;
    for (const [status, code, error] of cases) {
      const api = await start({
        jobs: store,
        requests,
        company,
        ai: fakeAi(status).ai,
        sessions,
      });
      const res = await api.inject({
        method: "POST",
        url,
        headers: headers(),
        payload: { website: "https://larkspur.example" },
      });
      expect(res.statusCode).toBe(code);
      expect(res.json().code).toBe(error);
      await api.close();
    }
    const api = await start({
      jobs: store,
      requests,
      company,
      stores,
      ai: ready,
      sessions,
    });
    const none = await api.inject({ method: "GET", url, headers: headers() });
    expect(none.json().status).toBe("none");
    await api.inject({
      method: "POST",
      url,
      headers: headers(),
      payload: { website: "https://larkspur.example" },
    });
    replies.set(lookups[0]?.requestId ?? "", {
      outcome: "refused",
      final: true,
      result: null,
    });
    const failed = await api.inject({ method: "GET", url, headers: headers() });
    expect(failed.json()).toMatchObject({ status: "failed", facts: [] });
    for (const payload of [
      { website: "http://larkspur.example" },
      { website: "https://larkspur.example", extra: 1 },
      { website: `https://${"a".repeat(300)}.example` },
    ]) {
      const res = await api.inject({
        method: "POST",
        url,
        headers: headers(),
        payload,
      });
      expect(res.statusCode).toBe(400);
    }
  });

  it("deletes a job and its queued text", async () => {
    const { ai, sent, lookups, forgotten } = fakeAi();
    const api = await start({
      jobs: store,
      requests,
      company,
      ai,
      sessions: await learner(),
    });
    const { body } = await create(api);
    await api.inject({
      method: "POST",
      url: `/v1/jobs/${body.id}/company`,
      headers: headers(),
      payload: { website: "https://larkspur.example" },
    });
    const res = await api.inject({
      method: "DELETE",
      url: `/v1/jobs/${body.id}`,
      headers: headers(),
    });
    expect(res.statusCode).toBe(204);
    expect(forgotten).toContain(sent[0]?.requestId);
    expect(forgotten).toContain(lookups[0]?.requestId);
    const after = await api.inject({
      method: "GET",
      url: `/v1/jobs/${body.id}`,
      headers: headers(),
    });
    expect(after.statusCode).toBe(404);
  });

  it("keeps HTML in a posting as plain text", async () => {
    const { ai, sent } = fakeAi();
    const api = await start({
      jobs: store,
      requests,
      ai,
      sessions: await learner(),
    });
    for (const attack of HTML_ATTACKS) {
      const { res } = await create(
        api,
        newJob({ title: attack, posting: attack }),
      );
      expect(res.statusCode).toBe(201);
      expect(res.json().title).toBe(attack.trim());
      expect(res.headers["content-type"]).toContain("application/json");
    }
    expect(sent.length).toBe(HTML_ATTACKS.length);
  });

  it("limits how many postings one learner can send in a minute", async () => {
    const { ai } = fakeAi();
    const api = await start({
      jobs: store,
      requests,
      ai,
      sessions: await learner(),
    });
    const codes: number[] = [];
    for (let i = 0; i <= JOB_LIMITS.postings; i++) {
      codes.push((await create(api)).res.statusCode);
    }
    expect(codes.at(-1)).toBe(429);
  });
});
