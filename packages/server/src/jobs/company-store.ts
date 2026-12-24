import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  max,
  or,
  sql,
} from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  companyFacts,
  companyLookups,
  jobs,
  mistakes,
  recallCards,
} from "../db/schema.ts";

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
  question: string | null;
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

/** A kept fact as a card, before or after it's added */
export interface StoredCompanyCard {
  id: string;
  question: string | null;
  answer: string;
  url: string | null;
  foundOn: string | null;
  fromCompany: boolean;
  mine: boolean;
  added: boolean;
}

export interface CardChange {
  id: string;
  question: string;
  answer: string;
}

/** The track company cards are stored under, the same as the contracts' COMPANY_TRACK */
export const COMPANY_TRACK = "job-company";

/** A company card recall can serve, with its current version and words */
export interface LiveCompanyCard {
  company: string;
  question: string;
  answer: string;
  url: string | null;
  foundOn: string | null;
  jobId: string;
  factId: string;
  version: number;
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
  /** The job's kept facts as cards */
  cards(jobId: string): Promise<StoredCompanyCard[]>;
  /** Makes kept facts cards, or changes their words. The cards to add to recall, with their versions, or why not. */
  saveCards(
    userId: string,
    jobId: string,
    changes: CardChange[],
  ): Promise<{ id: string; version: number }[] | "not_found" | "not_kept">;
  removeCard(userId: string, jobId: string, factId: string): Promise<boolean>;
  /** Takes a deleted job's cards out of recall */
  removeJobCards(userId: string, jobId: string): Promise<void>;
  /** Cards from the learner's jobs whose interview hasn't passed, by recall key */
  liveCards(
    userId: string,
    today: string,
  ): Promise<Map<string, LiveCompanyCard>>;
}

/** The recall key of a company card */
export const companyCardKey = (jobId: string, factId: string) =>
  `${COMPANY_TRACK}/${jobId}/${factId}`;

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

  /** Takes cards out of recall, with any mistake their misses opened. Null takes all of the job's. */
  const dropFromRecall = async (
    tx: Tx | typeof db,
    userId: string,
    jobId: string,
    factIds: string[] | null,
  ) => {
    if (factIds?.length === 0) return;
    await tx
      .delete(recallCards)
      .where(
        and(
          eq(recallCards.userId, userId),
          eq(recallCards.trackId, COMPANY_TRACK),
          eq(recallCards.chapterId, jobId),
          factIds ? inArray(recallCards.cardId, factIds) : undefined,
        ),
      );
    await tx
      .delete(mistakes)
      .where(
        and(
          eq(mistakes.userId, userId),
          eq(mistakes.trackId, COMPANY_TRACK),
          eq(mistakes.chapterId, jobId),
          factIds ? inArray(mistakes.cardId, factIds) : undefined,
        ),
      );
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
            cardVersion: companyFacts.cardVersion,
          })
          .from(companyFacts)
          .where(
            and(eq(companyFacts.jobId, jobId), inArray(companyFacts.id, ids)),
          );
        const byId = new Map(current.map((row) => [row.id, row]));
        if (changes.some((change) => !byId.has(change.id))) return false;
        const unkept: string[] = [];
        for (const change of changes) {
          const row = byId.get(change.id);
          if (!row) continue;
          const fact = change.fact.trim();
          // A found fact changed by the learner says so, since its source no longer matches word for word
          const changed = !row.mine && fact !== row.fact;
          let cardVersion = row.cardVersion;
          if (!change.kept) {
            // A fact that's no longer kept stops being a card
            if (cardVersion !== null) unkept.push(change.id);
            cardVersion = null;
          } else if (cardVersion !== null && fact !== row.fact) {
            cardVersion += 1;
          }
          await tx
            .update(companyFacts)
            .set({
              kept: change.kept,
              fact,
              cardVersion,
              ...(changed ? { edited: true } : {}),
            })
            .where(eq(companyFacts.id, change.id));
        }
        await dropFromRecall(tx, userId, jobId, unkept);
        return true;
      });
    },

    async drop(userId, jobId, factId) {
      return db.transaction(async (tx) => {
        if (!(await owns(tx, userId, jobId))) return false;
        const gone = await tx
          .delete(companyFacts)
          .where(
            and(eq(companyFacts.id, factId), eq(companyFacts.jobId, jobId)),
          )
          .returning({ id: companyFacts.id });
        await dropFromRecall(
          tx,
          userId,
          jobId,
          gone.map((row) => row.id),
        );
        return gone.length > 0;
      });
    },

    async cards(jobId) {
      const rows = await db
        .select({
          ...FACT_FIELDS,
          question: companyFacts.question,
          cardVersion: companyFacts.cardVersion,
        })
        .from(companyFacts)
        .where(and(eq(companyFacts.jobId, jobId), eq(companyFacts.kept, true)))
        .orderBy(asc(companyFacts.position));
      return rows.map((row) => ({
        id: row.id,
        question: row.question,
        answer: row.fact,
        url: row.url,
        foundOn: row.foundOn,
        fromCompany: row.fromCompany,
        mine: row.mine,
        added: row.cardVersion !== null,
      }));
    },

    async saveCards(userId, jobId, changes) {
      return db.transaction(async (tx) => {
        if (!(await owns(tx, userId, jobId))) return "not_found";
        const ids = changes.map((change) => change.id);
        const current = await tx
          .select({
            id: companyFacts.id,
            fact: companyFacts.fact,
            question: companyFacts.question,
            mine: companyFacts.mine,
            kept: companyFacts.kept,
            cardVersion: companyFacts.cardVersion,
          })
          .from(companyFacts)
          .where(
            and(eq(companyFacts.jobId, jobId), inArray(companyFacts.id, ids)),
          );
        const byId = new Map(current.map((row) => [row.id, row]));
        if (changes.some((change) => !byId.get(change.id)?.kept)) {
          return "not_kept";
        }
        const added: { id: string; version: number }[] = [];
        for (const change of changes) {
          const row = byId.get(change.id);
          if (!row) continue;
          const answer = change.answer.trim();
          const question = change.question.trim();
          const reworded = answer !== row.fact || question !== row.question;
          const version =
            row.cardVersion === null ? 1 : row.cardVersion + (reworded ? 1 : 0);
          await tx
            .update(companyFacts)
            .set({
              fact: answer,
              question,
              cardVersion: version,
              ...(!row.mine && answer !== row.fact ? { edited: true } : {}),
            })
            .where(eq(companyFacts.id, change.id));
          added.push({ id: change.id, version });
        }
        return added;
      });
    },

    async removeCard(userId, jobId, factId) {
      return db.transaction(async (tx) => {
        if (!(await owns(tx, userId, jobId))) return false;
        const changed = await tx
          .update(companyFacts)
          .set({ cardVersion: null })
          .where(
            and(
              eq(companyFacts.id, factId),
              eq(companyFacts.jobId, jobId),
              isNotNull(companyFacts.cardVersion),
            ),
          )
          .returning({ id: companyFacts.id });
        await dropFromRecall(
          tx,
          userId,
          jobId,
          changed.map((row) => row.id),
        );
        return changed.length > 0;
      });
    },

    async removeJobCards(userId, jobId) {
      await dropFromRecall(db, userId, jobId, null);
    },

    async liveCards(userId, today) {
      const rows = await db
        .select({
          jobId: companyFacts.jobId,
          factId: companyFacts.id,
          version: companyFacts.cardVersion,
          company: jobs.company,
          question: companyFacts.question,
          answer: companyFacts.fact,
          url: companyFacts.url,
          foundOn: companyFacts.foundOn,
        })
        .from(companyFacts)
        .innerJoin(jobs, eq(jobs.id, companyFacts.jobId))
        .where(
          and(
            eq(jobs.userId, userId),
            isNotNull(companyFacts.cardVersion),
            // Cards stop after the interview, so old facts don't fill the reviews
            or(isNull(jobs.interviewOn), gte(jobs.interviewOn, today)),
          ),
        );
      return new Map(
        rows.map((row) => [
          companyCardKey(row.jobId, row.factId),
          {
            ...row,
            version: row.version ?? 1,
            question: row.question ?? row.answer,
          },
        ]),
      );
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
