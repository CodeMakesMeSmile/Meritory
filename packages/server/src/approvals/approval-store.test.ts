import { randomUUID } from "node:crypto";
import { SQL_ATTACKS } from "@meritory/security-testing";
import { inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import { approvedEmails } from "../db/schema.ts";
import { createApprovalStore, normalEmail } from "./approval-store.ts";

const url = process.env.TEST_DATABASE_URL;

describe("normalEmail", () => {
  it("trims and lowercases, so one address is one entry", () => {
    expect(normalEmail("  Rowan.Ellis@Example.COM ")).toBe(
      "rowan.ellis@example.com",
    );
  });
});

describe.skipIf(!url)("approval store against Postgres", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const store = createApprovalStore(db);
  const made: string[] = [];
  const address = () => {
    const email = `approve-${randomUUID()}@meritory.test`;
    made.push(email);
    return email;
  };

  afterAll(async () => {
    if (made.length > 0) {
      await db
        .delete(approvedEmails)
        .where(inArray(approvedEmails.email, made));
    }
    await database.close();
  });

  it("approves an address once, however it's typed", async () => {
    const email = address();
    const first = await store.add(`  ${email.toUpperCase()} `);
    const again = await store.add(email);
    expect(first).toMatchObject({ email });
    expect(again).toEqual(first);
    expect(await store.has(email.toUpperCase())).toBe(true);
    const listed = (await store.list()).filter((row) => row.email === email);
    expect(listed).toHaveLength(1);
  });

  it("lists the newest first", async () => {
    const older = address();
    const newer = address();
    await store.add(older);
    await store.add(newer);
    const emails = (await store.list()).map((row) => row.email);
    expect(emails.indexOf(newer)).toBeLessThan(emails.indexOf(older));
  });

  it("takes an approval back, and says when there was none", async () => {
    const added = await store.add(address());
    if (added === "full") throw new Error("the list is full");
    expect(await store.remove(added.id)).toBe(true);
    expect(await store.has(added.email)).toBe(false);
    expect(await store.remove(added.id)).toBe(false);
    expect(await store.remove(randomUUID())).toBe(false);
  });

  it("treats attack strings as addresses that aren't approved", async () => {
    const kept = await store.add(address());
    for (const attack of SQL_ATTACKS) {
      expect(await store.has(attack), attack).toBe(false);
    }
    if (kept === "full") throw new Error("the list is full");
    expect(await store.has(kept.email)).toBe(true);
  });

  it("stores an attack string exactly, as one more address", async () => {
    const attack = `${randomUUID()}'; drop table approved_emails; --@x.test`;
    made.push(attack);
    const added = await store.add(attack);
    expect(added).toMatchObject({ email: attack });
    expect(await store.has(attack)).toBe(true);
  });
});
