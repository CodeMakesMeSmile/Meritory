import { randomUUID } from "node:crypto";
import { SQL_ATTACKS } from "@meritory/security-testing";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import { jobs as jobsTable } from "../db/schema.ts";
import { createRecallStore } from "../recall/recall-store.ts";
import { testUsers } from "../testing.ts";
import {
  COMPANY_TRACK,
  companyCardKey,
  createCompanyStore,
  MAX_NOTES,
} from "./company-store.ts";
import { createJobStore } from "./job-store.ts";

const url = process.env.TEST_DATABASE_URL;
const AT = new Date("2026-12-23T15:00:00Z");
const TODAY = "2026-12-23";
const SITE = "https://larkspur.example";

const found = (fact: string, fromCompany = true) => ({
  fact,
  question: `What about ${fact}?`,
  quote: `${fact} said the page.`,
  url: fromCompany ? `${SITE}/about` : "https://news.example/larkspur",
  fromCompany,
});

describe.skipIf(!url)("company store against Postgres", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const jobs = createJobStore(db);
  const store = createCompanyStore(db);
  const recall = createRecallStore(db);
  const users = testUsers(db);

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  async function job(userId: string) {
    const id = randomUUID();
    await jobs.create({
      id,
      userId,
      title: "Backend Developer",
      company: "Larkspur Payments",
      interviewOn: null,
      posting: "posting",
      requestId: randomUUID(),
      at: AT,
    });
    return id;
  }

  async function looked(
    userId: string,
    jobId: string,
    facts: ReturnType<typeof found>[],
  ) {
    const requestId = randomUUID();
    await store.startLookup(userId, jobId, SITE, requestId, AT);
    await store.settleLookup(jobId, requestId, facts, TODAY);
    return requestId;
  }

  it("keeps found facts unticked, with their source and the day found", async () => {
    const userId = await users.create();
    const jobId = await job(userId);
    const requestId = randomUUID();
    expect(await store.startLookup(userId, jobId, SITE, requestId, AT)).toBe(
      true,
    );
    expect((await store.lookup(jobId))?.status).toBe("looking");
    expect(
      await store.settleLookup(
        jobId,
        requestId,
        [found("Founded in 2014."), found("Third round is design.", false)],
        TODAY,
      ),
    ).toBe(true);
    expect((await store.lookup(jobId))?.status).toBe("found");
    const facts = await store.facts(jobId);
    expect(
      facts.map((item) => [
        item.fact,
        item.kept,
        item.fromCompany,
        item.foundOn,
      ]),
    ).toEqual([
      ["Founded in 2014.", false, true, TODAY],
      ["Third round is design.", false, false, TODAY],
    ]);
    // A stale look-up can't settle again
    expect(await store.settleLookup(jobId, requestId, [], TODAY)).toBe(false);
  });

  it("marks a failed look-up, and only the current one counts", async () => {
    const userId = await users.create();
    const jobId = await job(userId);
    const first = randomUUID();
    const second = randomUUID();
    await store.startLookup(userId, jobId, SITE, first, AT);
    await store.startLookup(userId, jobId, SITE, second, AT);
    expect(await store.settleLookup(jobId, first, [found("Old.")], TODAY)).toBe(
      false,
    );
    expect(await store.settleLookup(jobId, second, null, TODAY)).toBe(true);
    expect((await store.lookup(jobId))?.status).toBe("failed");
    expect(await store.facts(jobId)).toEqual([]);
  });

  it("looks up only the learner's own job", async () => {
    const owner = await users.create();
    const other = await users.create();
    const jobId = await job(owner);
    expect(await store.startLookup(other, jobId, SITE, randomUUID(), AT)).toBe(
      false,
    );
    expect(await store.lookup(jobId)).toBeNull();
  });

  it("saves ticks and edits, marks an edited found fact, and refuses another learner", async () => {
    const owner = await users.create();
    const other = await users.create();
    const jobId = await job(owner);
    await looked(owner, jobId, [
      found("Founded in 2014."),
      found("Uses Kotlin."),
    ]);
    const [first, second] = await store.facts(jobId);
    if (!first || !second) throw new Error("missing facts");
    expect(
      await store.save(other, jobId, [
        { id: first.id, kept: true, fact: first.fact },
      ]),
    ).toBe(false);
    expect(
      await store.save(owner, jobId, [
        { id: first.id, kept: true, fact: first.fact },
        { id: second.id, kept: true, fact: "Uses Kotlin on the JVM." },
      ]),
    ).toBe(true);
    const saved = await store.facts(jobId);
    expect(saved.map((item) => [item.fact, item.kept, item.edited])).toEqual([
      ["Founded in 2014.", true, false],
      ["Uses Kotlin on the JVM.", true, true],
    ]);
    // A fact from another job can't be changed through this one
    const otherJob = await job(owner);
    expect(
      await store.save(owner, otherJob, [
        { id: first.id, kept: false, fact: "x" },
      ]),
    ).toBe(false);
  });

  it("keeps ticked facts and notes through a new look-up, and drops repeats", async () => {
    const userId = await users.create();
    const jobId = await job(userId);
    await looked(userId, jobId, [
      found("Founded in 2014."),
      found("Uses Kotlin."),
    ]);
    const [first] = await store.facts(jobId);
    if (!first) throw new Error("missing fact");
    await store.save(userId, jobId, [
      { id: first.id, kept: true, fact: first.fact },
    ]);
    const note = await store.addNote(userId, jobId, "  My recruiter is Sam. ");
    expect(note).toMatchObject({
      fact: "My recruiter is Sam.",
      mine: true,
      kept: true,
      url: null,
    });
    await looked(userId, jobId, [
      found("founded in 2014."),
      found("Moved to PostgreSQL."),
    ]);
    expect((await store.facts(jobId)).map((item) => item.fact)).toEqual([
      "Founded in 2014.",
      "My recruiter is Sam.",
      "Moved to PostgreSQL.",
    ]);
  });

  it("drops a fact, caps notes, and stores attack strings as text", async () => {
    const owner = await users.create();
    const other = await users.create();
    const jobId = await job(owner);
    for (const attack of SQL_ATTACKS) {
      expect(await store.addNote(owner, jobId, attack)).toMatchObject({
        fact: attack.trim(),
      });
    }
    const facts = await store.facts(jobId);
    const [first] = facts;
    if (!first) throw new Error("missing note");
    expect(await store.drop(other, jobId, first.id)).toBe(false);
    expect(await store.drop(owner, jobId, first.id)).toBe(true);
    expect(await store.addNote(other, jobId, "x")).toBe("not_found");
    for (let i = facts.length - 1; i < MAX_NOTES; i++) {
      await store.addNote(owner, jobId, `Note ${i}`);
    }
    expect(await store.addNote(owner, jobId, "One too many")).toBe("full");
  });

  it("makes kept facts cards, raises the version when the words change, and serves them until the interview", async () => {
    const owner = await users.create();
    const other = await users.create();
    const jobId = await job(owner);
    await looked(owner, jobId, [
      found("Founded in 2014."),
      found("Uses Kotlin."),
    ]);
    const [first, second] = await store.facts(jobId);
    if (!first || !second) throw new Error("missing facts");
    // Nothing found becomes a card until it's kept
    expect(
      await store.saveCards(owner, jobId, [
        { id: first.id, question: "When?", answer: first.fact },
      ]),
    ).toBe("not_kept");
    await store.save(owner, jobId, [
      { id: first.id, kept: true, fact: first.fact },
      { id: second.id, kept: true, fact: second.fact },
    ]);
    expect(
      (await store.cards(jobId)).map((card) => [card.question, card.added]),
    ).toEqual([
      ["What about Founded in 2014.?", false],
      ["What about Uses Kotlin.?", false],
    ]);
    expect(
      await store.saveCards(other, jobId, [
        { id: first.id, question: "When?", answer: first.fact },
      ]),
    ).toBe("not_found");
    expect(
      await store.saveCards(owner, jobId, [
        { id: first.id, question: "When was it founded?", answer: first.fact },
      ]),
    ).toEqual([{ id: first.id, version: 1 }]);
    // The same words keep the version, and new words raise it
    expect(
      await store.saveCards(owner, jobId, [
        { id: first.id, question: "When was it founded?", answer: first.fact },
      ]),
    ).toEqual([{ id: first.id, version: 1 }]);
    expect(
      await store.saveCards(owner, jobId, [
        {
          id: first.id,
          question: "What year was it founded?",
          answer: first.fact,
        },
      ]),
    ).toEqual([{ id: first.id, version: 2 }]);
    const live = await store.liveCards(owner, TODAY);
    expect(live.get(companyCardKey(jobId, first.id))).toMatchObject({
      company: "Larkspur Payments",
      question: "What year was it founded?",
      answer: "Founded in 2014.",
      version: 2,
      foundOn: TODAY,
    });
    expect((await store.liveCards(other, TODAY)).size).toBe(0);
    await db
      .update(jobsTable)
      .set({ interviewOn: "2026-12-22" })
      .where(eq(jobsTable.id, jobId));
    expect((await store.liveCards(owner, TODAY)).size).toBe(0);
    await db
      .update(jobsTable)
      .set({ interviewOn: TODAY })
      .where(eq(jobsTable.id, jobId));
    expect((await store.liveCards(owner, TODAY)).size).toBe(1);
  });

  it("takes a card out of recall when it's removed, unticked, dropped, or its job goes", async () => {
    const userId = await users.create();
    const jobId = await job(userId);
    await looked(userId, jobId, [found("A."), found("B."), found("C.")]);
    const facts = await store.facts(jobId);
    await store.save(
      userId,
      jobId,
      facts.map((fact) => ({ id: fact.id, kept: true, fact: fact.fact })),
    );
    const added = await store.saveCards(
      userId,
      jobId,
      facts.map((fact) => ({ id: fact.id, question: "Q?", answer: fact.fact })),
    );
    if (!Array.isArray(added)) throw new Error("not added");
    await recall.start(
      userId,
      { trackId: COMPANY_TRACK, chapterId: jobId, cards: added },
      AT,
    );
    const inRecall = async () =>
      (await recall.cards(userId)).map((card) => card.cardId).sort();
    expect(await inRecall()).toEqual(facts.map((fact) => fact.id).sort());
    const [a, b, c] = facts;
    if (!a || !b || !c) throw new Error("missing facts");
    expect(await store.removeCard(userId, jobId, a.id)).toBe(true);
    await store.save(userId, jobId, [{ id: b.id, kept: false, fact: b.fact }]);
    expect(await inRecall()).toEqual([c.id]);
    expect(
      (await store.cards(jobId)).map((card) => [card.id, card.added]),
    ).toEqual([
      [a.id, false],
      [c.id, true],
    ]);
    await store.removeJobCards(userId, jobId);
    expect(await inRecall()).toEqual([]);
  });

  it("goes with its job", async () => {
    const userId = await users.create();
    const jobId = await job(userId);
    await looked(userId, jobId, [found("Founded in 2014.")]);
    await jobs.remove(userId, jobId);
    expect(await store.lookup(jobId)).toBeNull();
    expect(await store.facts(jobId)).toEqual([]);
  });
});
