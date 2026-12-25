import { randomUUID } from "node:crypto";
import { SQL_ATTACKS } from "@meritory/security-testing";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import { users as usersTable } from "../db/schema.ts";
import { testUsers } from "../testing.ts";
import { createJobStore, type StoredRequirement } from "./job-store.ts";
import {
  createSkillRequestStore,
  dropUnlinkedRequests,
  requestKey,
  requestName,
} from "./skill-request-store.ts";

const url = process.env.TEST_DATABASE_URL;
const AT = new Date("2026-12-23T15:00:00Z");
const TODAY = "2026-12-23";
const SKILL = { trackId: "design", chapterId: "apis", skillId: "api-design" };

describe("request names", () => {
  it("folds case, spacing, punctuation, and optional words", () => {
    expect(requestKey("Kotlin services on the JVM, a plus")).toBe(
      "kotlin services on the jvm",
    );
    expect(requestKey("  KOTLIN   services on the JVM (nice to have)")).toBe(
      "kotlin services on the jvm",
    );
    expect(requestKey("C# and C++")).toBe("c# and c++");
  });

  it("cuts a long line at a word", () => {
    const name = requestName(`${"Build event pipelines ".repeat(10)}end`);
    expect(name.length).toBeLessThanOrEqual(120);
    expect(name.endsWith(" ")).toBe(false);
  });
});

describe.skipIf(!url)("skill request store against Postgres", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const jobs = createJobStore(db);
  const store = createSkillRequestStore(db);
  const users = testUsers(db);

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  /** A confirmed job with one covered line and the given uncovered ones */
  async function confirmedJob(
    userId: string,
    open: string[],
    interviewOn: string | null = "2027-01-12",
  ) {
    const id = randomUUID();
    const requestId = randomUUID();
    await jobs.create({
      id,
      userId,
      title: "Backend Developer",
      company: "Larkspur Payments",
      interviewOn,
      posting: "posting",
      requestId,
      at: AT,
    });
    const match: StoredRequirement[] = [
      { quote: "Design REST APIs", required: true, skill: SKILL, added: false },
      ...open.map((quote) => ({
        quote,
        required: true,
        skill: null,
        added: false,
      })),
    ];
    await jobs.settleRead(id, requestId, match);
    await jobs.confirm(userId, id, match, AT);
    return id;
  }

  const mine = async (name: string) =>
    (await store.list(TODAY)).filter((item) =>
      item.name.toLowerCase().includes(name.toLowerCase()),
    );

  it("counts each person once and each posting once", async () => {
    const tag = randomUUID().slice(0, 8);
    const line = `Kotlin services ${tag}`;
    const first = await users.create();
    const second = await users.create();
    const one = await confirmedJob(first, [line], "2027-02-01");
    const two = await confirmedJob(first, [`${line}, a plus`], "2027-01-20");
    const three = await confirmedJob(second, [line.toUpperCase()]);
    expect(await store.request(first, one, line)).toBe("requested");
    expect(await store.request(first, one, line)).toBe("requested");
    await store.request(first, two, `${line}, a plus`);
    await store.request(second, three, line.toUpperCase());
    const [item] = await mine(tag);
    expect(item).toMatchObject({
      name: line,
      status: "requested",
      postings: 3,
      people: 2,
      soonest: "2027-01-12",
    });
    expect(await store.forJob(one)).toMatchObject([
      { quote: line, status: "requested" },
    ]);
  });

  it("refuses a covered line, a line not in the match, and another learner's job", async () => {
    const userId = await users.create();
    const other = await users.create();
    const id = await confirmedJob(userId, ["Terraform modules"]);
    expect(await store.request(userId, id, "Design REST APIs")).toBe("covered");
    expect(await store.request(userId, id, "Made-up line")).toBe("not_found");
    expect(await store.request(other, id, "Terraform modules")).toBe(
      "not_found",
    );
  });

  it("drops what a job added when the job, the line, or the account goes", async () => {
    const tag = randomUUID().slice(0, 8);
    const line = `Rust ownership ${tag}`;
    const first = await users.create();
    const second = await users.create();
    const kept = await confirmedJob(first, [line]);
    const dropped = await confirmedJob(second, [line]);
    await store.request(first, kept, line);
    await store.request(second, dropped, line);
    expect((await mine(tag))[0]).toMatchObject({ people: 2, postings: 2 });

    await jobs.remove(second, dropped);
    expect((await mine(tag))[0]).toMatchObject({ people: 1, postings: 1 });

    // Checking the match again without the line takes the request away
    await jobs.confirm(first, kept, [], AT);
    expect(await mine(tag)).toEqual([]);

    const third = await users.create();
    const job = await confirmedJob(third, [line]);
    await store.request(third, job, line);
    expect((await mine(tag))[0]?.people).toBe(1);
    await db.delete(usersTable).where(eq(usersTable.id, third));
    expect(await mine(tag)).toEqual([]);
  });

  it("keeps a request that's made while unlinked names are being removed", async () => {
    const line = `Erlang supervisors ${randomUUID().slice(0, 8)}`;
    const [first, second] = [await users.create(), await users.create()];
    const gone = await confirmedJob(first, [line]);
    const job = await confirmedJob(second, [line]);
    await store.request(first, gone, line);
    await jobs.remove(first, gone);
    // The name has no links now, so a clean-up and a new request both want it
    const [asked] = await Promise.all([
      store.request(second, job, line),
      db.transaction((tx) => dropUnlinkedRequests(tx)),
    ]);
    expect(asked).toBe("requested");
    expect(await store.forJob(job)).toMatchObject([{ quote: line }]);
  });

  it("merges two names, and hands an added skill to the lines that asked", async () => {
    const tag = randomUUID().slice(0, 8);
    const userId = await users.create();
    const other = await users.create();
    const a = await confirmedJob(userId, [`GraphQL schemas ${tag}`]);
    const b = await confirmedJob(other, [`GraphQL schema design ${tag}`]);
    await store.request(userId, a, `GraphQL schemas ${tag}`);
    await store.request(other, b, `GraphQL schema design ${tag}`);
    const [into, from] = (await mine(tag)).sort((x, y) =>
      x.name.localeCompare(y.name),
    );
    expect(await store.merge(from?.id ?? "", into?.id ?? "")).toBe(true);
    expect(await store.merge(into?.id ?? "", into?.id ?? "")).toBe(false);
    const merged = await mine(tag);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ people: 2, postings: 2 });

    const id = merged[0]?.id ?? "";
    expect(await store.setStatus(id, "added", null)).toBe(false);
    expect(await store.setStatus(id, "planned", SKILL)).toBe(false);
    expect(await store.setStatus(id, "added", SKILL)).toBe(true);
    for (const job of [a, b]) {
      const lines = await jobs.requirements(job);
      expect(lines.every((line) => line.skill !== null)).toBe(true);
    }
    expect((await mine(tag))[0]).toMatchObject({
      status: "added",
      skill: SKILL,
    });
    expect(await store.setStatus(randomUUID(), "planned", null)).toBe(false);
  });

  it("stores attack strings in a line exactly", async () => {
    const userId = await users.create();
    for (const attack of SQL_ATTACKS) {
      const line = `${attack} ${randomUUID().slice(0, 8)}`;
      const id = await confirmedJob(userId, [line]);
      expect(await store.request(userId, id, line)).toBe("requested");
      expect((await store.forJob(id))[0]?.quote).toBe(line);
    }
    expect(
      (await store.forUser(userId)).every(
        (item) => item.status === "requested",
      ),
    ).toBe(true);
  });
});
