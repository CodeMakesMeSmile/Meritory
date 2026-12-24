import { and, asc, eq, inArray, max, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { companyFacts, companyLookups, jobs } from "../db/schema.ts";

export type LookupStatus = "looking" | "failed" | "found";

/** The most notes a learner can add to one job */
export const MAX_NOTES = 20;

export interface StoredLookup {
  website: string;
  status: LookupStatus;
  requestId: string;
  startedAt: Date;
}

/** A fact the lookup found, already checked */
export interface FoundCompanyFact {
  fact: string;
  quote: string;
  url: string;
  fromCompany: boolean;
}

export interface StoredFact {
  id: string;
  fact: string;
  quote: string | null;
  url: string | null;
  fromCompany: boolean;
  foundOn: string | null;
  kept: boolean;
  edited: boolean;
  mine: boolean;
}

export interface FactChange {
  id: string;
  kept: boolean;
  fact: string;
}

export interface CompanyStore {
  lookup(jobId: string): Promise<StoredLookup | null>;
  /** Starts a look-up of the learner's own job, replacing any earlier one */
  startLookup(
    userId: string,
    jobId: string,
    website: string,
    requestId: string,
    at: Date,
  ): Promise<boolean>;
  /** Saves what the look-up found, or marks it failed with null. False when it's no longer the job's current one. */
  settleLookup(
    jobId: string,
    requestId: string,
    found: FoundCompanyFact[] | null,
    foundOn: string,
  ): Promise<boolean>;
  facts(jobId: string): Promise<StoredFact[]>;
  /** Saves ticks and edits to the learner's own job. False when a fact isn't in it. */
  save(userId: string, jobId: string, changes: FactChange[]): Promise<boolean>;
  drop(userId: string, jobId: string, factId: string): Promise<boolean>;
  /** "full" past MAX_NOTES */
  addNote(
    userId: string,
    jobId: string,
    fact: string,
  ): Promise<StoredFact | "not_found" | "full">;
}

const FACT_FIELDS = {
  id: companyFacts.id,
  fact: companyFacts.fact,
  quote: companyFacts.quote,
  url: companyFacts.url,
  fromCompany: companyFacts.fromCompany,
  foundOn: companyFacts.foundOn,
  kept: companyFacts.kept,
  edited: companyFacts.edited,
  mine: companyFacts.mine,
};

const fold = (text: string) => text.trim().toLowerCase();

export function createCompanyStore(db: Database["db"]): CompanyStore {
  type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

  const owns = async (tx: Tx | typeof db, userId: string, jobId: string) => {
    const [row] = await tx
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.id, jobId), eq(jobs.userId, userId)));
    return row !== undefined;
  };

  const nextPosition = async (tx: Tx, jobId: string) => {
    const [row] = await tx
      .select({ last: max(companyFacts.position) })
      .from(companyFacts)
      .where(eq(companyFacts.jobId, jobId));
    return (row?.last ?? -1) + 1;
  };

  return {
    async lookup(jobId) {
      const [row] = await db
        .select({
          website: companyLookups.website,
          status: companyLookups.status,
          requestId: companyLookups.requestId,
          startedAt: companyLookups.startedAt,
        })
        .from(companyLookups)
        .where(eq(companyLookups.jobId, jobId));
      return row ? { ...row, status: row.status as LookupStatus } : null;
    },

    async startLookup(userId, jobId, website, requestId, at) {
      if (!(await owns(db, userId, jobId))) return false;
      const values = { website, status: "looking", requestId, startedAt: at };
      await db
        .insert(companyLookups)
        .values({ jobId, ...values })
        .onConflictDoUpdate({ target: companyLookups.jobId, set: values });
      return true;
    },

    async settleLookup(jobId, requestId, found, foundOn) {
      return db.transaction(async (tx) => {
        const settled = await tx
          .update(companyLookups)
          .set({ status: found ? "found" : "failed" })
          .where(
            and(
              eq(companyLookups.jobId, jobId),
              eq(companyLookups.requestId, requestId),
              eq(companyLookups.status, "looking"),
            ),
          )
          .returning({ jobId: companyLookups.jobId });
        if (settled.length === 0 || !found) return settled.length > 0;
        // Facts the learner kept or wrote stay, and the rest are replaced
        await tx
          .delete(companyFacts)
          .where(
            and(
              eq(companyFacts.jobId, jobId),
              eq(companyFacts.kept, false),
              eq(companyFacts.mine, false),
            ),
          );
        const kept = await tx
          .select({ fact: companyFacts.fact })
          .from(companyFacts)
          .where(eq(companyFacts.jobId, jobId));
        const seen = new Set(kept.map((row) => fold(row.fact)));
        const fresh = found.filter((item) => {
          const key = fold(item.fact);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        if (fresh.length > 0) {
          const start = await nextPosition(tx, jobId);
          await tx.insert(companyFacts).values(
            fresh.map((item, index) => ({
              jobId,
              position: start + index,
              ...item,
              foundOn,
            })),
          );
        }
        return true;
      });
    },

    facts(jobId) {
      return db
        .select(FACT_FIELDS)
        .from(companyFacts)
        .where(eq(companyFacts.jobId, jobId))
        .orderBy(asc(companyFacts.position));
    },

    async save(userId, jobId, changes) {
      return db.transaction(async (tx) => {
        if (!(await owns(tx, userId, jobId))) return false;
        if (changes.length === 0) return true;
        const ids = changes.map((change) => change.id);
        const current = await tx
          .select({
            id: companyFacts.id,
            fact: companyFacts.fact,
            mine: companyFacts.mine,
          })
          .from(companyFacts)
          .where(
            and(eq(companyFacts.jobId, jobId), inArray(companyFacts.id, ids)),
          );
        const byId = new Map(current.map((row) => [row.id, row]));
        if (changes.some((change) => !byId.has(change.id))) return false;
        for (const change of changes) {
          const row = byId.get(change.id);
          if (!row) continue;
          const fact = change.fact.trim();
          // A found fact changed by the learner says so, since its source no longer matches word for word
          const changed = !row.mine && fact !== row.fact;
          await tx
            .update(companyFacts)
            .set({
              kept: change.kept,
              fact,
              ...(changed ? { edited: true } : {}),
            })
            .where(eq(companyFacts.id, change.id));
        }
        return true;
      });
    },

    async drop(userId, jobId, factId) {
      if (!(await owns(db, userId, jobId))) return false;
      const gone = await db
        .delete(companyFacts)
        .where(and(eq(companyFacts.id, factId), eq(companyFacts.jobId, jobId)))
        .returning({ id: companyFacts.id });
      return gone.length > 0;
    },

    async addNote(userId, jobId, fact) {
      return db.transaction(async (tx) => {
        if (!(await owns(tx, userId, jobId))) return "not_found";
        const [notes] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(companyFacts)
          .where(
            and(eq(companyFacts.jobId, jobId), eq(companyFacts.mine, true)),
          );
        if ((notes?.n ?? 0) >= MAX_NOTES) return "full";
        const [row] = await tx
          .insert(companyFacts)
          .values({
            jobId,
            position: await nextPosition(tx, jobId),
            fact: fact.trim(),
            mine: true,
            // The learner wrote it, so it's already confirmed
            kept: true,
          })
          .returning(FACT_FIELDS);
        if (!row) throw new Error("note wasn't stored");
        return row;
      });
    },
  };
}
