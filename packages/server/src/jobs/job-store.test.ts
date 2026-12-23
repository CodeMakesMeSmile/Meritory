import { randomUUID } from "node:crypto";
import { HTML_ATTACKS, SQL_ATTACKS } from "@meritory/security-testing";
import { count, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import { jobRequirements, users as usersTable } from "../db/schema.ts";
import { createRecallStore } from "../recall/recall-store.ts";
import { testUsers } from "../testing.ts";
import { createJobStore, type StoredRequirement } from "./job-store.ts";

const url = process.env.TEST_DATABASE_URL;
const AT = new Date("2026-12-23T15:00:00Z");

const API: StoredRequirement = {
  quote: "Design REST APIs",
  required: true,
  skill: { trackId: "design", chapterId: "apis", skillId: "api-design" },
  added: false,
};
const KOTLIN: StoredRequirement = {
  quote: "Kotlin services on the JVM",
  required: false,
  skill: null,
  added: false,
};

describe.skipIf(!url)("job store against Postgres", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const store = createJobStore(db);
  const users = testUsers(db);

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  async function newJob(userId: string, posting = "Design REST APIs") {
    const id = randomUUID();
    const requestId = randomUUID();
    await store.create({
      id,
      userId,
      title: "Backend Developer",
      company: "Larkspur Payments",
      interviewOn: "2027-01-12",
      posting,
      requestId,
      at: AT,
    });
    return { id, requestId };
  }

  it("stores a retried save once, and won't let another account take its id", async () => {
    const owner = await users.create();
    const other = await users.create();
    const { id, requestId } = await newJob(owner);
    const again = {
      id,
      userId: owner,
      title: "x",
      company: "y",
      interviewOn: null,
      posting: "z",
      requestId,
      at: AT,
    };
    expect(await store.create(again)).toBe("exists");
    expect(await store.create({ ...again, userId: other })).toBe("taken");
    expect((await store.get(owner, id))?.title).toBe("Backend Developer");
  });

  it("copies a finished read once, even when asked twice", async () => {
    const userId = await users.create();
    const { id, requestId } = await newJob(userId);
    const [first, second] = await Promise.all([
      store.settleRead(id, requestId, [API, KOTLIN]),
      store.settleRead(id, requestId, [API, KOTLIN]),
    ]);
    expect([first, second].filter(Boolean)).toHaveLength(1);
    expect(await store.requirements(id)).toEqual([API, KOTLIN]);
    expect((await store.get(userId, id))?.status).toBe("checking");
    const [listed] = await store.list(userId);
    expect(listed).toMatchObject({ total: 2, covered: 1 });
  });

  it("ignores a reply from a read that was replaced", async () => {
    const userId = await users.create();
    const { id, requestId } = await newJob(userId);
    expect(await store.settleRead(id, requestId, null)).toBe(true);
    const next = randomUUID();
    expect(await store.restartRead(userId, id, next, AT)).toBe(true);
    expect(await store.settleRead(id, requestId, [API])).toBe(false);
    expect(await store.settleRead(id, next, [API])).toBe(true);
  });

  it("makes the first confirmed job active, and only one at a time", async () => {
    const userId = await users.create();
    const one = await newJob(userId);
    const two = await newJob(userId);
    await store.settleRead(one.id, one.requestId, [API]);
    await store.settleRead(two.id, two.requestId, [KOTLIN]);
    expect(await store.confirm(userId, one.id, [API], AT)).toBe(true);
    expect(await store.confirm(userId, two.id, [KOTLIN], AT)).toBe(true);
    let listed = await store.list(userId);
    expect(listed.filter((job) => job.active).map((job) => job.id)).toEqual([
      one.id,
    ]);
    expect(await store.activate(userId, two.id)).toBe(true);
    listed = await store.list(userId);
    expect(listed.filter((job) => job.active).map((job) => job.id)).toEqual([
      two.id,
    ]);
  });

  it("names the active job and its date as the one recall uses", async () => {
    const userId = await users.create();
    const { id, requestId } = await newJob(userId);
    expect(await store.active(userId)).toBeNull();
    await store.settleRead(id, requestId, [API]);
    await store.confirm(userId, id, [API], AT);
    expect((await store.active(userId))?.id).toBe(id);

    const recall = createRecallStore(db);
    expect((await recall.settings(userId)).interviewDate).toBe("2027-01-12");
    expect(await store.setInterviewDate(userId, id, "2027-02-01")).toBe(true);
    const settings = await recall.settings(userId);
    expect(settings.interviewDate).toBe("2027-02-01");
    expect(settings.interviewJob).toEqual({
      id,
      title: "Backend Developer",
      company: "Larkspur Payments",
    });

    // With no date on the job, the date set in Settings comes back
    await recall.saveSettings(userId, { interviewDate: "2027-03-01" });
    await store.setInterviewDate(userId, id, null);
    const own = await recall.settings(userId);
    expect(own.interviewDate).toBe("2027-03-01");
    expect(own.interviewJob).toBeUndefined();
    await store.remove(userId, id);
    expect((await recall.settings(userId)).interviewDate).toBe("2027-03-01");
  });

  it("won't confirm or activate a job that's still being read", async () => {
    const userId = await users.create();
    const { id } = await newJob(userId);
    expect(await store.confirm(userId, id, [API], AT)).toBe(false);
    expect(await store.activate(userId, id)).toBe(false);
  });

  it("keeps each learner to their own jobs", async () => {
    const owner = await users.create();
    const other = await users.create();
    const { id, requestId } = await newJob(owner);
    await store.settleRead(id, requestId, [API]);
    expect(await store.get(other, id)).toBeNull();
    expect(await store.confirm(other, id, [], AT)).toBe(false);
    expect(await store.activate(other, id)).toBe(false);
    expect(await store.remove(other, id)).toBeNull();
    expect(await store.setInterviewDate(other, id, null)).toBe(false);
    expect(await store.list(other)).toEqual([]);
  });

  it("deletes a job's requirements with it, and its jobs with the account", async () => {
    const userId = await users.create();
    const one = await newJob(userId);
    await store.settleRead(one.id, one.requestId, [API]);
    expect(await store.remove(userId, one.id)).toEqual({
      requestId: one.requestId,
    });
    const [left] = await db
      .select({ n: count() })
      .from(jobRequirements)
      .where(eq(jobRequirements.jobId, one.id));
    expect(left?.n).toBe(0);

    const two = await newJob(userId);
    await db.delete(usersTable).where(eq(usersTable.id, userId));
    expect(await store.list(userId)).toEqual([]);
    expect(await store.get(userId, two.id)).toBeNull();
  });

  it("stores attack strings as plain text", async () => {
    const userId = await users.create();
    for (const attack of [...HTML_ATTACKS, ...SQL_ATTACKS]) {
      const { id, requestId } = await newJob(userId, attack);
      const quoted = { ...KOTLIN, quote: attack };
      await store.settleRead(id, requestId, [quoted]);
      expect((await store.get(userId, id))?.posting).toBe(attack);
      expect(await store.requirements(id)).toEqual([quoted]);
    }
  });
});
