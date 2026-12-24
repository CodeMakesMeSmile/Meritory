import {
  type AiProvider,
  AiReplyError,
  costMicroUsd,
  type Prices,
  type Usage,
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

/** Calls the provider for the job's kind, and keeps only what the app reads back */
async function ask(
  provider: AiProvider,
  job: AiJob,
): Promise<{ usage: Usage; result: unknown }> {
  if (job.kind === "company") {
    const reply = await provider.company(job.request);
    return { usage: reply.usage, result: { facts: reply.facts } };
  }
  if (job.kind === "requirements") {
    const reply = await provider.requirements(job.request);
    return {
      usage: reply.usage,
      result: { requirements: reply.requirements },
    };
  }
  const reply = await provider.feedback(job.request);
  return {
    usage: reply.usage,
    result: {
      summary: reply.summary,
      strengths: reply.strengths,
      gaps: reply.gaps,
    },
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
    const { kind, userId } = job.data;
    const attempt = job.retryCount + 1;
    const tags = { jobId: job.id, kind, attempt };

    // A retry after a reply that was already used costs nothing more
    if (await ledger.finished(job.id)) {
      log.info(tags, "AI job already done");
      return { id: job.id, status: "completed" };
    }
    const base = {
      jobId: job.id,
      attempt,
      userId,
      kind,
      model: provider.model,
    };
    // A failure with no reply costs nothing, but the app still needs to hear the job ended
    const giveUp = (outcome: string) =>
      ledger.record({
        ...base,
        outcome,
        inputTokens: 0,
        outputTokens: 0,
        costMicroUsd: 0,
        final: true,
      });

    const spent = await ledger.spentSince(monthStart(now()));
    if (spent >= settings.monthlyCapMicroUsd) {
      log.warn(
        { ...tags, spentMicroUsd: spent },
        "AI cap reached, job not sent",
      );
      await giveUp("cap_reached");
      return {
        id: job.id,
        status: "deadletter",
        output: { failure: "cap_reached" },
      };
    }

    try {
      const { usage, result } = await ask(provider, job.data);
      const cost = costMicroUsd(usage, prices);
      await ledger.record({
        ...base,
        outcome: "done",
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        webSearches: usage.webSearches ?? 0,
        costMicroUsd: cost,
        result,
        final: true,
      });
      log.info({ ...tags, ...usage, costMicroUsd: cost }, "AI job done");
      return { id: job.id, status: "completed" };
    } catch (err) {
      if (!(err instanceof AiReplyError)) {
        // A bad key or request, which retrying won't fix
        log.error({ ...tags, ...described(err) }, "AI job gave up");
        await giveUp("rejected");
        return {
          id: job.id,
          status: "deadletter",
          output: { failure: "rejected" },
        };
      }
      const usage = err.usage ?? { inputTokens: 0, outputTokens: 0 };
      const cost = err.usage ? costMicroUsd(err.usage, prices) : 0;
      const final = !err.retry || attempt > AI_RETRY.retryLimit;
      // A reply the provider sent may be billed, so it counts toward the cap
      if (err.usage || final) {
        await ledger.record({
          ...base,
          outcome: err.failure,
          ...usage,
          costMicroUsd: cost,
          final,
        });
      }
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
