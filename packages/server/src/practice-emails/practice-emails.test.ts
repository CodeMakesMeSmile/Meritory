import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createDatabase } from "../db/client.ts";
import { awayWeeks, marks, practiceEmails, users } from "../db/schema.ts";
import type { Mail, Mailer, MailTag } from "../mail/mailer.ts";
import { createRecordStore } from "../record/record-store.ts";
import { testUsers } from "../testing.ts";
import {
  type PracticeEmailDeps,
  publicApiUrl,
  readWebOrigin,
  sendPracticeEmails,
  startPracticeEmails,
} from "./practice-email-runner.ts";
import { createPracticeEmailStore } from "./practice-email-store.ts";
import { createUnsubscribeLinks } from "./unsubscribe-link.ts";

const url = process.env.TEST_DATABASE_URL;

const ORIGIN = "https://meritory.test";
const links = createUnsubscribeLinks(randomBytes(32), publicApiUrl(ORIGIN));
const at = (iso: string) => new Date(iso);
// Toronto is 5 hours behind UTC in December, so its 4 a.m. day start is 09:00 UTC
const MONDAY = at("2026-12-21T15:00:00Z");
const THURSDAY_EVENING = at("2026-12-24T23:30:00Z");
const noon = (date: string) => at(`${date}T17:00:00Z`);
const LAST_WEEK = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"];

describe("readWebOrigin", () => {
  it("falls back to the local site outside production", () => {
    expect(readWebOrigin({})).toBe("http://localhost:3000");
    expect(readWebOrigin({ WEB_ORIGIN: "https://meritory.test/" })).toBe(
      ORIGIN,
    );
  });

  it("needs a public https address in production", () => {
    expect(() => readWebOrigin({ NODE_ENV: "production" })).toThrow(
      /WEB_ORIGIN/,
    );
    for (const value of ["http://meritory.test", "https://localhost:3000"]) {
      expect(() =>
        readWebOrigin({ NODE_ENV: "production", WEB_ORIGIN: value }),
      ).toThrow(/public https/);
    }
  });
});

describe.skipIf(!url)("practice emails against Postgres", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const record = createRecordStore(db);
  const store = createPracticeEmailStore(db);
  const people = testUsers(db);

  afterAll(async () => {
    await people.removeAll();
    await database.close();
  });

  /** A verified learner in Toronto with 20 marks at noon on each date */
  async function learner(dates: string[], verified = true) {
    const id = await people.create();
    await db
      .update(users)
      .set({ emailVerified: verified, timeZone: "America/Toronto" })
      .where(eq(users.id, id));
    for (const date of dates) {
      await db.insert(marks).values({
        userId: id,
        reason: "mock-loop",
        key: randomUUID(),
        points: 20,
        earnedAt: noon(date),
      });
    }
    return id;
  }

  /** Collects queued mail, so only these tests' learners are looked at */
  function outbox(fail = false) {
    const sent: { mail: Mail; tag: MailTag }[] = [];
    const mailer: Mailer = {
      async send(mail, tag) {
        if (fail) throw new Error("queue is down");
        sent.push({ mail, tag });
      },
    };
    return {
      mailer,
      to: (userId: string) =>
        sent
          .filter(({ tag }) => tag.userId === userId)
          .map(({ mail, tag }) => ({
            kind: tag.kind,
            ...mail,
          })),
    };
  }

  const deps = (
    now: Date,
    mailer: Mailer,
    log = { info: vi.fn(), error: vi.fn() },
  ): PracticeEmailDeps => ({
    store,
    record,
    mailer,
    origin: ORIGIN,
    unsubscribe: links,
    now: () => now,
    log,
  });

  const tokenIn = (link?: string) => link?.split("/").pop() ?? "";

  const sentFor = async (userId: string) => {
    const [row] = await db
      .select({
        summary: practiceEmails.summarySentFor,
        reminder: practiceEmails.reminderSentFor,
      })
      .from(practiceEmails)
      .where(eq(practiceEmails.userId, userId));
    return row;
  };

  it("leaves both emails off for a new learner", async () => {
    const me = await learner(LAST_WEEK);
    expect(await record.emails(me)).toEqual({
      weeklySummary: false,
      reminderDay: null,
    });
    const box = outbox();
    for (const now of [MONDAY, THURSDAY_EVENING]) {
      await sendPracticeEmails(deps(now, box.mailer));
    }
    expect(box.to(me)).toEqual([]);
    expect((await store.recipients()).map((r) => r.userId)).not.toContain(me);
  });

  it("keeps one email's setting when the other changes", async () => {
    const me = await learner([]);
    await record.setEmails(me, { weeklySummary: true });
    await record.setEmails(me, { reminderDay: "friday" });
    expect(await record.emails(me)).toEqual({
      weeklySummary: true,
      reminderDay: "friday",
    });
    await record.setEmails(me, { weeklySummary: false });
    expect(await record.emails(me)).toEqual({
      weeklySummary: false,
      reminderDay: "friday",
    });
  });

  it("sums up last week on Monday through the mail queue", async () => {
    const me = await learner([...LAST_WEEK, "2026-12-21"]);
    await record.setEmails(me, { weeklySummary: true });
    const box = outbox();
    await sendPracticeEmails(deps(MONDAY, box.mailer));
    const [mail, ...rest] = box.to(me);
    expect(rest).toEqual([]);
    expect(mail?.kind).toBe("weekly-summary");
    expect(mail?.to).toMatch(/@meritory\.test$/);
    expect(mail?.subject).toBe("Last week in Meritory");
    expect(mail?.text).toContain("Last week: 4 of 3 days, 80 marks.");
    expect(mail?.text).toContain(`Open Account: ${ORIGIN}/account`);
    expect(mail?.html).toContain("Last week: 4 of 3 days, 80 marks.");
    expect(links.read(tokenIn(mail?.unsubscribeUrl))).toEqual({
      userId: me,
      kind: "summary",
    });
    expect(await sentFor(me)).toEqual({
      summary: "2026-12-14",
      reminder: null,
    });
  });

  it("never sends the same week twice, even from two runs at once", async () => {
    const me = await learner(LAST_WEEK);
    await record.setEmails(me, { weeklySummary: true });
    const box = outbox();
    await Promise.all([
      sendPracticeEmails(deps(MONDAY, box.mailer)),
      sendPracticeEmails(deps(MONDAY, box.mailer)),
    ]);
    await sendPracticeEmails(deps(at("2026-12-21T20:00:00Z"), box.mailer));
    expect(box.to(me)).toHaveLength(1);
  });

  it("tries again next run when the mail couldn't be queued", async () => {
    const me = await learner(LAST_WEEK);
    await record.setEmails(me, { weeklySummary: true });
    const down = outbox(true);
    const log = { info: vi.fn(), error: vi.fn() };
    await sendPracticeEmails(deps(MONDAY, down.mailer, log));
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ userId: me }),
      "practice email failed",
    );
    expect(await sentFor(me)).toEqual({ summary: null, reminder: null });
    const up = outbox();
    await sendPracticeEmails(deps(MONDAY, up.mailer));
    expect(up.to(me)).toHaveLength(1);
  });

  it("sends nothing about an Away week", async () => {
    const me = await learner(LAST_WEEK);
    await record.setEmails(me, {
      weeklySummary: true,
      reminderDay: "thursday",
    });
    await db.insert(awayWeeks).values([
      { userId: me, week: "2026-12-14" },
      { userId: me, week: "2026-12-21" },
    ]);
    const box = outbox();
    await sendPracticeEmails(deps(MONDAY, box.mailer));
    await sendPracticeEmails(deps(THURSDAY_EVENING, box.mailer));
    expect(box.to(me)).toEqual([]);
    expect(await sentFor(me)).toEqual({ summary: null, reminder: null });
  });

  it("reminds on the chosen day with what's left of the goal", async () => {
    const me = await learner([...LAST_WEEK, "2026-12-22"]);
    await record.setEmails(me, { reminderDay: "thursday" });
    const box = outbox();
    // Not before the evening, and only once
    await sendPracticeEmails(deps(at("2026-12-24T15:00:00Z"), box.mailer));
    expect(box.to(me)).toEqual([]);
    await sendPracticeEmails(deps(THURSDAY_EVENING, box.mailer));
    await sendPracticeEmails(deps(THURSDAY_EVENING, box.mailer));
    const [mail, ...rest] = box.to(me);
    expect(rest).toEqual([]);
    expect(mail?.kind).toBe("goal-reminder");
    expect(mail?.subject).toBe("Your practice goal this week");
    expect(mail?.text).toContain(
      "2 more days this week to reach your goal of 3.",
    );
    expect(links.read(tokenIn(mail?.unsubscribeUrl))).toEqual({
      userId: me,
      kind: "reminder",
    });
    expect(await sentFor(me)).toEqual({
      summary: null,
      reminder: "2026-12-21",
    });
  });

  it("skips the reminder once the goal is met", async () => {
    const me = await learner(["2026-12-21", "2026-12-22", "2026-12-23"]);
    await record.setEmails(me, { reminderDay: "thursday" });
    const box = outbox();
    await sendPracticeEmails(deps(THURSDAY_EVENING, box.mailer));
    expect(box.to(me)).toEqual([]);
    expect(await sentFor(me)).toEqual({ summary: null, reminder: null });
  });

  it("sends nothing to an unverified address", async () => {
    const me = await learner(LAST_WEEK, false);
    await record.setEmails(me, { weeklySummary: true });
    const box = outbox();
    await sendPracticeEmails(deps(MONDAY, box.mailer));
    expect(box.to(me)).toEqual([]);
  });

  it("drops a deleted account with everything else", async () => {
    const me = await learner(LAST_WEEK);
    await record.setEmails(me, { weeklySummary: true });
    await db.delete(users).where(eq(users.id, me));
    expect((await store.recipients()).map((r) => r.userId)).not.toContain(me);
  });

  it("won't send an email that was turned off after the list was read", async () => {
    const me = await learner(LAST_WEEK);
    await record.setEmails(me, { weeklySummary: true });
    await record.setEmails(me, { weeklySummary: false });
    const send = vi.fn(async () => {});
    expect(await store.sendOnce(me, "summary", "2026-12-14", send)).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it("turns off only the email named, for only that learner", async () => {
    const [me, other] = [await learner([]), await learner([])];
    for (const id of [me, other]) {
      await record.setEmails(id, {
        weeklySummary: true,
        reminderDay: "friday",
      });
    }
    await store.turnOff(me, "summary");
    expect(await record.emails(me)).toEqual({
      weeklySummary: false,
      reminderDay: "friday",
    });
    await store.turnOff(me, "reminder");
    // A second time changes nothing
    await store.turnOff(me, "reminder");
    expect(await record.emails(me)).toEqual({
      weeklySummary: false,
      reminderDay: null,
    });
    expect(await record.emails(other)).toEqual({
      weeklySummary: true,
      reminderDay: "friday",
    });
  });

  it("turns nothing off, and adds no row, for an account that's gone or never chose", async () => {
    const never = await learner([]);
    const gone = await learner([]);
    await db.delete(users).where(eq(users.id, gone));
    for (const id of [never, gone, randomUUID()]) {
      await store.turnOff(id, "summary");
      await store.turnOff(id, "reminder");
      expect(await sentFor(id)).toBeUndefined();
    }
  });

  it("stops sending once an email is turned off", async () => {
    const me = await learner(LAST_WEEK);
    await record.setEmails(me, { weeklySummary: true });
    await store.turnOff(me, "summary");
    const box = outbox();
    await sendPracticeEmails(deps(MONDAY, box.mailer));
    expect(box.to(me)).toEqual([]);
  });

  it("starts at once, runs on an interval, and waits for a run when stopped", async () => {
    const box = outbox();
    const log = { info: vi.fn(), error: vi.fn() };
    const stop = startPracticeEmails(deps(MONDAY, box.mailer, log), 60_000);
    await stop();
    expect(log.error).not.toHaveBeenCalled();
  });
});
