import type { Usage } from "./provider.ts";

/** Why a reply couldn't be used, in words the job log and the learner can be given */
export type AiFailure =
  | "refused"
  | "cut_off"
  | "paused"
  | "unreadable"
  | "timed_out"
  | "unavailable";

/**
 * A reply that failed. When the provider answered, `usage` is set because it may
 * have been billed. `retry` says whether another try could help.
 */
export class AiReplyError extends Error {
  readonly failure: AiFailure;
  readonly usage: Usage | null;
  readonly retry: boolean;
  /** The refusal category, when the provider gave one */
  readonly category: string | null;

  constructor(
    failure: AiFailure,
    usage: Usage | null,
    retry: boolean,
    category: string | null = null,
  ) {
    super(`AI reply ${failure}`);
    this.name = AiReplyError.name;
    this.failure = failure;
    this.usage = usage;
    this.retry = retry;
    this.category = category;
  }
}
