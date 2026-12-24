import { and, desc, eq, gte, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { aiCalls } from "../db/schema.ts";

export interface AiCallRow {
  jobId: string;
  attempt: number;
  userId: string;
  kind: string;
  /** "done", or why the reply couldn't be used */
  outcome: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  webSearches?: number;
  costMicroUsd: number;
  result?: unknown;
  /** No more tries will follow */
  final?: boolean;
}

export interface AiOutcome {
  outcome: string;
  result: unknown;
  final: boolean;
}

export interface AiLedger {
  /** Millionths of a dollar spent since the given moment */
  spentSince(start: Date): Promise<number>;
  /** Whether the job already has a reply it could use */
  finished(jobId: string): Promise<boolean>;
  record(row: AiCallRow): Promise<void>;
  /** The latest try of one account's job, or null while it waits */
  latest(jobId: string, userId: string): Promise<AiOutcome | null>;
  /** Drops a job's reply once it's copied or no longer wanted, keeping its cost */
  forget(jobId: string): Promise<void>;
}

export function createAiLedger(db: Database["db"]): AiLedger {
  return {
    async spentSince(start) {
      const [row] = await db
        .select({
          spent: sql<string>`coalesce(sum(${aiCalls.costMicroUsd}), 0)`,
        })
        .from(aiCalls)
        .where(gte(aiCalls.createdAt, start));
      return Number(row?.spent ?? 0);
    },
    async finished(jobId) {
      const [row] = await db
        .select({ id: aiCalls.id })
        .from(aiCalls)
        .where(and(eq(aiCalls.jobId, jobId), eq(aiCalls.outcome, "done")))
        .limit(1);
      return row !== undefined;
    },
    async record(row) {
      // A try the worker records twice, after a crash between the call and the job's end, counts once
      await db
        .insert(aiCalls)
        .values({
          ...row,
          webSearches: row.webSearches ?? 0,
          result: row.result ?? null,
          final: row.final ?? false,
        })
        .onConflictDoNothing();
    },
    async latest(jobId, userId) {
      const [row] = await db
        .select({
          outcome: aiCalls.outcome,
          result: aiCalls.result,
          final: aiCalls.final,
        })
        .from(aiCalls)
        .where(and(eq(aiCalls.jobId, jobId), eq(aiCalls.userId, userId)))
        .orderBy(desc(aiCalls.attempt))
        .limit(1);
      return row ?? null;
    },
    async forget(jobId) {
      await db
        .update(aiCalls)
        .set({ result: null })
        .where(eq(aiCalls.jobId, jobId));
    },
  };
}
