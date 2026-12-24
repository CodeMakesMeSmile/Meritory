import { randomUUID } from "node:crypto";
import type { PgBoss } from "pg-boss";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBoss } from "../mail/mail-queue.ts";
import type { AiLedger } from "./ai-ledger.ts";
import { AI_QUEUE, createAiService, setUpAiQueues } from "./ai-queue.ts";

const url = process.env.TEST_DATABASE_URL;

const OWNER = { id: randomUUID(), email: "rowan@meritory.test" };
const OTHER = { id: randomUUID(), email: "sam@meritory.test" };

function service(options: { owner?: string | null; spent?: number } = {}) {
  const sent: { name: string; data: object; options: object }[] = [];
  const boss = {
    send: async (name: string, data: object, opts: object) => {
      sent.push({ name, data, options: opts });
      return "id";
    },
  } as unknown as PgBoss;
  const ledger = {
    spentSince: async () => options.spent ?? 0,
  } as unknown as AiLedger;
  const ai = createAiService({
    boss,
    ledger,
    settings: {
      ownerEmail: options.owner === undefined ? OWNER.email : options.owner,
      monthlyCapMicroUsd: 1_000_000,
    },
    now: () => new Date("2026-12-23T12:00:00Z"),
  });
  return { ai, sent };
}

const request = () => ({
  requestId: randomUUID(),
  promptVersion: "p1",
  rubricVersion: "r1",
  submission: "An answer",
});

describe("AI access", () => {
  it("queues the owner's job under its request id", async () => {
    const { ai, sent } = service();
    const req = request();
    expect(await ai.requestFeedback(OWNER, req)).toEqual({
      status: "ready",
      jobId: req.requestId,
    });
    expect(sent).toEqual([
      {
        name: AI_QUEUE,
        data: { kind: "feedback", userId: OWNER.id, request: req },
        options: { id: req.requestId },
      },
    ]);
  });

  it("turns another account away without queuing anything", async () => {
    const { ai, sent } = service();
    expect(await ai.status(OTHER)).toBe("not_allowed");
    expect(await ai.requestFeedback(OTHER, request())).toEqual({
      status: "not_allowed",
      jobId: null,
    });
    expect(sent).toHaveLength(0);
  });

  it("says the cap is reached and queues nothing", async () => {
    const { ai, sent } = service({ spent: 1_000_000 });
    expect(await ai.requestFeedback(OWNER, request())).toMatchObject({
      status: "cap_reached",
    });
    expect(sent).toHaveLength(0);
  });

  it("is off for everyone when no owner is set", async () => {
    const { ai, sent } = service({ owner: null });
    expect(await ai.status(OWNER)).toBe("off");
    await ai.requestFeedback(OWNER, request());
    expect(sent).toHaveLength(0);
  });
});

describe.skipIf(!url)("forgetting a job against Postgres", () => {
  const sql = postgres(url ?? "", { max: 1, onnotice: () => {} });
  const boss = createBoss({ url: url ?? "", worker: false, onError: () => {} });
  // Its own queues, so a running dev worker never takes these jobs
  const id = randomUUID().slice(0, 8);
  const names = { queue: `ai_test_${id}`, deadLetter: `ai_test_dead_${id}` };
  const forgotten: string[] = [];
  const ai = createAiService({
    boss,
    ledger: {
      spentSince: async () => 0,
      forget: async (jobId: string) => {
        forgotten.push(jobId);
      },
    } as unknown as AiLedger,
    settings: { ownerEmail: OWNER.email, monthlyCapMicroUsd: 1_000_000 },
    now: () => new Date("2026-12-23T12:00:00Z"),
    names,
  });

  beforeAll(async () => {
    await boss.start();
    await setUpAiQueues(boss, names);
    // A single try, so one failure makes the dead-letter copy
    await boss.updateQueue(names.queue, { retryLimit: 0 });
  });

  afterAll(async () => {
    await boss.deleteQueue(names.queue);
    await boss.deleteQueue(names.deadLetter);
    await boss.stop({ graceful: false });
    await sql.end();
  });

  const rows = (name: string) => sql<{ id: string; data: string }[]>`
    select id, data::text as data from pgboss.job where name = ${name}`;

  const posting = (text: string) => ({
    requestId: randomUUID(),
    posting: text,
    skills: [],
  });

  it("removes a waiting job and its reply", async () => {
    const req = posting("Looking for someone who knows queues");
    await ai.requestRequirements(OWNER, req);
    expect(await rows(names.queue)).toHaveLength(1);
    await ai.forget(req.requestId);
    expect(await rows(names.queue)).toEqual([]);
    expect(forgotten).toContain(req.requestId);
  });

  it("removes a job that gave up, and leaves other people's alone", async () => {
    const mine = posting("A posting the learner then deleted");
    const other = posting("Somebody else's posting");
    await ai.requestRequirements(OWNER, mine);
    await ai.requestRequirements(OWNER, other);
    await boss.fail(names.queue, mine.requestId);
    await boss.fail(names.queue, other.requestId);
    const dead = await rows(names.deadLetter);
    expect(dead).toHaveLength(2);
    // The copies have ids of their own, so the request id is all that links them
    expect(dead.map((row) => row.id)).not.toContain(mine.requestId);

    await ai.forget(mine.requestId);
    const left = [
      ...(await rows(names.queue)),
      ...(await rows(names.deadLetter)),
    ];
    expect(left.map((row) => row.data).join()).not.toContain(mine.posting);
    expect(await rows(names.deadLetter)).toEqual([
      expect.objectContaining({ data: expect.stringContaining(other.posting) }),
    ]);
  });
});
