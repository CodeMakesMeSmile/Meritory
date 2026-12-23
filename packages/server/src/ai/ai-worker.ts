import {
  type AiProvider,
  AiReplyError,
  costMicroUsd,
  type Prices,
} from "@meritory/ai";
import type { Job, JobResult, PgBoss } from "pg-boss";
import type { AiLedger } from "./ai-ledger.ts";
import { AI_QUEUE, AI_RETRY, type AiJob } from "./ai-queue.ts";
import { type AiSettings, monthStart } from "./ai-settings.ts";

export interface AiWorkerLog {
  info(details: object, message: string): void;
  warn(details: object, message: string): void;
  error(details: object, message: string): void;
}

interface AiWorkerDeps {
  boss: PgBoss;
  provider: AiProvider;
  prices: Prices;
  ledger: AiLedger;
  settings: AiSettings;
  log: AiWorkerLog;
  now: () => Date;
  queue?: string;
}

// Error messages from the network or provider never carry the sent text, but only these fields leave anyway
function described(err: unknown) {
  const { name, status } = (err ?? {}) as { name?: unknown; status?: unknown };
  return {
    error: typeof name === "string" ? name : "unknown",
    status: typeof status === "number" ? status : null,
  };
}

export function createAiHandler({
  provider,
  prices,
  ledger,
  settings,
  log,
  now,
}: AiWorkerDeps) {
  async function runOne(job: Job<AiJob>): Promise<JobResult> {
    const { kind, userId, request } = job.data;
    const attempt = job.retryCount + 1;
    const tags = { jobId: job.id, kind, attempt };

    // A retry after a reply that was already used costs nothing more
    if (await ledger.finished(job.id)) {
      log.info(tags, "AI job already done");
      return { id: job.id, status: "completed" };
    }
    const spent = await ledger.spentSince(monthStart(now()));
    if (spent >= settings.monthlyCapMicroUsd) {
      log.warn(
        { ...tags, spentMicroUsd: spent },
        "AI cap reached, job not sent",
      );
      return {
        id: job.id,
        status: "deadletter",
        output: { failure: "cap_reached" },
      };
    }

    const base = {
      jobId: job.id,
      attempt,
      userId,
      kind,
      model: provider.model,
    };
    try {
      const reply = await provider.feedback(request);
      const cost = costMicroUsd(reply.usage, prices);
      await ledger.record({
        ...base,
        outcome: "done",
        inputTokens: reply.usage.inputTokens,
        outputTokens: reply.usage.outputTokens,
        costMicroUsd: cost,
        result: {
          summary: reply.summary,
          strengths: reply.strengths,
          gaps: reply.gaps,
        },
      });
      log.info({ ...tags, ...reply.usage, costMicroUsd: cost }, "AI job done");
      return { id: job.id, status: "completed" };
    } catch (err) {
      if (!(err instanceof AiReplyError)) {
        // A bad key or request, which retrying won't fix
        log.error({ ...tags, ...described(err) }, "AI job gave up");
        return {
          id: job.id,
          status: "deadletter",
          output: { failure: "rejected" },
        };
      }
      const usage = err.usage ?? { inputTokens: 0, outputTokens: 0 };
      const cost = err.usage ? costMicroUsd(err.usage, prices) : 0;
      // A reply the provider sent may be billed, so it counts toward the cap
      if (err.usage) {
        await ledger.record({
          ...base,
          outcome: err.failure,
          ...usage,
          costMicroUsd: cost,
        });
      }
      const final = !err.retry || attempt > AI_RETRY.retryLimit;
      const details = {
        ...tags,
        failure: err.failure,
        category: err.category,
        ...usage,
        costMicroUsd: cost,
      };
      if (final) log.error(details, "AI job gave up");
      else log.warn(details, "AI job will retry");
      return {
        id: job.id,
        status: err.retry ? "failed" : "deadletter",
        output: { failure: err.failure },
      };
    }
  }

  return async (jobs: Job<AiJob>[]): Promise<JobResult[]> => {
    const results: JobResult[] = [];
    for (const job of jobs) results.push(await runOne(job));
    return results;
  };
}

export function startAiWorker(deps: AiWorkerDeps) {
  return deps.boss.work<AiJob>(
    deps.queue ?? AI_QUEUE,
    {
      perJobResults: true,
      // Runs a single job at once, so two jobs can't both slip under the cap
      localConcurrency: 1,
      batchSize: 1,
      notifyPollingIntervalSeconds: 5,
    },
    createAiHandler(deps),
  );
}
