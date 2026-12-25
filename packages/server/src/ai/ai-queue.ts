import type {
  CompanyRequest,
  FeedbackRequest,
  RequirementsRequest,
} from "@meritory/ai";
import type { PgBoss, Queue } from "pg-boss";
import type { AiLedger } from "./ai-ledger.ts";
import { type AiSettings, isOwner, monthStart } from "./ai-settings.ts";

export const AI_QUEUE = "ai";
export const AI_DEAD_QUEUE = "ai-dead";

const DAY = 24 * 60 * 60;

/** 4 tries over about 3 minutes, to ride out a short provider outage */
export const AI_RETRY = {
  retryLimit: 3,
  retryDelay: 20,
  retryBackoff: true,
  retryDelayMax: 120,
} as const;

export interface AiQueueNames {
  queue: string;
  deadLetter: string;
}

const NAMES: AiQueueNames = { queue: AI_QUEUE, deadLetter: AI_DEAD_QUEUE };

/** A queued AI job. Its text stays in Postgres and never goes in a log. */
export type AiJob =
  | { kind: "feedback"; userId: string; request: FeedbackRequest }
  | { kind: "requirements"; userId: string; request: RequirementsRequest }
  | { kind: "company"; userId: string; request: CompanyRequest };

/** What the app tells the person about AI */
export type AiStatus = "ready" | "not_allowed" | "cap_reached" | "off";

async function upsertQueue(
  boss: PgBoss,
  name: string,
  options: Omit<Queue, "name">,
) {
  if (await boss.getQueue(name)) await boss.updateQueue(name, options);
  else await boss.createQueue(name, options);
}

/** Run by the migrate step, like the mail queues */
export async function setUpAiQueues(boss: PgBoss, names = NAMES) {
  await upsertQueue(boss, names.deadLetter, {
    retentionSeconds: 7 * DAY,
    deleteAfterSeconds: 7 * DAY,
  });
  await upsertQueue(boss, names.queue, {
    ...AI_RETRY,
    deadLetter: names.deadLetter,
    notify: true,
    // Longer than the client's timeout and its retries
    expireInSeconds: 300,
    retentionSeconds: DAY,
    deleteAfterSeconds: DAY,
  });
}

interface AiServiceDeps {
  boss: PgBoss;
  ledger: AiLedger;
  settings: AiSettings;
  now: () => Date;
  names?: AiQueueNames;
}

export interface AiUser {
  id: string;
  email: string;
}

export function createAiService({
  boss,
  ledger,
  settings,
  now,
  names = NAMES,
}: AiServiceDeps) {
  async function status(user: AiUser): Promise<AiStatus> {
    if (settings.ownerEmail === null) return "off";
    if (!isOwner(user.email, settings)) return "not_allowed";
    const spent = await ledger.spentSince(monthStart(now()));
    return spent >= settings.monthlyCapMicroUsd ? "cap_reached" : "ready";
  }

  /** Queues the job only when AI is ready for this account. The request id is the job id, so a repeat isn't sent twice. */
  async function send(
    user: AiUser,
    job: AiJob,
  ): Promise<{ status: AiStatus; jobId: string | null }> {
    const current = await status(user);
    if (current !== "ready") return { status: current, jobId: null };
    const { requestId } = job.request;
    await boss.send(names.queue, { ...job }, { id: requestId });
    return { status: current, jobId: requestId };
  }

  return {
    status,
    requestFeedback: (user: AiUser, request: FeedbackRequest) =>
      send(user, { kind: "feedback", userId: user.id, request }),
    requestRequirements: (user: AiUser, request: RequirementsRequest) =>
      send(user, { kind: "requirements", userId: user.id, request }),
    requestCompany: (user: AiUser, request: CompanyRequest) =>
      send(user, { kind: "company", userId: user.id, request }),
    /** Removes a job and its reply, so text the learner deleted isn't kept */
    async forget(jobId: string) {
      await boss.deleteJob(names.queue, jobId);
      // A job that gave up is copied to the dead letters under a new id
      const dead = await boss.findJobs(names.deadLetter, {
        data: { request: { requestId: jobId } },
      });
      if (dead.length > 0) {
        await boss.deleteJob(
          names.deadLetter,
          dead.map((job) => job.id),
        );
      }
      await ledger.forget(jobId);
    },
    /** The reply to one of this account's jobs, or null while it waits */
    result(user: AiUser, jobId: string) {
      return ledger.latest(jobId, user.id);
    },
  };
}

export type AiService = ReturnType<typeof createAiService>;
