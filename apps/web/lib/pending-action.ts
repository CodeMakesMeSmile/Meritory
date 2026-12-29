import {
  EMAIL_PATTERN,
  isProvider,
  type Provider,
} from "@meritory/contracts/sign-in-messages";

/** A sign-out waiting on "Confirm it's you", kept while the page visits GitHub or Google */
export type SessionAction = { kind: "one"; id: string } | { kind: "others" };

/** A change to the sign-in methods waiting the same way */
export type MethodAction =
  | { kind: "link" | "unlink"; provider: Provider }
  | { kind: "add-passkey" }
  | { kind: "delete-passkey"; id: string };

const SESSION_KEY = "meritory.pending-session-action";
const METHOD_KEY = "meritory.pending-method-action";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function save(key: string, action: object) {
  try {
    sessionStorage.setItem(key, JSON.stringify(action));
  } catch {
    // Without storage they press the button again after coming back
  }
}

// Reads and forgets, so nothing saved can run twice
function take(key: string): Record<string, unknown> | null {
  try {
    const raw = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    return JSON.parse(raw ?? "null") as Record<string, unknown> | null;
  } catch {
    return null;
  }
}

export function savePendingAction(action: SessionAction) {
  save(SESSION_KEY, action);
}

/** Reads and forgets the saved action. Anything malformed counts as nothing. */
export function takePendingAction(): SessionAction | null {
  const value = take(SESSION_KEY);
  if (value?.kind === "others") return { kind: "others" };
  if (
    value?.kind === "one" &&
    typeof value.id === "string" &&
    UUID.test(value.id)
  ) {
    return { kind: "one", id: value.id };
  }
  return null;
}

export function savePendingMethod(action: MethodAction) {
  save(METHOD_KEY, action);
}

/** Reads and forgets the saved change. Anything malformed counts as nothing. */
export function takePendingMethod(): MethodAction | null {
  const value = take(METHOD_KEY);
  if (
    (value?.kind === "link" || value?.kind === "unlink") &&
    isProvider(value.provider)
  ) {
    return { kind: value.kind, provider: value.provider };
  }
  if (value?.kind === "add-passkey") return { kind: "add-passkey" };
  if (
    value?.kind === "delete-passkey" &&
    typeof value.id === "string" &&
    UUID.test(value.id)
  ) {
    return { kind: "delete-passkey", id: value.id };
  }
  return null;
}

const DELETE_KEY = "meritory.pending-delete-account";

/** A deletion waiting on "Confirm it's you" with GitHub or Google */
export function savePendingDelete() {
  save(DELETE_KEY, { kind: "delete" });
}

/** Reads and forgets the saved deletion. Anything malformed counts as nothing. */
export function takePendingDelete(): boolean {
  return take(DELETE_KEY)?.kind === "delete";
}

const EMAIL_KEY = "meritory.pending-email-change";

/** An email change waiting on "Confirm it's you" with GitHub or Google */
export function savePendingEmail(email: string) {
  save(EMAIL_KEY, { email });
}

/** Reads and forgets the saved address. Anything malformed counts as nothing. */
export function takePendingEmail(): string | null {
  const value = take(EMAIL_KEY);
  return typeof value?.email === "string" && EMAIL_PATTERN.test(value.email)
    ? value.email
    : null;
}

const RESET_KEY = "meritory.pending-reset-progress";
// The content's own rule for ids, copied so the page doesn't bundle the schema library
const TRACK_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const LONGEST_ID = 80;

/** A reset waiting on "Confirm it's you" with GitHub or Google, for every track when trackId is null */
export function savePendingReset(trackId: string | null) {
  save(
    RESET_KEY,
    trackId === null ? { kind: "everything" } : { kind: "track", trackId },
  );
}

/** Reads and forgets the saved reset. Anything malformed counts as nothing. */
export function takePendingReset(): { trackId: string | null } | null {
  const value = take(RESET_KEY);
  if (value?.kind === "everything") return { trackId: null };
  if (
    value?.kind === "track" &&
    typeof value.trackId === "string" &&
    value.trackId.length <= LONGEST_ID &&
    TRACK_ID.test(value.trackId)
  ) {
    return { trackId: value.trackId };
  }
  return null;
}

/** Forgets every saved action, so one left from a cancelled or failed confirm can't run later */
export function clearPendingActions() {
  try {
    for (const key of [
      SESSION_KEY,
      METHOD_KEY,
      DELETE_KEY,
      EMAIL_KEY,
      RESET_KEY,
    ]) {
      sessionStorage.removeItem(key);
    }
  } catch {
    // Without storage nothing was saved
  }
}
