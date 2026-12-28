import type {
  AccountSession,
  ErrorResponse,
  SessionsResponse,
} from "@meritory/contracts";

export type { AccountSession };

// Copied so the page doesn't bundle the schema library. A test keeps them equal.
export const SESSION_ERRORS = {
  confirmPassword: "confirm_password",
  currentSession: "current_session",
  wrongPassword: "wrong_password",
  lastMethod: "last_sign_in_method",
  ownerAccount: "owner_account",
} as const;

/** What a session request came back with, in terms the page acts on */
export type AccountResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; reason: "confirm_password" }
  | { ok: false; reason: "wrong_password" }
  | { ok: false; reason: "rate_limited"; retryAfter: string | null }
  | { ok: false; reason: "gone" }
  | { ok: false; reason: "last_method" }
  | { ok: false; reason: "owner_account" }
  | { ok: false; reason: "signed_out" }
  | { ok: false; reason: "failed" };

const BASE = "/api/v1/me";

async function call<T>(
  path: string,
  init: RequestInit = {},
): Promise<AccountResult<T>> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { cache: "no-store", ...init });
  } catch {
    return { ok: false, reason: "failed" };
  }
  if (res.ok) {
    const data = res.status === 204 ? undefined : await res.json();
    return { ok: true, data: data as T };
  }
  if (res.status === 401) return { ok: false, reason: "signed_out" };
  if (res.status === 404) return { ok: false, reason: "gone" };
  if (res.status === 429) {
    return {
      ok: false,
      reason: "rate_limited",
      retryAfter: res.headers.get("retry-after"),
    };
  }
  const body = (await res.json().catch(() => null)) as ErrorResponse | null;
  if (body?.code === SESSION_ERRORS.confirmPassword) {
    return { ok: false, reason: "confirm_password" };
  }
  if (body?.code === SESSION_ERRORS.wrongPassword) {
    return { ok: false, reason: "wrong_password" };
  }
  if (body?.code === SESSION_ERRORS.lastMethod) {
    return { ok: false, reason: "last_method" };
  }
  if (body?.code === SESSION_ERRORS.ownerAccount) {
    return { ok: false, reason: "owner_account" };
  }
  return { ok: false, reason: "failed" };
}

export function listSessions() {
  return call<SessionsResponse>("/sessions");
}

export function endSession(id: string) {
  return call(`/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function endOtherSessions() {
  return call<{ ended: number }>("/sessions/end-others", { method: "POST" });
}

export function unlinkProvider(provider: "github" | "google") {
  return call(`/sign-in-methods/${provider}`, { method: "DELETE" });
}

export function renamePasskey(id: string, name: string) {
  return call(`/passkeys/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

export function deletePasskey(id: string) {
  return call(`/passkeys/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** Deletes the account. The answer clears this browser's session cookies. */
export function deleteAccount() {
  return call("", { method: "DELETE" });
}

export function confirmPassword(password: string) {
  return call("/confirm-password", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password }),
  });
}

/** The name the API gives, kept only when it looks like one of ours */
const EXPORT_NAME = /filename="(meritory-export-\d{4}-\d{2}-\d{2}\.json)"/;

/** A copy of the learner's practice and recall data, as a file to save */
export async function downloadData(): Promise<
  AccountResult<{ file: Blob; name: string }>
> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/export`, { cache: "no-store" });
  } catch {
    return { ok: false, reason: "failed" };
  }
  if (res.status === 401) return { ok: false, reason: "signed_out" };
  if (res.status === 429) {
    return {
      ok: false,
      reason: "rate_limited",
      retryAfter: res.headers.get("retry-after"),
    };
  }
  if (!res.ok) return { ok: false, reason: "failed" };
  const disposition = res.headers.get("content-disposition") ?? "";
  const name = EXPORT_NAME.exec(disposition)?.[1] ?? "meritory-export.json";
  try {
    return { ok: true, data: { file: await res.blob(), name } };
  } catch {
    return { ok: false, reason: "failed" };
  }
}
