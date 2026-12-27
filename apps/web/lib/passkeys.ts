import type { ErrorResponse } from "@meritory/contracts";
import {
  PASSKEY_MESSAGES,
  SIGN_IN_MESSAGES,
  waitMessage,
} from "@meritory/contracts/sign-in-messages";
import {
  type AuthenticationResponseJSON,
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
  WebAuthnError,
} from "@simplewebauthn/browser";
import { useSyncExternalStore } from "react";

const BASE = "/api/v1/auth/passkey";
/** Sign in waits for these requests, so one that hangs can't hold it up for long */
const TIMEOUT_MS = 15_000;

const subscribe = () => () => {};

/** True on the server, so the button doesn't jump in for the many browsers that can */
export function usePasskeySupport() {
  return useSyncExternalStore(subscribe, browserSupportsWebAuthn, () => true);
}

export const passkeySuggestionsSupported = browserSupportsWebAuthnAutofill;

type Refusal =
  | { ok: false; reason: "rate_limited"; retryAfter: string | null }
  | { ok: false; reason: "offline" }
  | { ok: false; reason: "failed" }
  | { ok: false; reason: "refused"; status: number; code?: string };

async function request<T>(
  path: string,
  response?: object,
): Promise<{ ok: true; data: T } | Refusal> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(response && {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ response }),
      }),
    });
  } catch {
    return { ok: false, reason: "offline" };
  }
  const body = await res.json().catch(() => null);
  if (res.ok && body) return { ok: true, data: body as T };
  if (res.status === 429) {
    const retryAfter = res.headers.get("x-retry-after");
    return { ok: false, reason: "rate_limited", retryAfter };
  }
  // An answer cut off halfway is no use either
  if (res.ok || res.status >= 500) return { ok: false, reason: "failed" };
  const { code } = (body ?? {}) as Partial<ErrorResponse>;
  return { ok: false, reason: "refused", status: res.status, code };
}

const LAST_TAB_KEY = "meritory.passkey-tab";
const thisTab = Math.random().toString(36).slice(2);

function rememberTab() {
  try {
    localStorage.setItem(LAST_TAB_KEY, thisTab);
  } catch {
    // Without storage, a second tab costs one more try
  }
}

/** Every tab shares the cookie that comes with the options, so only the last tab to ask can use it */
export function anotherTabAsked() {
  try {
    const last = localStorage.getItem(LAST_TAB_KEY);
    return last !== null && last !== thisTab;
  } catch {
    return false;
  }
}

// Each set of options comes with a cookie that replaces the last one, so they're asked for in turn
let lastOptions: Promise<unknown> = Promise.resolve();
let turn = 0;

/** Null when a newer request took over while this one waited */
async function askForOptions<T>(path: string) {
  turn += 1;
  const mine = turn;
  const asked = lastOptions.then(() => {
    rememberTab();
    return request<T>(path);
  });
  lastOptions = asked;
  const options = await asked;
  return mine === turn ? options : null;
}

/** Drops whatever the browser is still offering or asking */
export function cancelPasskeyPrompt() {
  turn += 1;
  WebAuthnAbortService.cancelCeremony();
}

export type PasskeySignInFailure =
  | { ok: false; reason: "unfinished" | "gone" | "other_account" }
  | Exclude<Refusal, { reason: "refused" }>;

/**
 * Asks the device for a passkey. With `suggest`, nothing opens. The browser
 * offers saved passkeys under the email field, and this waits for a pick.
 */
export async function pickPasskey(
  suggest = false,
): Promise<
  | { ok: true; response: AuthenticationResponseJSON }
  | PasskeySignInFailure
  | { ok: false; reason: "replaced" }
> {
  const options = await askForOptions<
    Parameters<typeof startAuthentication>[0]["optionsJSON"]
  >("/generate-authenticate-options");
  if (!options) return { ok: false, reason: "replaced" };
  if (!options.ok) {
    return options.reason === "refused"
      ? { ok: false, reason: "failed" }
      : options;
  }
  try {
    const response = await startAuthentication({
      optionsJSON: options.data,
      useBrowserAutofill: suggest,
    });
    return { ok: true, response };
  } catch {
    // Browsers report a cancel, a timeout, and a failure the same way
    return { ok: false, reason: "unfinished" };
  }
}

/** Trades the device's answer for a session, and says whose it is */
export async function signInWithPasskey(
  response: AuthenticationResponseJSON,
): Promise<{ ok: true; account: string } | PasskeySignInFailure> {
  const result = await request<{ user: { id: string } }>(
    "/verify-authentication",
    response,
  );
  if (result.ok) return { ok: true, account: result.data.user.id };
  if (result.reason !== "refused") return result;
  if (result.code === "PASSKEY_NOT_FOUND") return { ok: false, reason: "gone" };
  if (result.code === "PASSKEY_OTHER_ACCOUNT") {
    return { ok: false, reason: "other_account" };
  }
  return { ok: false, reason: "unfinished" };
}

export interface PasskeyNotice {
  tone: "info" | "danger";
  text: string;
}

export function passkeySignInNotice(
  failure: PasskeySignInFailure,
  unfinished: string = PASSKEY_MESSAGES.unfinished,
): PasskeyNotice {
  switch (failure.reason) {
    case "unfinished":
      return { tone: "info", text: unfinished };
    case "gone":
      return { tone: "info", text: PASSKEY_MESSAGES.gone };
    case "other_account":
      return { tone: "info", text: PASSKEY_MESSAGES.otherAccount };
    case "rate_limited":
      return { tone: "danger", text: waitMessage(failure.retryAfter) };
    case "offline":
      return { tone: "danger", text: SIGN_IN_MESSAGES.offline };
    case "failed":
      return { tone: "danger", text: SIGN_IN_MESSAGES.failed };
  }
}

export type AddPasskeyResult =
  | { ok: true; passkey: { id: string; name: string } }
  | {
      ok: false;
      reason: "confirm_password" | "signed_out" | "already" | "limit";
    }
  | { ok: false; reason: "rate_limited"; retryAfter: string | null }
  // Cancelled, timed out, refused, or offline, and either way nothing was saved
  | { ok: false; reason: "not_added" };

function whyNotAdded(refusal: Refusal): AddPasskeyResult {
  if (refusal.reason === "rate_limited") return refusal;
  if (refusal.reason === "refused") {
    if (refusal.code === "confirm_password") {
      return { ok: false, reason: "confirm_password" };
    }
    if (refusal.code === "PASSKEY_LIMIT_REACHED") {
      return { ok: false, reason: "limit" };
    }
    if (refusal.status === 401) return { ok: false, reason: "signed_out" };
  }
  return { ok: false, reason: "not_added" };
}

/** Has the device make a passkey, then saves it on the account */
export async function addPasskey(): Promise<AddPasskeyResult> {
  const options = await askForOptions<
    Parameters<typeof startRegistration>[0]["optionsJSON"]
  >("/generate-register-options");
  if (!options) return { ok: false, reason: "not_added" };
  if (!options.ok) return whyNotAdded(options);
  let response: object;
  try {
    response = await startRegistration({ optionsJSON: options.data });
  } catch (error) {
    return {
      ok: false,
      reason:
        error instanceof WebAuthnError &&
        error.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED"
          ? "already"
          : "not_added",
    };
  }
  const saved = await request<{ id: string; name: string }>(
    "/verify-registration",
    response,
  );
  return saved.ok ? { ok: true, passkey: saved.data } : whyNotAdded(saved);
}
