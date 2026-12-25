import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNull,
  min,
  notExists,
  sql,
} from "drizzle-orm";
import type { Database, Tx } from "../db/client.ts";
import {
  jobRequirements,
  jobs,
  skillRequestLinks,
  skillRequests,
} from "../db/schema.ts";
import type { JobSkill } from "./job-store.ts";

export type RequestStatus = "requested" | "planned" | "added" | "not_planned";

/** The longest name a request takes from a requirement line */
export const MAX_REQUEST_NAME = 120;

/** A skill request as the owner's list shows it, with no posting, company, or person */
export interface RequestSummary {
  id: string;
  name: string;
  status: RequestStatus;
  skill: JobSkill | null;
  /** Saved jobs that asked for it */
  postings: number;
  /** People who asked for it, each counted once */
  people: number;
  /** The soonest interview still to come among those jobs */
  soonest: string | null;
}

/** Where a learner's request for one requirement line stands */
export interface LineRequest {
  quote: string;
  status: RequestStatus;
  requestedAt: Date;
}

const OPTIONAL = /\b(a plus|nice to have|bonus|preferred)\b/g;

/** The name folded for matching, so "Kotlin, a plus" and "kotlin" are one request */
export function requestKey(name: string): string {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .replace(OPTIONAL, " ")
    .replace(/[^\p{L}\p{N}+#]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** A request's name from the line it came from, cut at a word */
export function requestName(quote: string): string {
  const name = quote.trim().replace(/\s+/g, " ");
  if (name.length <= MAX_REQUEST_NAME) return name;
  const cut = name.slice(0, MAX_REQUEST_NAME);
  const space = cut.lastIndexOf(" ");
  return space > 40 ? cut.slice(0, space) : cut;
}

export interface SkillRequestStore {
  /** Requests a line the job's match left uncovered. Asking twice changes nothing. */
  request(
    userId: string,
    jobId: string,
    quote: string,
  ): Promise<"requested" | "not_found" | "covered">;
  /** Where each requested line of a job stands */
  forJob(jobId: string): Promise<LineRequest[]>;
  /** Every request with its counts, most people first */
  list(today: string): Promise<RequestSummary[]>;
  /** Changes where a request stands. Added needs the lesson skill, which the lines that asked for it then take. */
  setStatus(
    id: string,
    status: RequestStatus,
    skill: JobSkill | null,
  ): Promise<boolean>;
  /** Folds one request into another, keeping every line that asked for either */
  merge(fromId: string, intoId: string): Promise<boolean>;
  /** A learner's own requests, for their data download */
  forUser(userId: string): Promise<(LineRequest & { jobId: string })[]>;
}

/** Removes every requested skill that no one's posting asks for any more */
export async function dropUnlinkedRequests(tx: Tx) {
  const unlinked = notExists(
    tx
      .select({ id: skillRequestLinks.id })
      .from(skillRequestLinks)
      .where(eq(skillRequestLinks.requestId, skillRequests.id)),
  );
  // Locked first, so a request being made now is seen by the check that deletes
  const rows = await tx
    .select({ id: skillRequests.id })
    .from(skillRequests)
    .where(unlinked)
    .orderBy(asc(skillRequests.id))
    .for("update");
  if (rows.length === 0) return;
  await tx.delete(skillRequests).where(
    and(
      inArray(
        skillRequests.id,
        rows.map((row) => row.id),
      ),
      unlinked,
    ),
  );
}

export function createSkillRequestStore(db: Database["db"]): SkillRequestStore {
  return {
    async request(userId, jobId, quote) {
      return db.transaction(async (tx) => {
        const [line] = await tx
          .select({ skillId: jobRequirements.skillId })
          .from(jobRequirements)
          .innerJoin(jobs, eq(jobs.id, jobRequirements.jobId))
          .where(
            and(
              eq(jobs.id, jobId),
              eq(jobs.userId, userId),
              eq(jobs.status, "confirmed"),
              eq(jobRequirements.quote, quote),
            ),
          )
          .limit(1);
        if (!line) return "not_found";
        if (line.skillId !== null) return "covered";
        const key = requestKey(quote) || quote.toLowerCase();
        // The update changes nothing, but holds the row so a clean-up can't take it before the link is in
        const [found] = await tx
          .insert(skillRequests)
          .values({ name: requestName(quote), key })
          .onConflictDoUpdate({ target: skillRequests.key, set: { key } })
          .returning({ id: skillRequests.id });
        if (!found) return "not_found";
        await tx
          .insert(skillRequestLinks)
          .values({ requestId: found.id, jobId, userId, quote })
          .onConflictDoNothing({
            target: [skillRequestLinks.jobId, skillRequestLinks.quote],
          });
        return "requested";
      });
    },

    async forJob(jobId) {
      return db
        .select({
          quote: skillRequestLinks.quote,
          status: skillRequests.status,
          requestedAt: skillRequestLinks.createdAt,
        })
        .from(skillRequestLinks)
        .innerJoin(
          skillRequests,
          eq(skillRequests.id, skillRequestLinks.requestId),
        )
        .where(eq(skillRequestLinks.jobId, jobId)) as Promise<LineRequest[]>;
    },

    async list(today) {
      const rows = await db
        .select({
          id: skillRequests.id,
          name: skillRequests.name,
          status: skillRequests.status,
          trackId: skillRequests.trackId,
          chapterId: skillRequests.chapterId,
          skillId: skillRequests.skillId,
          postings: sql<number>`count(distinct ${skillRequestLinks.jobId})::int`,
          people: sql<number>`count(distinct ${skillRequestLinks.userId})::int`,
        })
        .from(skillRequests)
        .innerJoin(
          skillRequestLinks,
          eq(skillRequestLinks.requestId, skillRequests.id),
        )
        .groupBy(skillRequests.id)
        .orderBy(
          sql`count(distinct ${skillRequestLinks.userId}) desc`,
          sql`count(distinct ${skillRequestLinks.jobId}) desc`,
          asc(skillRequests.name),
        );
      const soon = await db
        .select({
          id: skillRequestLinks.requestId,
          soonest: min(jobs.interviewOn),
        })
        .from(skillRequestLinks)
        .innerJoin(jobs, eq(jobs.id, skillRequestLinks.jobId))
        .where(gte(jobs.interviewOn, today))
        .groupBy(skillRequestLinks.requestId);
      const soonest = new Map(soon.map((row) => [row.id, row.soonest]));
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        status: row.status as RequestStatus,
        skill:
          row.trackId && row.chapterId && row.skillId
            ? {
                trackId: row.trackId,
                chapterId: row.chapterId,
                skillId: row.skillId,
              }
            : null,
        postings: row.postings,
        people: row.people,
        soonest: soonest.get(row.id) ?? null,
      }));
    },

    async setStatus(id, status, skill) {
      if ((status === "added") !== (skill !== null)) return false;
      return db.transaction(async (tx) => {
        const [saved] = await tx
          .update(skillRequests)
          .set({
            status,
            trackId: skill?.trackId ?? null,
            chapterId: skill?.chapterId ?? null,
            skillId: skill?.skillId ?? null,
            updatedAt: new Date(),
          })
          .where(eq(skillRequests.id, id))
          .returning({ id: skillRequests.id });
        if (!saved) return false;
        if (skill) {
          // The lines that asked for it now match the new lesson, so plans pick it up
          await tx
            .update(jobRequirements)
            .set(skill)
            .where(
              and(
                isNull(jobRequirements.skillId),
                sql`(${jobRequirements.jobId}, ${jobRequirements.quote}) in (select ${skillRequestLinks.jobId}, ${skillRequestLinks.quote} from ${skillRequestLinks} where ${skillRequestLinks.requestId} = ${id})`,
              ),
            );
        }
        return true;
      });
    },

    async merge(fromId, intoId) {
      if (fromId === intoId) return false;
      return db.transaction(async (tx) => {
        const found = await tx
          .select({ id: skillRequests.id })
          .from(skillRequests)
          .where(sql`${skillRequests.id} in (${fromId}, ${intoId})`);
        if (found.length !== 2) return false;
        await tx
          .update(skillRequestLinks)
          .set({ requestId: intoId })
          .where(eq(skillRequestLinks.requestId, fromId));
        await tx.delete(skillRequests).where(eq(skillRequests.id, fromId));
        return true;
      });
    },

    async forUser(userId) {
      return db
        .select({
          jobId: skillRequestLinks.jobId,
          quote: skillRequestLinks.quote,
          status: skillRequests.status,
          requestedAt: skillRequestLinks.createdAt,
        })
        .from(skillRequestLinks)
        .innerJoin(
          skillRequests,
          eq(skillRequests.id, skillRequestLinks.requestId),
        )
        .where(eq(skillRequestLinks.userId, userId))
        .orderBy(asc(skillRequestLinks.createdAt)) as Promise<
        (LineRequest & { jobId: string })[]
      >;
    },
  };
}
