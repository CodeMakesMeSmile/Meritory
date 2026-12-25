import type {
  ApproachBody,
  FinishPracticeBody,
  PracticeListResponse,
  PracticeSession,
  PracticeTimeBody,
  PracticeTimeResponse,
  RehearsalCodeBody,
  StartPracticeBody,
  SubmitRehearsalResponse,
} from "@meritory/contracts";

export type PracticeOutcome<T> =
  | {
      ok: true;
      value: T;
      /** How far this device's clock is ahead of the server's, when the reply said */
      clockAhead?: number;
    }
  | { ok: false; reason: "signed_out" | "offline" | "failed"; code?: string };

/**
 * Milliseconds this device's clock is ahead of the server's, from a reply's
 * Date header. That header is in whole seconds and the reply took time to
 * arrive, so the server's clock reads a little later than this makes it.
 */
export function clockAhead(
  date: string | null,
  deviceNow: number,
): number | undefined {
  const sent = date ? Date.parse(date) : Number.NaN;
  return Number.isNaN(sent) ? undefined : deviceNow - sent;
}

async function send<T>(
  path: string,
  init: { method: "GET" | "POST"; body?: unknown; keepalive?: boolean },
  area: "practice" | "code" = "practice",
): Promise<PracticeOutcome<T>> {
  let res: Response;
  try {
    res = await fetch(`/api/v1/${area}/${path}`, {
      method: init.method,
      cache: "no-store",
      headers:
        init.body === undefined
          ? undefined
          : { "content-type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      keepalive: init.keepalive,
    });
  } catch {
    return { ok: false, reason: "offline" };
  }
  const ahead = clockAhead(res.headers.get("date"), Date.now());
  if (res.status === 401) return { ok: false, reason: "signed_out" };
  if (res.status === 204) return { ok: true, value: null as T };
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // A body that isn't JSON counts as a failed request
  }
  if (!res.ok || data === null) {
    const code = (data as { code?: unknown } | null)?.code;
    return {
      ok: false,
      reason: "failed",
      code: typeof code === "string" ? code : undefined,
    };
  }
  return { ok: true, value: data as T, clockAhead: ahead };
}

/** Starts a session, or gets back the open one for this exercise and mode */
export function startPractice(body: StartPracticeBody) {
  return send<PracticeSession>("sessions", { method: "POST", body });
}

export function listPractice(trackId: string, exerciseId: string) {
  const query = new URLSearchParams({ trackId, exerciseId });
  return send<PracticeListResponse>(`sessions?${query}`, { method: "GET" });
}

export function getPractice(id: string) {
  return send<PracticeSession>(`sessions/${encodeURIComponent(id)}`, {
    method: "GET",
  });
}

export function lockPractice(id: string, answer: string) {
  return send<PracticeSession>(`sessions/${encodeURIComponent(id)}/lock`, {
    method: "POST",
    body: { answer },
  });
}

/** Keeps a rehearsal answer as written so far, also while the page is closing */
export function draftPractice(id: string, answer: string) {
  return send<null>(`sessions/${encodeURIComponent(id)}/draft`, {
    method: "POST",
    body: { answer },
    keepalive: true,
  });
}

/** Keeps a coding rehearsal's plan and cost, which opens its editor */
export function saveApproach(id: string, body: ApproachBody) {
  return send<PracticeSession>(`sessions/${encodeURIComponent(id)}/approach`, {
    method: "POST",
    body,
  });
}

/** Keeps a coding rehearsal's code as written so far, also while the page is closing */
export function draftCode(id: string, body: RehearsalCodeBody) {
  return send<null>(`sessions/${encodeURIComponent(id)}/code`, {
    method: "POST",
    body,
    keepalive: true,
  });
}

/** Locks a coding rehearsal's code, which runs its hidden tests once */
export function submitRehearsal(id: string, body: RehearsalCodeBody) {
  return send<SubmitRehearsalResponse>(
    `rehearsals/${encodeURIComponent(id)}/submit`,
    { method: "POST", body },
    "code",
  );
}

export function finishPractice(id: string, body: FinishPracticeBody) {
  return send<PracticeSession>(`sessions/${encodeURIComponent(id)}/finish`, {
    method: "POST",
    body,
  });
}

/** Adds time in use, sent so it still arrives when the page is closing */
export function savePracticeTime(id: string, body: PracticeTimeBody) {
  return send<PracticeTimeResponse>(`sessions/${encodeURIComponent(id)}/time`, {
    method: "POST",
    body,
    keepalive: true,
  });
}
