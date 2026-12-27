import {
  type AiProvider,
  AiReplyError,
  type ChecklistRequest,
  costMicroUsd,
  MAX_REPLY_TOKENS,
  type Prices,
  quotedFrom,
} from "@meritory/ai";
import type { Kit, KitExercise, KitSample } from "./kit.ts";
import { namedParts } from "./parts.ts";

/** The part of a provider the test uses, so a fake can stand in */
export type Scorer = Pick<AiProvider, "model" | "checklist">;

/** Whether the model sees the whole model answer, or only the parts the points name */
export type Context = "whole" | "parts";

/** A mark with whether its quote is really in the answer, which only a met point needs */
export type CheckedMark = {
  id: string;
  met: boolean;
  quote: string;
  quoteFound: boolean | null;
};

/** One scoring of one sample, with every try it took */
export type CallRecord = {
  sample: string;
  exercise: string;
  /** From 1 */
  run: number;
  model: string;
  /** "done", or why no marks came back */
  outcome: string;
  /** Requests sent, retries included */
  tries: number;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
  latencyMs: number;
  marks: CheckedMark[] | null;
};

/** Why a run ended before every call was made */
export type Stopped = "cap" | "failing" | "rejected";

export type RunResult = {
  calls: CallRecord[];
  planned: number;
  stopped: Stopped | null;
  /** What the replies cost, from their token counts */
  spentMicroUsd: number;
  /** Set against the cap for tries that got no reply, since some may be billed anyway */
  heldMicroUsd: number;
};

export interface RunLog {
  info(line: string): void;
  error(line: string): void;
}

export interface RunDeps {
  scorer: Scorer;
  prices: Prices;
  /** The most the run may spend, in millionths of a dollar */
  capMicroUsd: number;
  runs: number;
  context: Context;
  log: RunLog;
  /** Milliseconds from any fixed start */
  clock: () => number;
  sleep: (ms: number) => Promise<void>;
  /** Called after every call, so a crash loses nothing that was paid for */
  save?: (result: RunResult) => Promise<void>;
}

/** Tries for one call when the failure is one that another try could fix */
export const MAX_TRIES = 3;

/** Calls that may fail one after another before the run gives up on the provider */
export const MAX_FAILED_IN_A_ROW = 5;

/** Allowed for the instructions, the tags, and the reply's format, on top of the text sent */
const OVERHEAD_TOKENS = 3_000;

export function requestFor(
  exercise: KitExercise,
  sample: KitSample,
  context: Context,
): ChecklistRequest {
  return {
    statement: exercise.statement,
    modelAnswer:
      context === "whole"
        ? exercise.answer
        : namedParts(
            exercise.answer,
            exercise.points.map((point) => point.answer),
          ),
    points: exercise.points.map(({ id, text }) => ({ id, text })),
    submission: sample.text,
  };
}

/** A token is never shorter than a byte, so the bytes sent are the most tokens they can be */
export function worstCaseTokens(request: ChecklistRequest): number {
  const sent = [
    request.statement,
    request.modelAnswer,
    request.submission,
    ...request.points.flatMap((point) => [point.id, point.text]),
  ];
  return (
    sent.reduce((sum, text) => sum + Buffer.byteLength(text, "utf8"), 0) +
    OVERHEAD_TOKENS
  );
}

/** The most one try can cost, which the cap must have room for before it's sent */
export function worstCaseMicroUsd(
  request: ChecklistRequest,
  prices: Prices,
): number {
  return costMicroUsd(
    {
      inputTokens: worstCaseTokens(request),
      outputTokens: MAX_REPLY_TOKENS,
    },
    prices,
  );
}

/** Every request the run would send, in the order it sends them */
export function plannedCalls(kit: Kit, runs: number, context: Context) {
  const exercises = new Map(kit.exercises.map((e) => [e.id, e]));
  const calls: { run: number; sample: KitSample; request: ChecklistRequest }[] =
    [];
  // A whole run at a time, so a run that's stopped early still has complete earlier runs
  for (let run = 1; run <= runs; run += 1) {
    for (const sample of kit.samples) {
      const exercise = exercises.get(sample.exercise);
      if (!exercise) continue;
      calls.push({
        run,
        sample,
        request: requestFor(exercise, sample, context),
      });
    }
  }
  return calls;
}

// Only the error's name and status, since a message could repeat what was sent
function described(err: unknown): string {
  const { name, status } = (err ?? {}) as { name?: unknown; status?: unknown };
  const label = typeof name === "string" ? name : "unknown error";
  return typeof status === "number" ? `${label} (status ${status})` : label;
}

const dollars = (microUsd: number) => `$${(microUsd / 1_000_000).toFixed(4)}`;

/**
 * Scores every sample `runs` times, one call after another. The cap is checked
 * before each try against what's spent so far plus the most the try could
 * cost. A reply that can't be used is recorded as failed and never patched.
 */
export async function runCalls(kit: Kit, deps: RunDeps): Promise<RunResult> {
  const { scorer, prices, log } = deps;
  const planned = plannedCalls(kit, deps.runs, deps.context);
  const result: RunResult = {
    calls: [],
    planned: planned.length,
    stopped: null,
    spentMicroUsd: 0,
    heldMicroUsd: 0,
  };
  let failedInARow = 0;

  for (const { run, sample, request } of planned) {
    const worst = worstCaseMicroUsd(request, prices);
    const call: CallRecord = {
      sample: sample.id,
      exercise: sample.exercise,
      run,
      model: scorer.model,
      outcome: "not sent",
      tries: 0,
      inputTokens: 0,
      outputTokens: 0,
      costMicroUsd: 0,
      latencyMs: 0,
      marks: null,
    };
    const bill = (usage: { inputTokens: number; outputTokens: number }) => {
      const cost = costMicroUsd(usage, prices);
      call.inputTokens += usage.inputTokens;
      call.outputTokens += usage.outputTokens;
      call.costMicroUsd += cost;
      result.spentMicroUsd += cost;
    };

    while (call.tries < MAX_TRIES) {
      const used = result.spentMicroUsd + result.heldMicroUsd;
      if (used + worst > deps.capMicroUsd) {
        result.stopped = "cap";
        break;
      }
      call.tries += 1;
      const started = deps.clock();
      try {
        const reply = await scorer.checklist(request);
        call.latencyMs += Math.round(deps.clock() - started);
        bill(reply.usage);
        call.outcome = "done";
        call.marks = reply.marks.map((mark) => ({
          ...mark,
          quoteFound: mark.met ? quotedFrom(sample.text, mark.quote) : null,
        }));
        break;
      } catch (err) {
        call.latencyMs += Math.round(deps.clock() - started);
        if (!(err instanceof AiReplyError)) {
          // A bad key or request fails every call, so the run ends here
          call.outcome = "rejected";
          result.stopped = "rejected";
          log.error(`The provider refused the request: ${described(err)}`);
          break;
        }
        call.outcome = err.failure;
        if (err.usage) bill(err.usage);
        else result.heldMicroUsd += worst;
        if (!err.retry || call.tries === MAX_TRIES) break;
        // Longer each time, with some randomness, on top of the client's own waits
        await deps.sleep(1000 * 2 ** call.tries * (1 + Math.random() / 2));
      }
    }

    if (call.tries > 0) {
      result.calls.push(call);
      await deps.save?.(result);
      log.info(
        `run ${run} of ${deps.runs}, sample ${sample.id}: ${call.outcome}, ` +
          `${call.inputTokens} tokens in, ${call.outputTokens} out, ` +
          `${dollars(call.costMicroUsd)}, ${call.latencyMs} ms`,
      );
    }
    if (result.stopped) break;

    failedInARow = call.outcome === "done" ? 0 : failedInARow + 1;
    if (failedInARow >= MAX_FAILED_IN_A_ROW) {
      result.stopped = "failing";
      break;
    }
  }
  return result;
}
