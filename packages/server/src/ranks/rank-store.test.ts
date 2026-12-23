import { and, asc, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import { stamps, trackRanks } from "../db/schema.ts";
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

  const stamped = (userId: string) =>
    db
      .select({
        key: stamps.key,
        rank: stamps.rank,
        earnedAt: stamps.earnedAt,
      })
      .from(stamps)
      .where(and(eq(stamps.userId, userId), eq(stamps.kind, "rank")))
      .orderBy(asc(stamps.earnedAt), asc(stamps.id));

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

  it("stamps each rank as it's reached", async () => {
    const me = await users.create();
    await store.raise(me, "dsa", "checked", FIRST);
    await store.raise(me, "dsa", "approved", LATER);
    expect(await stamped(me)).toEqual([
      { key: "dsa/checked", rank: "checked", earnedAt: FIRST },
      { key: "dsa/approved", rank: "approved", earnedAt: LATER },
    ]);
  });

  it("stamps every step a jump passed, dated the same", async () => {
    const me = await users.create();
    await store.raise(me, "dsa", "signed-off", FIRST);
    expect(
      (await stamped(me)).map(({ rank, earnedAt }) => ({ rank, earnedAt })),
    ).toEqual(
      expect.arrayContaining([
        { rank: "checked", earnedAt: FIRST },
        { rank: "approved", earnedAt: FIRST },
        { rank: "signed-off", earnedAt: FIRST },
      ]),
    );
    expect(await stamped(me)).toHaveLength(3);
  });

  it("keeps an earlier step's own date when a jump passes it", async () => {
    const me = await users.create();
    await store.raise(me, "dsa", "checked", FIRST);
    await store.raise(me, "dsa", "signed-off", LATER);
    expect(
      (await stamped(me)).map(({ rank, earnedAt }) => ({ rank, earnedAt })),
    ).toEqual([
      { rank: "checked", earnedAt: FIRST },
      expect.objectContaining({ earnedAt: LATER }),
      expect.objectContaining({ earnedAt: LATER }),
    ]);
  });

  it("stamps nothing for an equal or lower rank, or a retry", async () => {
    const me = await users.create();
    await store.raise(me, "dsa", "approved", FIRST);
    await store.raise(me, "dsa", "approved", LATER);
    await store.raise(me, "dsa", "checked", LATER);
    expect(await stamped(me)).toHaveLength(2);
    expect(
      (await stamped(me)).every(({ earnedAt }) => +earnedAt === +FIRST),
    ).toBe(true);
  });

  it("stamps each step once when raises race", async () => {
    const me = await users.create();
    await Promise.all([
      store.raise(me, "dsa", "signed-off", LATER),
      store.raise(me, "dsa", "checked", FIRST),
      store.raise(me, "dsa", "approved", FIRST),
    ]);
    expect((await stamped(me)).map(({ rank }) => rank).toSorted()).toEqual([
      "approved",
      "checked",
      "signed-off",
    ]);
  });

  it("stamps each track apart", async () => {
    const me = await users.create();
    await store.raise(me, "dsa", "checked", FIRST);
    await store.raise(me, "system-design", "checked", FIRST);
    expect((await stamped(me)).map(({ key }) => key).toSorted()).toEqual([
      "dsa/checked",
      "system-design/checked",
    ]);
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
