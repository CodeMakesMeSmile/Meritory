import type {
  MarksResponse,
  PracticeEmailsBody,
  RecordResponse,
  StampsResponse,
} from "@meritory/contracts";

// Copied so the page doesn't bundle the schema library. A test keeps them equal.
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

async function call<T>(
  path: string,
  init: { method: "GET" | "PUT" | "POST"; body?: unknown } = { method: "GET" },
): Promise<RecordResult<T>> {
  let res: Response;
  try {
    res = await fetch(`/api/v1/me/${path}`, {
      method: init.method,
      cache: "no-store",
      headers:
        init.body === undefined
          ? undefined
          : { "content-type": "application/json" },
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

export function readRecord() {
  return call<RecordResponse>("record");
}

export function readMarks() {
  return call<MarksResponse>("marks");
}

export function readStamps() {
  return call<StampsResponse>("stamps");
}

/** Days a week from next Monday */
export function setPracticeGoal(goal: number) {
  return call<RecordResponse>("practice-goal", {
    method: "PUT",
    body: { goal },
  });
}

/** Turns the Monday summary or the goal reminder on or off */
export function setPracticeEmails(change: PracticeEmailsBody) {
  return call<RecordResponse>("practice-emails", {
    method: "PUT",
    body: change,
  });
}

/** Takes the week starting on that Monday as an Away week */
export function addAwayWeek(week: string) {
  return call<RecordResponse>("away-weeks", {
    method: "POST",
    body: { week },
  });
}
