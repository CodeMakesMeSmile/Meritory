import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import { trackRanks } from "../db/schema.ts";
import { testUsers } from "../testing.ts";
import { createRankStore } from "./rank-store.ts";

const url = process.env.TEST_DATABASE_URL;

const at = (iso: string) => new Date(iso);
const FIRST = at("2026-12-01T12:00:00Z");
const LATER = at("2026-12-08T12:00:00Z");

describe.skipIf(!url)("track ranks against Postgres", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const store = createRankStore(db);
  const users = testUsers(db);

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  const stored = (userId: string, trackId: string) =>
    db
      .select({ rank: trackRanks.rank, reachedAt: trackRanks.reachedAt })
      .from(trackRanks)
      .where(
        and(eq(trackRanks.userId, userId), eq(trackRanks.trackId, trackId)),
      );

  it("never stores Draft", async () => {
    const me = await users.create();
    expect(await store.raise(me, "dsa", "draft", FIRST)).toBe(false);
    expect(await store.highest(me)).toEqual(new Map());
  });

  it("stores a higher rank with the moment it was reached", async () => {
    const me = await users.create();
    expect(await store.raise(me, "dsa", "checked", FIRST)).toBe(true);
    expect(await store.raise(me, "dsa", "approved", LATER)).toBe(true);
    expect(await stored(me, "dsa")).toEqual([
      { rank: "approved", reachedAt: LATER },
    ]);
  });

  it("leaves the rank and its time alone for an equal or lower one", async () => {
    const me = await users.create();
    await store.raise(me, "dsa", "approved", FIRST);
    expect(await store.raise(me, "dsa", "approved", LATER)).toBe(false);
    expect(await store.raise(me, "dsa", "checked", LATER)).toBe(false);
    expect(await stored(me, "dsa")).toEqual([
      { rank: "approved", reachedAt: FIRST },
    ]);
  });

  it("keeps the highest when raises race", async () => {
    const me = await users.create();
    await Promise.all([
      store.raise(me, "dsa", "signed-off", LATER),
      store.raise(me, "dsa", "checked", FIRST),
      store.raise(me, "dsa", "approved", FIRST),
    ]);
    expect((await store.highest(me)).get("dsa")).toBe("signed-off");
  });

  it("keeps each learner's tracks apart", async () => {
    const me = await users.create();
    const other = await users.create();
    await store.raise(me, "dsa", "approved", FIRST);
    await store.raise(me, "system-design", "checked", FIRST);
    await store.raise(other, "dsa", "signed-off", FIRST);
    expect(await store.highest(me)).toEqual(
      new Map([
        ["dsa", "approved"],
        ["system-design", "checked"],
      ]),
    );
  });

  it("refuses a rank that isn't one", async () => {
    const me = await users.create();
    await expect(
      db
        .insert(trackRanks)
        .values({ userId: me, trackId: "dsa", rank: "gold", reachedAt: FIRST }),
    ).rejects.toThrow();
  });

  it("goes with the account", async () => {
    const me = await users.create();
    await store.raise(me, "dsa", "checked", FIRST);
    await users.removeAll();
    expect(await stored(me, "dsa")).toEqual([]);
  });
});
