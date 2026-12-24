import {
  and,
  count,
  eq,
  inArray,
  isNotNull,
  notInArray,
  sql,
} from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { jobRequirements, jobs, skillRequestLinks } from "../db/schema.ts";

export type JobStatus = "reading" | "read_failed" | "checking" | "confirmed";

export interface NewJob {
  id: string;
  userId: string;
  title: string;
  company: string;
  interviewOn: string | null;
  posting: string;
  requestId: string;
  at: Date;
}

export interface StoredJob {
  id: string;
  title: string;
  company: string;
  interviewOn: string | null;
  posting: string;
  status: JobStatus;
  requestId: string;
  readStartedAt: Date;
  active: boolean;
  confirmedAt: Date | null;
  createdAt: Date;
}

export interface JobSkill {
  trackId: string;
  chapterId: string;
  skillId: string;
}

export interface StoredRequirement {
  quote: string;
  required: boolean;
  /** Null for a skill Meritory doesn't teach */
  skill: JobSkill | null;
  /** Written by the learner rather than found in the posting */
  added: boolean;
}

export interface JobCounts {
  total: number;
  covered: number;
}

export interface JobStore {
  /** "taken" when the id belongs to another account's job */
  create(job: NewJob): Promise<"created" | "exists" | "taken">;
  /** Newest first, with how many requirements each has and how many match a skill */
  list(userId: string): Promise<(StoredJob & JobCounts)[]>;
  get(userId: string, id: string): Promise<StoredJob | null>;
  requirements(jobId: string): Promise<StoredRequirement[]>;
  /** Saves what the read found, or marks it failed with null. False when that read is no longer the job's current one. */
  settleRead(
    jobId: string,
    requestId: string,
    found: StoredRequirement[] | null,
  ): Promise<boolean>;
  /** Starts another read of a job whose read failed */
  restartRead(
    userId: string,
    id: string,
    requestId: string,
    at: Date,
  ): Promise<boolean>;
  /** Marks a read that couldn't be queued as failed */
  failRead(jobId: string, requestId: string): Promise<void>;
  /** Replaces the match with the learner's. The first confirmed job becomes the active one. */
  confirm(
    userId: string,
    id: string,
    match: StoredRequirement[],
    at: Date,
  ): Promise<boolean>;
  /** Makes a confirmed job the active one */
  activate(userId: string, id: string): Promise<boolean>;
  /** The active job, which sets the order of new lessons */
  active(userId: string): Promise<StoredJob | null>;
  /** Sets or clears a job's interview date */
  setInterviewDate(
    userId: string,
    id: string,
    interviewOn: string | null,
  ): Promise<boolean>;
  /** The deleted job's read, so its queued text can go too */
  remove(userId: string, id: string): Promise<{ requestId: string } | null>;
}

const JOB_FIELDS = {
  id: jobs.id,
  title: jobs.title,
  company: jobs.company,
  interviewOn: jobs.interviewOn,
  posting: jobs.posting,
  status: jobs.status,
  requestId: jobs.requestId,
  readStartedAt: jobs.readStartedAt,
  active: jobs.active,
  confirmedAt: jobs.confirmedAt,
  createdAt: jobs.createdAt,
};

type JobRow = Omit<StoredJob, "status"> & { status: string };

const stored = (row: JobRow): StoredJob => ({
  ...row,
  status: row.status as JobStatus,
});

const rowsOf = (jobId: string, match: StoredRequirement[]) =>
  match.map((item, position) => ({
    jobId,
    position,
    quote: item.quote,
    required: item.required,
    trackId: item.skill?.trackId ?? null,
    chapterId: item.skill?.chapterId ?? null,
    skillId: item.skill?.skillId ?? null,
    added: item.added,
  }));

export function createJobStore(db: Database["db"]): JobStore {
  const mine = (userId: string, id: string) =>
    and(eq(jobs.id, id), eq(jobs.userId, userId));

  return {
    async create(job) {
      const { at, ...fields } = job;
      const [made] = await db
        .insert(jobs)
        .values({ ...fields, status: "reading", readStartedAt: at })
        .onConflictDoNothing()
        .returning({ id: jobs.id });
      if (made) return "created";
      const [existing] = await db
        .select({ userId: jobs.userId })
        .from(jobs)
        .where(eq(jobs.id, job.id));
      return existing?.userId === job.userId ? "exists" : "taken";
    },

    async list(userId) {
      const rows = await db
        .select(JOB_FIELDS)
        .from(jobs)
        .where(eq(jobs.userId, userId))
        .orderBy(sql`${jobs.createdAt} desc`, jobs.id);
      if (rows.length === 0) return [];
      const counts = await db
        .select({
          jobId: jobRequirements.jobId,
          total: count(),
          covered: count(jobRequirements.skillId),
        })
        .from(jobRequirements)
        .where(
          inArray(
            jobRequirements.jobId,
            rows.map((row) => row.id),
          ),
        )
        .groupBy(jobRequirements.jobId);
      const byJob = new Map(counts.map((row) => [row.jobId, row]));
      return rows.map((row) => ({
        ...stored(row),
        total: byJob.get(row.id)?.total ?? 0,
        covered: byJob.get(row.id)?.covered ?? 0,
      }));
    },

    async get(userId, id) {
      const [row] = await db
        .select(JOB_FIELDS)
        .from(jobs)
        .where(mine(userId, id));
      return row ? stored(row) : null;
    },

    async requirements(jobId) {
      const rows = await db
        .select()
        .from(jobRequirements)
        .where(eq(jobRequirements.jobId, jobId))
        .orderBy(jobRequirements.position);
      return rows.map((row) => ({
        quote: row.quote,
        required: row.required,
        skill:
          row.trackId && row.chapterId && row.skillId
            ? {
                trackId: row.trackId,
                chapterId: row.chapterId,
                skillId: row.skillId,
              }
            : null,
        added: row.added,
      }));
    },

    async settleRead(jobId, requestId, found) {
      return db.transaction(async (tx) => {
        // Two pages asking at once can't both copy the reply
        const [moved] = await tx
          .update(jobs)
          .set({ status: found ? "checking" : "read_failed" })
          .where(
            and(
              eq(jobs.id, jobId),
              eq(jobs.requestId, requestId),
              eq(jobs.status, "reading"),
            ),
          )
          .returning({ id: jobs.id });
        if (!moved) return false;
        if (found && found.length > 0) {
          await tx.insert(jobRequirements).values(rowsOf(jobId, found));
        }
        return true;
      });
    },

    async restartRead(userId, id, requestId, at) {
      const [moved] = await db
        .update(jobs)
        .set({ status: "reading", requestId, readStartedAt: at })
        .where(and(mine(userId, id), eq(jobs.status, "read_failed")))
        .returning({ id: jobs.id });
      return moved !== undefined;
    },

    async failRead(jobId, requestId) {
      await db
        .update(jobs)
        .set({ status: "read_failed" })
        .where(
          and(
            eq(jobs.id, jobId),
            eq(jobs.requestId, requestId),
            eq(jobs.status, "reading"),
          ),
        );
    },

    async confirm(userId, id, match, at) {
      return db.transaction(async (tx) => {
        const [job] = await tx
          .select({ status: jobs.status })
          .from(jobs)
          .where(mine(userId, id))
          .for("update");
        if (job?.status !== "checking" && job?.status !== "confirmed") {
          return false;
        }
        await tx.delete(jobRequirements).where(eq(jobRequirements.jobId, id));
        if (match.length > 0) {
          await tx.insert(jobRequirements).values(rowsOf(id, match));
        }
        // A request stays only while its line is still uncovered
        const open = match.flatMap(({ quote, skill }) =>
          skill === null ? [quote] : [],
        );
        await tx
          .delete(skillRequestLinks)
          .where(
            and(
              eq(skillRequestLinks.jobId, id),
              open.length > 0
                ? notInArray(skillRequestLinks.quote, open)
                : undefined,
            ),
          );
        const [active] = await tx
          .select({ id: jobs.id })
          .from(jobs)
          .where(and(eq(jobs.userId, userId), eq(jobs.active, true)));
        await tx
          .update(jobs)
          .set({
            status: "confirmed",
            confirmedAt: at,
            ...(active ? {} : { active: true }),
          })
          .where(mine(userId, id));
        return true;
      });
    },

    async activate(userId, id) {
      return db.transaction(async (tx) => {
        const [job] = await tx
          .select({ id: jobs.id })
          .from(jobs)
          .where(and(mine(userId, id), isNotNull(jobs.confirmedAt)))
          .for("update");
        if (!job) return false;
        await tx
          .update(jobs)
          .set({ active: false })
          .where(and(eq(jobs.userId, userId), eq(jobs.active, true)));
        await tx.update(jobs).set({ active: true }).where(mine(userId, id));
        return true;
      });
    },

    async active(userId) {
      const [row] = await db
        .select(JOB_FIELDS)
        .from(jobs)
        .where(and(eq(jobs.userId, userId), eq(jobs.active, true)));
      return row ? stored(row) : null;
    },

    async setInterviewDate(userId, id, interviewOn) {
      const [saved] = await db
        .update(jobs)
        .set({ interviewOn })
        .where(mine(userId, id))
        .returning({ id: jobs.id });
      return saved !== undefined;
    },

    async remove(userId, id) {
      // Its requirements go with it
      const [gone] = await db
        .delete(jobs)
        .where(mine(userId, id))
        .returning({ requestId: jobs.requestId });
      return gone ?? null;
    },
  };
}
