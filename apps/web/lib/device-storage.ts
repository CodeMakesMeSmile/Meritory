// Private windows and blocked site data throw, so every read and write can fail quietly

type Area = "local" | "session";

function area(which: Area): Storage | null {
  try {
    return which === "local" ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readStored(key: string, which: Area = "local") {
  try {
    return area(which)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeStored(
  key: string,
  value: string | null,
  which: Area = "local",
) {
  try {
    const storage = area(which);
    if (value === null) storage?.removeItem(key);
    else storage?.setItem(key, value);
  } catch {
    // The page works the same without it
  }
}

// What practice keeps in this browser: answers, code, rehearsals, open Debriefs, and time in use
const DRAFT_PREFIXES = [
  "meritory.practice.",
  "meritory.code.",
  "meritory.rehearsal.",
  "meritory.debrief.",
  "meritory.active.",
];

/** The language kept here before Settings, which sits among the code but isn't an answer */
export const OLD_LANGUAGE_KEY = "meritory.code.language";

function removeDrafts(goes: (key: string) => boolean) {
  try {
    const storage = window.localStorage;
    const keys = Array.from({ length: storage.length }, (_, i) =>
      storage.key(i),
    );
    for (const key of keys) {
      if (
        key &&
        DRAFT_PREFIXES.some((prefix) => key.startsWith(prefix)) &&
        goes(key)
      ) {
        storage.removeItem(key);
      }
    }
  } catch {
    // Blocked storage has nothing to clear
  }
}

/** Forgets this browser's drafts and where recall stopped, so the next person here doesn't see them */
export function clearDrafts() {
  removeDrafts(() => true);
  writeStoppedAt(null);
}

const MIXED = "mixed.";

/** Mixed practice keeps its drafts under its own name, then the track's */
const plainTrack = (name: string) =>
  name.startsWith(MIXED) ? name.slice(MIXED.length) : name;

/** The track a draft belongs to. No id has a dot, so the parts can't run together. */
function trackOf(key: string): string | null {
  const parts = key.split(".").slice(2);
  if (parts.length === 4 && parts[0] === "mixed") return parts[1] ?? null;
  return parts.length === 3 ? (parts[0] ?? null) : null;
}

const RESETS_KEY = "meritory.resets";
/** Stands for every track, and can't be a track's id */
const EVERY = "*";

/** When this browser last reset each track, in milliseconds */
function readResets(): Map<string, number> {
  try {
    const value: unknown = JSON.parse(readStored(RESETS_KEY) ?? "null");
    if (typeof value !== "object" || value === null) return new Map();
    return new Map(
      Object.entries(value).filter(([, at]) => Number.isSafeInteger(at)),
    );
  } catch {
    return new Map();
  }
}

/** When anything was last reset here, or 0 */
export function lastReset(): number {
  return Math.max(0, ...readResets().values());
}

function trackReset(track: string): number {
  const resets = readResets();
  return Math.max(resets.get(EVERY) ?? 0, resets.get(track) ?? 0);
}

/** Forgets what this browser kept for one track, or for every track when it's null. Settings stay. */
export function clearProgress(trackId: string | null, now = Date.now()) {
  // Noted first, so another tab can't write its copy back in between
  const resets = readResets();
  // Always later than the last one, even if the clock was set back
  resets.set(trackId ?? EVERY, Math.max(now, lastReset() + 1));
  writeStored(RESETS_KEY, JSON.stringify(Object.fromEntries(resets)));
  removeDrafts((key) =>
    trackId === null ? key !== OLD_LANGUAGE_KEY : trackOf(key) === trackId,
  );
  // One count covers every track, so it's wrong after any reset
  writeStoppedAt(null);
}

// The last reset each open practice page knew of when it loaded
const known = new Map<string, number>();

/** Keeps a draft, unless its track was reset after this page loaded the old one */
export function writeDraftFor(
  trackId: string,
  key: string,
  value: string | null,
) {
  const track = plainTrack(trackId);
  const loaded = known.get(track);
  if (value !== null && loaded !== undefined && loaded !== trackReset(track)) {
    return;
  }
  writeStored(key, value);
}

/** Calls back when another tab resets this track. Returns a function that stops watching. */
export function watchResets(trackId: string, onReset: () => void) {
  known.set(trackId, trackReset(trackId));
  const check = () => {
    if (known.get(trackId) !== trackReset(trackId)) onReset();
  };
  const seen = () => {
    if (document.visibilityState === "visible") check();
  };
  window.addEventListener("storage", check);
  // A sleeping or restored page may have missed the storage event
  window.addEventListener("pageshow", check);
  document.addEventListener("visibilitychange", seen);
  return () => {
    window.removeEventListener("storage", check);
    window.removeEventListener("pageshow", check);
    document.removeEventListener("visibilitychange", seen);
  };
}

const OWNER_KEY = "meritory.owner";

/** Drafts left by another account are forgotten, since a session can end without a sign out */
export function claimDrafts(userId: string) {
  const owner = readStored(OWNER_KEY);
  if (owner === userId) return;
  if (owner !== null) clearDrafts();
  writeStored(OWNER_KEY, userId);
}

const SHORTCUTS_KEY = "meritory.shortcuts";

/** Single-key shortcuts are on unless this browser turned them off */
export function shortcutsOn(): boolean {
  return readStored(SHORTCUTS_KEY) !== "off";
}

export function setShortcutsOn(on: boolean) {
  writeStored(SHORTCUTS_KEY, on ? null : "off");
}

const STOPPED_KEY = "meritory.recall.stopped";

export interface StoppedAt {
  done: number;
  total: number;
}

// A recall day starts at 4 a.m., so a count from before then is yesterday's
function recallDay(now: Date): string {
  const day = new Date(now.getTime() - 4 * 60 * 60 * 1000);
  return `${day.getFullYear()}-${day.getMonth() + 1}-${day.getDate()}`;
}

/** Where today's last sitting stopped, kept for this tab only */
export function readStoppedAt(now = new Date()): StoppedAt | null {
  const raw = readStored(STOPPED_KEY, "session");
  const match = raw
    ? /^(\d{1,4})\/(\d{1,4})@([\d-]{8,10})(?:~(\d{1,16}))?$/.exec(raw)
    : null;
  if (!match || match[3] !== recallDay(now)) return null;
  // A reset since then, maybe in another tab, cleared some of that count
  if (Number(match[4] ?? 0) !== lastReset()) return null;
  const done = Number(match[1]);
  const total = Number(match[2]);
  return done > 0 && done < total ? { done, total } : null;
}

export function writeStoppedAt(
  stopped: StoppedAt | null,
  now = new Date(),
  /** The last reset when the sitting began */
  reset = lastReset(),
) {
  writeStored(
    STOPPED_KEY,
    stopped
      ? `${stopped.done}/${stopped.total}@${recallDay(now)}${reset ? `~${reset}` : ""}`
      : null,
    "session",
  );
}
