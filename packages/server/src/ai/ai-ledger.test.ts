import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import { aiCalls } from "../db/schema.ts";
import { testUsers } from "../testing.ts";
import { type AiCallRow, createAiLedger } from "./ai-ledger.ts";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("AI ledger against Postgres", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const ledger = createAiLedger(db);
  const users = testUsers(db);
  const jobs: string[] = [];

  afterAll(async () => {
    if (jobs.length > 0)
      await db.delete(aiCalls).where(inArray(aiCalls.jobId, jobs));
    await users.removeAll();
    await database.close();
  });

  const row = (userId: string, over: Partial<AiCallRow> = {}): AiCallRow => {
    const jobId = over.jobId ?? randomUUID();
    jobs.push(jobId);
    return {
      jobId,
      attempt: 1,
      userId,
      kind: "feedback",
      outcome: "done",
      model: "claude-haiku-5-5",
      inputTokens: 100,
      outputTokens: 20,
      costMicroUsd: 20,
      ...over,
    };
  };

  it("adds up spend since a moment and counts a repeated try once", async () => {
    const userId = await users.create();
    const start = new Date(Date.now() - 1000);
    const before = await ledger.spentSince(start);
    const first = row(userId, { outcome: "timed_out", costMicroUsd: 7 });
    await ledger.record(first);
    await ledger.record(first);
    await ledger.record(
      row(userId, { jobId: first.jobId, attempt: 2, costMicroUsd: 30 }),
    );
    expect((await ledger.spentSince(start)) - before).toBe(37);
    expect(await ledger.finished(first.jobId)).toBe(true);
  });

  it("knows a job with only failed tries isn't done", async () => {
    const userId = await users.create();
    const failed = row(userId, { outcome: "refused" });
    await ledger.record(failed);
    expect(await ledger.finished(failed.jobId)).toBe(false);
  });

  it("shows a job's reply only to its own account", async () => {
    const owner = await users.create();
    const other = await users.create();
    const done = row(owner, { result: { summary: "Clear." }, final: true });
    await ledger.record(done);
    expect(await ledger.latest(done.jobId, owner)).toEqual({
      outcome: "done",
      result: { summary: "Clear." },
      final: true,
    });
    expect(await ledger.latest(done.jobId, other)).toBeNull();
  });

  it("drops a reply it's told to forget, and keeps its cost", async () => {
    const owner = await users.create();
    const done = row(owner, { result: { summary: "Private." }, final: true });
    await ledger.record(done);
    await ledger.forget(done.jobId);
    expect(await ledger.latest(done.jobId, owner)).toMatchObject({
      outcome: "done",
      result: null,
    });
    expect(await ledger.finished(done.jobId)).toBe(true);
  });
});
