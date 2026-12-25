import type {
  FinishPracticeBody,
  PracticeListResponse,
  PracticeSession,
  PracticeTimeBody,
  PracticeTimeResponse,
  StartPracticeBody,
} from "@meritory/contracts";

import { hearServerClock } from "./server-clock";

export type PracticeOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; reason: "signed_out" | "offline" | "failed"; code?: string };

async function send<T>(
  path: string,
  init: { method: "GET" | "POST"; body?: unknown; keepalive?: boolean },
): Promise<PracticeOutcome<T>> {
  let res: Response;
  try {
    res = await fetch(`/api/v1/practice/${path}`, {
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
  // Every reply says what the server's clock reads, which a rehearsal counts down by
  hearServerClock(res.headers.get("date"));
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
  return { ok: true, value: data as T };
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
