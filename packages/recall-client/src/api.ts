import type {
  InterviewDateResponse,
  JobsResponse,
  LearnerSettingsValues,
  MeResponse,
  MistakeRecallBody,
  MistakeRecallResponse,
  MistakesResponse,
  PlanResponse,
  ProgressResponse,
  RecallAheadResponse,
  RecallDueResponse,
  RecallRating,
  RecallSessionResponse,
  RecordReviewResponse,
  ResetCountsResponse,
  ResetProgressBody,
  SettingsBody,
  SettingsResponse,
  SkillsResponse,
  StartChapterResponse,
  TimeZonesResponse,
  TodayResponse,
  UndoReviewResponse,
} from "@meritory/contracts";
import type { ResetTarget } from "./reset.ts";

export type {
  LearnerSettingsValues,
  RecallRating,
  RecallSessionResponse,
  SettingsBody,
  SettingsResponse,
};
export type RecallSessionCard = RecallSessionResponse["cards"][number];

/** What a recall request came back with, in terms the page acts on */
export type RecallResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      reason: "signed_out" | "failed";
      code?: string;
      /** Each setting the API turned down, by its path */
      problems?: SettingProblem[];
      /** The API turned it down for good, so sending it again gets the same answer */
      refused?: boolean;
    };

export interface RecallApiOptions {
  /** Where the API answers, the same origin's /api/v1 unless given */
  baseUrl?: string;
  /** Headers for every request, such as the phone's session cookie */
  headers?: () => Record<string, string> | Promise<Record<string, string>>;
  /** The phone sends its cookie itself, so it passes "omit" */
  credentials?: RequestInit["credentials"];
}

export interface SettingProblem {
  field: string;
  message: string;
}

/** The API's own error code, such as undo_expired, and any settings it turned down */
async function errorBody(
  res: Response,
): Promise<{ code?: string; problems?: SettingProblem[] }> {
  try {
    const body = (await res.json()) as {
      code?: unknown;
      problems?: unknown;
    } | null;
    const code = typeof body?.code === "string" ? body.code : undefined;
    const problems = Array.isArray(body?.problems)
      ? body.problems.filter(
          (p): p is SettingProblem =>
            typeof p?.field === "string" && typeof p?.message === "string",
        )
      : undefined;
    return { ...(code ? { code } : {}), ...(problems ? { problems } : {}) };
  } catch {
    return {};
  }
}

/** The longest time on one card the API accepts, which a card left open overnight can pass */
export const MAX_DURATION_MS = 86_400_000;

export interface ReviewToSave {
  /** Made once per answer, so Save again can't count it twice */
  id: string;
  card: RecallSessionCard;
  rating: RecallRating;
  answeredAt: Date;
  durationMs: number;
}

/** The review code from RECALL_ERRORS, kept here so pages don't load the API schemas */
export const REVIEW_ERRORS = { undone: "review_undone" } as const;

/**
 * What the review route answers when a rating can never be saved: its card is
 * gone, its chapter was never started, its id was used, or its body is wrong.
 * Never the plain "not_found", which an address that doesn't exist answers too.
 */
export const REVIEW_NEVER_SAVES: readonly string[] = [
  "recall_card_gone",
  "recall_not_started",
  "review_id_reused",
  "validation_failed",
];

/** The same for a mistake recall: a reset cleared it, its step has moved on, its id was used, or its body is wrong */
export const RECALL_NEVER_SAVES: readonly string[] = [
  "mistake_gone",
  "mistake_not_due",
  "mistake_recall_id_reused",
  "validation_failed",
];

/** True only for the API's own answer that this rating can't ever be saved, so any other refusal is worth another try */
export function neverSaves(
  result: RecallResult<unknown>,
  codes = REVIEW_NEVER_SAVES,
): boolean {
  return (
    !result.ok &&
    result.refused === true &&
    result.code !== undefined &&
    codes.includes(result.code)
  );
}

const DEFAULT_BASE = "/api/v1";

/** Asks for the company cards too, with their words */
const COMPANY = "company=true";

export function createRecallApi(options: RecallApiOptions = {}) {
  const base = options.baseUrl ?? DEFAULT_BASE;

  async function call<T>(
    path: string,
    init: RequestInit = {},
  ): Promise<RecallResult<T>> {
    let res: Response;
    try {
      const extra = options.headers ? await options.headers() : {};
      res = await fetch(`${base}${path}`, {
        cache: "no-store",
        ...(options.credentials ? { credentials: options.credentials } : {}),
        ...init,
        headers: { ...extra, ...(init.headers as Record<string, string>) },
      });
    } catch {
      return { ok: false, reason: "failed" };
    }
    if (res.status === 401) return { ok: false, reason: "signed_out" };
    if (!res.ok) {
      // A timeout or a rate limit can pass on a later try
      const refused =
        res.status >= 400 &&
        res.status < 500 &&
        res.status !== 408 &&
        res.status !== 429;
      return {
        ok: false,
        reason: "failed",
        ...(await errorBody(res)),
        ...(refused ? { refused } : {}),
      };
    }
    const data = res.status === 204 ? undefined : await res.json();
    return { ok: true, data: data as T };
  }

  const json = (body: unknown): RequestInit => ({
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  return {
    /** With company, cards from the learner's jobs come too, for a client that can show them */
    loadSession(options: { company?: boolean } = {}) {
      return call<RecallSessionResponse>(
        `/recall/session${options.company ? `?${COMPANY}` : ""}`,
      );
    },

    /** The next 7 days of recall, for a phone to keep in case it goes offline */
    loadAhead() {
      return call<RecallAheadResponse>(`/recall/ahead?${COMPANY}`);
    },

    /** The account, with whether it gets the lessons */
    loadMe() {
      return call<MeResponse>("/me");
    },

    loadJobs() {
      return call<JobsResponse>("/jobs");
    },

    loadPlan(jobId: string) {
      return call<PlanResponse>(`/jobs/${encodeURIComponent(jobId)}/plan`);
    },

    loadDue() {
      return call<RecallDueResponse>("/recall/due");
    },

    loadToday() {
      return call<TodayResponse>("/today");
    },

    startChapter(trackId: string, chapterId: string) {
      const path = `/recall/tracks/${encodeURIComponent(trackId)}/chapters/${encodeURIComponent(chapterId)}/start`;
      return call<StartChapterResponse>(path, { method: "POST" });
    },

    /** The saved rating, or null when a retry finds it was undone, so it no longer counts */
    async saveReview(
      review: ReviewToSave,
      /** A signal lets the caller give up on a request that stalls */
      options: { signal?: AbortSignal } = {},
    ): Promise<RecallResult<RecordReviewResponse | null>> {
      const result = await call<RecordReviewResponse>("/recall/reviews", {
        method: "POST",
        ...(options.signal ? { signal: options.signal } : {}),
        ...json({
          id: review.id,
          trackId: review.card.trackId,
          chapterId: review.card.chapterId,
          cardId: review.card.cardId,
          cardVersion: review.card.version,
          rating: review.rating,
          answeredAt: review.answeredAt.toISOString(),
          ...(review.card.addedAt ? { addedAt: review.card.addedAt } : {}),
          durationMs: Math.min(
            MAX_DURATION_MS,
            Math.max(0, Math.round(review.durationMs)),
          ),
        }),
      });
      if (!result.ok && result.code === REVIEW_ERRORS.undone) {
        return { ok: true, data: null };
      }
      return result;
    },

    undoReview(id: string, options: { signal?: AbortSignal } = {}) {
      return call<UndoReviewResponse>(
        `/recall/reviews/${encodeURIComponent(id)}/undo`,
        {
          method: "POST",
          ...(options.signal ? { signal: options.signal } : {}),
        },
      );
    },

    loadMistakes() {
      return call<MistakesResponse>("/mistakes");
    },

    loadProgress() {
      return call<ProgressResponse>("/progress");
    },

    loadSkills(trackId: string) {
      return call<SkillsResponse>(
        `/tracks/${encodeURIComponent(trackId)}/skills`,
      );
    },

    /** A retry sends the same body, so it counts once */
    saveMistakeRecall(
      mistakeId: string,
      body: MistakeRecallBody,
      /** A signal lets the caller give up on a request that stalls */
      options: { signal?: AbortSignal } = {},
    ) {
      return call<MistakeRecallResponse>(
        `/mistakes/${encodeURIComponent(mistakeId)}/recalls`,
        {
          method: "POST",
          ...(options.signal ? { signal: options.signal } : {}),
          ...json(body),
        },
      );
    },

    saveTimeZone(timeZone: string) {
      return call<undefined>("/me/time-zone", {
        method: "PUT",
        ...json({ timeZone }),
      });
    },

    loadInterviewDate() {
      return call<InterviewDateResponse>("/me/interview-date");
    },

    loadSettings() {
      return call<SettingsResponse>("/me/settings");
    },

    /** Changes only the settings sent, and nothing unless every one is in range */
    saveSettings(change: SettingsBody) {
      return call<SettingsResponse>("/me/settings", {
        method: "PUT",
        ...json(change),
      });
    },

    loadTimeZones() {
      return call<TimeZonesResponse>("/time-zones");
    },

    resetSettings() {
      return call<SettingsResponse>("/me/settings/reset", { method: "POST" });
    },

    /** What a reset would clear, for each track and for everything */
    loadResetCounts() {
      return call<ResetCountsResponse>("/me/progress");
    },

    /** Clears a track, or everything, for good. The owner sends no typed words. */
    resetProgress(target: ResetTarget, confirm?: string) {
      const body: ResetProgressBody = {
        ...(target.scope === "track"
          ? { trackId: target.trackId }
          : { everything: true as const }),
        ...(confirm === undefined ? {} : { confirm }),
      };
      return call<undefined>("/me/progress/reset", {
        method: "POST",
        ...json(body),
      });
    },
  };
}

export type RecallApi = ReturnType<typeof createRecallApi>;
