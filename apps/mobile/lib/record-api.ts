import type {
  MarksResponse,
  RecordResponse,
  StampsResponse,
} from "@meritory/contracts";

// Copied so the phone doesn't bundle the schema library. A test keeps them equal.
export const AWAY_ERRORS = {
  notMonday: "away_week_not_monday",
  passed: "away_week_passed",
  tooFar: "away_week_too_far",
  quarterFull: "away_weeks_used",
} as const;

export type RecordResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      reason: "signed_out" | "offline" | "failed";
      /** The API's own message, when it refused the request */
      message?: string;
    };

export interface RecordApiOptions {
  /** Where the API answers, ending in /api/v1 */
  baseUrl: string;
  /** The phone's session cookie */
  headers: () => Record<string, string> | Promise<Record<string, string>>;
}

/** Days on record, marks, and stamps, read and changed the way the website does */
export function createRecordApi({ baseUrl, headers }: RecordApiOptions) {
  async function call<T>(
    path: string,
    init: { method: "GET" | "PUT" | "POST"; body?: unknown } = {
      method: "GET",
    },
  ): Promise<RecordResult<T>> {
    let res: Response;
    try {
      const cookie = await headers();
      res = await fetch(`${baseUrl}/me/${path}`, {
        method: init.method,
        cache: "no-store",
        // The phone sends its cookie itself
        credentials: "omit",
        headers:
          init.body === undefined
            ? cookie
            : { ...cookie, "content-type": "application/json" },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
    } catch {
      return { ok: false, reason: "offline" };
    }
    if (res.status === 401) return { ok: false, reason: "signed_out" };
    const data = (await res.json().catch(() => null)) as unknown;
    if (!res.ok || data === null) {
      const message = (data as { message?: unknown } | null)?.message;
      const code = (data as { code?: unknown } | null)?.code;
      // Only our own refusals have a message written for people
      const ours = Object.values(AWAY_ERRORS).some((known) => known === code);
      return {
        ok: false,
        reason: "failed",
        message: ours && typeof message === "string" ? message : undefined,
      };
    }
    return { ok: true, data: data as T };
  }

  return {
    readRecord() {
      return call<RecordResponse>("record");
    },

    readMarks() {
      return call<MarksResponse>("marks");
    },

    readStamps() {
      return call<StampsResponse>("stamps");
    },

    /** Days a week from next Monday */
    setPracticeGoal(goal: number) {
      return call<RecordResponse>("practice-goal", {
        method: "PUT",
        body: { goal },
      });
    },

    /** Takes the week starting on that Monday as an Away week */
    addAwayWeek(week: string) {
      return call<RecordResponse>("away-weeks", {
        method: "POST",
        body: { week },
      });
    },
  };
}

export type RecordApi = ReturnType<typeof createRecordApi>;
