import type { MistakeRecallBody } from "@meritory/contracts";
import {
  MISTAKE_RATING_LABELS,
  neverSaves,
  RATING_LABELS,
  RECALL_NEVER_SAVES,
  type RecallApi,
  type RecallResult,
  type ReviewToSave,
  UNDO_ERRORS,
} from "@meritory/recall-client";

/** Where the phone keeps reviews that didn't reach the API yet */
export interface WaitingStore {
  /** Null when there's no file, and a throw when it's there but can't be read */
  read(): Promise<string | null>;
  /** Swaps the whole file, so a write cut short leaves the last good one */
  write(text: string): Promise<void>;
  /** Moves a file that can't be used out of the way, so nothing writes over it */
  setAside(): Promise<void>;
  /** Removes what nothing will read again: a damaged file, and a write that was cut short */
  tidy(): Promise<void>;
  /** Removes the file, and any that was set aside */
  remove(): Promise<void>;
}

/** The few file steps the store is built from, which the phone and the tests each supply */
export interface WaitingDisk {
  exists(name: string): boolean;
  text(name: string): Promise<string>;
  write(name: string, text: string): Promise<void>;
  /** Takes the place of any file already at `to` */
  move(from: string, to: string): Promise<void>;
  delete(name: string): void;
}

export const WAITING_FILES = {
  kept: "waiting-reviews.json",
  next: "waiting-reviews.next.json",
  aside: "waiting-reviews.damaged.json",
} as const;

/** Writes go to a second file that is then moved over the first, so the first is never half written */
export function createWaitingStore(
  disk: WaitingDisk,
  files: Record<keyof typeof WAITING_FILES, string> = WAITING_FILES,
): WaitingStore {
  const { kept, next, aside } = files;
  return {
    async read() {
      if (disk.exists(kept)) return disk.text(kept);
      if (!disk.exists(next)) return null;
      // A swap that stopped after the old file went and before the new one arrived
      await disk.move(next, kept);
      return disk.text(kept);
    },
    async write(text) {
      await disk.write(next, text);
      await disk.move(next, kept);
    },
    async setAside() {
      // A leftover swap file would be read as the list once this one has gone
      if (disk.exists(next)) disk.delete(next);
      if (disk.exists(kept)) await disk.move(kept, aside);
    },
    async tidy() {
      if (disk.exists(aside)) disk.delete(aside);
      if (disk.exists(kept) && disk.exists(next)) disk.delete(next);
    },
    async remove() {
      // The swap file goes first, since alone it would be read as the list
      for (const name of [next, kept, aside]) {
        if (disk.exists(name)) disk.delete(name);
      }
    },
  };
}

/** How a mistake's recall went, for the API to count on the day it was given */
export interface RecallToSave
  extends Pick<MistakeRecallBody, "id" | "step" | "rating"> {
  mistakeId: string;
  answeredAt: Date;
}

/** Every answer the phone holds until the API has it */
export interface Held {
  reviews: ReviewToSave[];
  recalls: RecallToSave[];
}

/** An answer as a file holds it */
type InFile<T> = Omit<T, "answeredAt"> & { answeredAt: string };
export type Kept = InFile<ReviewToSave>;
export type KeptRecall = InFile<RecallToSave>;

const VERSION = 1;

interface Saved {
  /** The file's layout, so a build that can't read it sets it aside */
  version: typeof VERSION;
  /** The account these answers belong to, so no other account sends them */
  userId: string;
  reviews: Kept[];
  /** In the order they were given, since a mistake's next step waits for the one before */
  recalls: KeptRecall[];
  /** Answers taken back here that the API may already have, so it's told too */
  undos: string[];
  /** The latest answer this phone saved that earned a mark */
  markedAt: string | null;
}

const empty = (userId: string): Saved => ({
  version: VERSION,
  userId,
  reviews: [],
  recalls: [],
  undos: [],
  markedAt: null,
});

const DAY_MS = 86_400_000;

/** How long one held review may take to send before the pass gives up on it */
export const SEND_TIMEOUT_MS = 10_000;

/** The API gives a mark when the card was due by the time it was answered */
export const earnsMark = (review: ReviewToSave) =>
  new Date(review.card.dueAt).getTime() <= review.answeredAt.getTime();

const sameCard = (a: ReviewToSave, b: ReviewToSave) =>
  a.card.trackId === b.card.trackId &&
  a.card.chapterId === b.card.chapterId &&
  a.card.cardId === b.card.cardId;

const isTime = (value: unknown): value is string =>
  typeof value === "string" && !Number.isNaN(new Date(value).getTime());

/** Checks everything a send and today's square read from a held review */
export function isKept(value: unknown): value is Kept {
  if (typeof value !== "object" || value === null) return false;
  const kept = value as Record<string, unknown>;
  if (typeof kept.card !== "object" || kept.card === null) return false;
  const card = kept.card as Record<string, unknown>;
  return (
    typeof kept.id === "string" &&
    kept.id !== "" &&
    typeof kept.rating === "string" &&
    Object.hasOwn(RATING_LABELS, kept.rating) &&
    isTime(kept.answeredAt) &&
    typeof kept.durationMs === "number" &&
    Number.isFinite(kept.durationMs) &&
    typeof card.trackId === "string" &&
    typeof card.chapterId === "string" &&
    typeof card.cardId === "string" &&
    typeof card.version === "number" &&
    isTime(card.dueAt)
  );
}

/** Checks everything a send and the saved mistakes read from a held recall */
export function isKeptRecall(value: unknown): value is KeptRecall {
  if (typeof value !== "object" || value === null) return false;
  const kept = value as Record<string, unknown>;
  return (
    typeof kept.id === "string" &&
    kept.id !== "" &&
    typeof kept.mistakeId === "string" &&
    kept.mistakeId !== "" &&
    (kept.step === "recall-1" || kept.step === "recall-2") &&
    typeof kept.rating === "string" &&
    Object.hasOwn(MISTAKE_RATING_LABELS, kept.rating) &&
    isTime(kept.answeredAt)
  );
}

/** The file's list and how many entries couldn't be used, or null when the file itself can't be */
function parse(text: string): { saved: Saved; bad: number } | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const file = value as Record<string, unknown>;
  if (file.version !== VERSION || typeof file.userId !== "string") return null;
  if (!Array.isArray(file.reviews)) return null;
  const reviews = file.reviews.filter(isKept);
  // A file from before mistakes were recalled offline has none
  const inFile = Array.isArray(file.recalls) ? file.recalls : [];
  const recalls = inFile.filter(isKeptRecall);
  return {
    saved: {
      version: VERSION,
      userId: file.userId,
      reviews,
      recalls,
      // A file from before Undo worked offline has none
      undos: Array.isArray(file.undos)
        ? file.undos.filter((id) => typeof id === "string" && id !== "")
        : [],
      markedAt: isTime(file.markedAt) ? file.markedAt : null,
    },
    bad:
      file.reviews.length - reviews.length + (inFile.length - recalls.length),
  };
}

export const keep = <T extends { answeredAt: Date }>(answer: T): InFile<T> => ({
  ...answer,
  answeredAt: answer.answeredAt.toISOString(),
});

export const revive = <T extends { answeredAt: string }>(kept: T) => ({
  ...kept,
  answeredAt: new Date(kept.answeredAt),
});

const later = (a: string | null, b: Date) =>
  a && new Date(a).getTime() >= b.getTime() ? a : b.toISOString();

export interface SendResult {
  state: "sent" | "waiting" | "signed_out";
  /** Answers this pass stopped holding because the API will never take them */
  dropped: number;
}

/** Held answers that stopped waiting without being saved */
export interface Dropped {
  /** Reviews the API answered that it will never take */
  refused: number;
  /** The same for mistake recalls, such as one done on the website first */
  recalls: number;
  /** Held answers that did save, counted from the pass that had a refused one */
  saved: number;
  /** Entries in the file that couldn't be read */
  unreadable: number;
  /** The whole file couldn't be read, so how many it held isn't known */
  damaged: boolean;
}

const nothingDropped = (): Dropped => ({
  refused: 0,
  recalls: 0,
  saved: 0,
  unreadable: 0,
  damaged: false,
});

type Save = RecallApi["saveReview"];
type SaveResult = Awaited<ReturnType<Save>>;
type Undo = RecallApi["undoReview"];
type SaveRecall = RecallApi["saveMistakeRecall"];

const FAILED: RecallResult<never> = { ok: false, reason: "failed" };
const notSent = async () => FAILED;

/** The API's own answers that settle an undo, so it isn't sent again */
const UNDO_SETTLED: readonly string[] = Object.values(UNDO_ERRORS);

/** One request that gives up after the limit, whatever the request itself does */
async function timed<T>(
  request: (signal: AbortSignal) => Promise<RecallResult<T>>,
): Promise<RecallResult<T>> {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<RecallResult<T>>((resolve) => {
    timer = setTimeout(() => {
      stop.abort();
      resolve(FAILED);
    }, SEND_TIMEOUT_MS);
  });
  try {
    return await Promise.race([request(stop.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Waits for work only so long, so a slow send can't hold up a screen. Null waits for as long as it takes. */
export function within<T, L>(
  work: Promise<T>,
  ms: number | null,
  late: L,
): Promise<T | L> {
  return new Promise((resolve) => {
    const timer = ms === null ? null : setTimeout(() => resolve(late), ms);
    const settle = (value: T | L) => {
      if (timer !== null) clearTimeout(timer);
      resolve(value);
    };
    work.then(settle, () => settle(late));
  });
}

type Loaded =
  | { state: "failed" }
  /** Another account's file, which this one never reads or sends */
  | { state: "other" }
  | { state: "ours"; saved: Saved; bad: number };

/**
 * Reviews that didn't save are kept and sent again later. Each keeps the id it
 * was made with, so the API stores it once however often it's sent.
 */
export function createWaitingReviews(
  store: WaitingStore,
  /** Told of each review the API saved, before it stops waiting */
  onSaved: (userId: string, review: ReviewToSave) => Promise<void> = async () =>
    undefined,
  /** The same for each mistake recall */
  onRecalled: (
    userId: string,
    recall: RecallToSave,
  ) => Promise<void> = async () => undefined,
) {
  // Reads and changes take turns, so two saves can't both write over the same old list
  let turn: Promise<unknown> = Promise.resolve();
  // Goes up when the session ends, so a pass that began before sends nothing after
  let generation = 0;
  // The generation the last sign-out began, and nothing from before it may write
  let clearedAt = 0;
  let sending: { at: number; pass: Promise<SendResult> } | null = null;
  let dropped = nothingDropped();
  // Reviews whose own request is out right now, which aren't waiting yet
  const live = new Set<string>();
  // Reviews a request has left with, so the API may have them even with no answer back
  const tried = new Set<string>();
  // Reviews taken back since a pass read its list, which it must not send or count
  const takenBack = new Set<string>();
  // Goes up with each reset, so a reply to an answer from before one isn't counted
  let resets = 0;
  // The last reset of each track, with null for a reset of everything
  const resetAt = new Map<string | null, number>();
  // Mistakes a reset cleared, since a held recall doesn't say its track
  const clearedMistakes = new Set<string>();

  /** Whether a reset has cleared this track since work on an answer began */
  const isCleared = (trackId: string | null, began: number) =>
    Math.max(resetAt.get(trackId) ?? 0, resetAt.get(null) ?? 0) > began;

  const isRecallCleared = ({ mistakeId }: RecallToSave, began: number) =>
    clearedMistakes.has(mistakeId) || isCleared(null, began);

  function inTurn<T>(work: () => Promise<T>, failed: T): Promise<T> {
    const next = turn.then(work).catch(() => failed);
    turn = next;
    return next;
  }

  const put = (saved: Saved) => store.write(JSON.stringify(saved));

  async function load(userId: string): Promise<Loaded> {
    let text: string | null;
    try {
      text = await store.read();
    } catch {
      // Unknown, so nothing is written over what may still be there
      return { state: "failed" };
    }
    if (text === null) return { state: "ours", saved: empty(userId), bad: 0 };
    const parsed = parse(text);
    if (!parsed) {
      try {
        await store.setAside();
      } catch {
        return { state: "failed" };
      }
      dropped.damaged = true;
      return { state: "ours", saved: empty(userId), bad: 0 };
    }
    if (parsed.saved.userId !== userId) return { state: "other" };
    return { state: "ours", ...parsed };
  }

  /** What's held for this account, with entries that can't be used taken out of the file */
  function view(userId: string, removeOther = false): Promise<Saved> {
    return inTurn(async () => {
      const loaded = await load(userId);
      if (loaded.state === "other" && removeOther) await store.remove();
      if (loaded.state !== "ours") return empty(userId);
      if (loaded.bad > 0) {
        await put(loaded.saved);
        dropped.unreadable += loaded.bad;
      }
      return loaded.saved;
    }, empty(userId));
  }

  /** True once the change is in the file */
  function change(
    userId: string,
    at: number,
    edit: (saved: Saved) => Saved,
    /** A hold starts this account's list in place of another account's file */
    startOver = false,
  ): Promise<boolean> {
    return inTurn(async () => {
      // The person signed out since this began, so it's no longer this phone's to keep
      if (at < clearedAt) return false;
      const loaded = await load(userId);
      if (loaded.state === "failed") return false;
      // A late write from a session that ended never replaces the next account's file
      if (loaded.state === "other" && (!startOver || at !== generation)) {
        return false;
      }
      const ours = loaded.state === "ours";
      await put(edit(ours ? loaded.saved : empty(userId)));
      if (ours) dropped.unreadable += loaded.bad;
      return true;
    }, false);
  }

  function hold(
    userId: string,
    review: ReviewToSave,
    at = generation,
  ): Promise<boolean> {
    return change(
      userId,
      at,
      (saved) => ({
        ...saved,
        reviews: [
          ...saved.reviews.filter((kept) => kept.id !== review.id),
          keep(review),
        ],
      }),
      true,
    );
  }

  async function settle(
    userId: string,
    review: ReviewToSave,
    saved: boolean,
    at = generation,
    began = resets,
  ): Promise<boolean> {
    const counts =
      saved &&
      !takenBack.has(review.id) &&
      !isCleared(review.card.trackId, began);
    if (counts) await onSaved(userId, review);
    return change(userId, at, (file) => ({
      ...file,
      // A newer answer to the same card wins, so the older one isn't sent after it
      reviews: file.reviews.filter(
        (kept) =>
          kept.id !== review.id &&
          !(
            counts &&
            sameCard(revive(kept), review) &&
            kept.answeredAt <= review.answeredAt.toISOString()
          ),
      ),
      markedAt:
        counts && earnsMark(review)
          ? later(file.markedAt, review.answeredAt)
          : file.markedAt,
    }));
  }

  /** Joins the end of the list, behind any earlier answer to the same mistake */
  function holdRecall(
    userId: string,
    recall: RecallToSave,
    at = generation,
  ): Promise<boolean> {
    return change(
      userId,
      at,
      (saved) => ({
        ...saved,
        recalls: [
          ...saved.recalls.filter((kept) => kept.id !== recall.id),
          keep(recall),
        ],
      }),
      true,
    );
  }

  async function settleRecall(
    userId: string,
    recall: RecallToSave,
    saved: boolean,
    at: number,
    began: number,
  ): Promise<boolean> {
    if (saved && !isRecallCleared(recall, began)) {
      await onRecalled(userId, recall);
    }
    return change(userId, at, (file) => ({
      ...file,
      recalls: file.recalls.filter((kept) => kept.id !== recall.id),
    }));
  }

  /**
   * Keeps an answer on the phone before its request leaves, and takes it off
   * once the API has answered for good. Kept says it's still on the phone.
   */
  async function saveNow<T>(
    id: string,
    steps: {
      hold: (at: number) => Promise<boolean>;
      send: (signal: AbortSignal) => Promise<RecallResult<T>>;
      settle: (
        result: RecallResult<T>,
        at: number,
        began: number,
      ) => Promise<unknown>;
      isFinal: (result: RecallResult<T>) => boolean;
    },
  ): Promise<{ result: RecallResult<T>; kept: boolean }> {
    const at = generation;
    const began = resets;
    live.add(id);
    try {
      const held = await steps.hold(at);
      tried.add(id);
      let result: RecallResult<T>;
      try {
        result = await timed(steps.send);
      } catch {
        result = FAILED;
      }
      if (result.ok || steps.isFinal(result)) {
        await steps.settle(result, at, began);
        return { result, kept: false };
      }
      // Left in the file, so the end of the session counts it
      if (result.reason === "signed_out") return { result, kept: false };
      return { result, kept: held && at === generation };
    } finally {
      live.delete(id);
    }
  }

  /**
   * Takes back an answer that's still held. One a request already left with may
   * be saved with its reply lost, so its undo is kept to send as well. "sent"
   * means it stopped waiting before this, and "failed" that nothing changed.
   */
  async function takeBack(
    userId: string,
    id: string,
    at = generation,
  ): Promise<"undone" | "sent" | "failed"> {
    let held = false;
    const written = await change(userId, at, (file) => {
      held = file.reviews.some((kept) => kept.id === id);
      if (!held) return file;
      takenBack.add(id);
      return {
        ...file,
        reviews: file.reviews.filter((kept) => kept.id !== id),
        undos: tried.has(id) ? [...file.undos, id] : file.undos,
      };
    });
    if (written) return held ? "undone" : "sent";
    takenBack.delete(id);
    return "failed";
  }

  /** Tells the API about answers taken back, and stops at the first that can't go */
  async function sendUndos(
    userId: string,
    undo: Undo,
    at: number,
  ): Promise<SendResult["state"]> {
    const { undos } = await view(userId);
    for (const id of undos) {
      if (at !== generation) return "waiting";
      let result: Awaited<ReturnType<Undo>>;
      try {
        result = await timed((signal) => undo(id, { signal }));
      } catch {
        return "waiting";
      }
      if (at !== generation) return "waiting";
      if (!result.ok) {
        if (result.reason === "signed_out") return "signed_out";
        if (!result.code || !UNDO_SETTLED.includes(result.code)) {
          return "waiting";
        }
      }
      await change(userId, at, (file) => ({
        ...file,
        undos: file.undos.filter((one) => one !== id),
      }));
    }
    return "sent";
  }

  /** Sends held mistake recalls one at a time, with any held while it runs, and stops at the first that can't go */
  async function sendRecalls(
    userId: string,
    save: SaveRecall,
    at: number,
    onSettled: (saved: boolean) => void,
  ): Promise<SendResult["state"]> {
    for (;;) {
      const began = resets;
      const { recalls } = await view(userId);
      if (at !== generation) return "waiting";
      const [first] = recalls;
      if (!first) return "sent";
      // Its own request is still out, and the ones behind it wait their turn
      if (live.has(first.id)) return "waiting";
      const { mistakeId, id, step, rating, answeredAt } = first;
      const body = { id, step, rating, answeredAt };
      let result: Awaited<ReturnType<SaveRecall>>;
      try {
        result = await timed((signal) => save(mistakeId, body, { signal }));
      } catch {
        return "waiting";
      }
      if (at !== generation) return "waiting";
      if (!result.ok && result.reason === "signed_out") return "signed_out";
      if (!result.ok && !neverSaves(result, RECALL_NEVER_SAVES)) {
        return "waiting";
      }
      // Still in the file when it can't be written, so sending on would repeat it
      const recall = revive(first);
      if (!(await settleRecall(userId, recall, result.ok, at, began))) {
        return "waiting";
      }
      // The person cleared it, so it's neither saved nor turned down
      if (!isRecallCleared(recall, began)) onSettled(result.ok);
    }
  }

  async function sendAll(
    userId: string,
    save: Save,
    undo: Undo,
    recall: SaveRecall,
    at: number,
  ): Promise<SendResult> {
    let refused = 0;
    let saved = 0;
    const end = (state: SendResult["state"]): SendResult => {
      if (dropped.refused + dropped.recalls > 0 && at === generation) {
        dropped.saved += saved;
      }
      return { state, dropped: refused };
    };
    const began = resets;
    const { reviews } = await view(userId, true);
    // First, since only a card's latest rating can be undone and one here may be newer
    const undone = await sendUndos(userId, undo, at);
    if (undone !== "sent") return end(undone);
    const oldest = reviews
      .map(revive)
      .sort((a, b) => a.answeredAt.getTime() - b.answeredAt.getTime());
    for (const review of oldest) {
      if (at !== generation) return end("waiting");
      // Its own request is still out, so a second one would be wasted
      if (live.has(review.id) || takenBack.has(review.id)) continue;
      const cleared = () => isCleared(review.card.trackId, began);
      if (cleared()) continue;
      tried.add(review.id);
      let result: SaveResult;
      try {
        result = await timed((signal) => save(review, { signal }));
      } catch {
        return end("waiting");
      }
      if (at !== generation) return end("waiting");
      // A reset took it off the list while its request was out
      if (cleared() && (result.ok || result.reason !== "signed_out")) continue;
      if (result.ok) {
        // Null means it was undone, so it never counted
        const counts = result.data !== null;
        await settle(userId, review, counts, at, began);
        if (counts && !takenBack.has(review.id) && !cleared()) saved += 1;
      } else if (result.reason === "signed_out") {
        return end("signed_out");
      } else if (neverSaves(result)) {
        if (await settle(userId, review, false, at)) {
          refused += 1;
          dropped.refused += 1;
        }
      } else {
        // Any other answer may pass on a later try, so this one and the rest stay
        return end("waiting");
      }
    }
    // One may have been taken back while its request was out
    const later = await sendUndos(userId, undo, at);
    if (later !== "sent") return end(later);
    return end(
      await sendRecalls(userId, recall, at, (counted) => {
        if (counted) saved += 1;
        else {
          refused += 1;
          dropped.recalls += 1;
        }
      }),
    );
  }

  /** Answers waiting for this account, leaving out any whose own request is still out unless asked */
  async function held(userId: string, withLive = false): Promise<Held> {
    const { reviews, recalls } = await view(userId);
    const waits = ({ id }: { id: string }) => withLive || !live.has(id);
    return {
      reviews: reviews.filter(waits).map(revive),
      recalls: recalls.filter(waits).map(revive),
    };
  }

  return {
    held,

    /** Only the reviews, for what a card's schedule needs */
    async list(userId: string, withLive = false): Promise<ReviewToSave[]> {
      return (await held(userId, withLive)).reviews;
    },

    /** How many answers wait, of both kinds */
    async count(userId: string, withLive = false): Promise<number> {
      const { reviews, recalls } = await held(userId, withLive);
      return reviews.length + recalls.length;
    },

    async markedAt(userId: string): Promise<Date | null> {
      const { markedAt } = await view(userId);
      return markedAt ? new Date(markedAt) : null;
    },

    /** Read at the start of work that may finish after the session ends */
    generation: () => generation,

    /** A save that may pass on a later try, and false when the phone couldn't keep it */
    hold,

    /** It reached the API, or won't ever, so it stops waiting */
    settle,

    takeBack,

    save: (userId: string, review: ReviewToSave, send: Save) =>
      saveNow(review.id, {
        hold: (at) => hold(userId, review, at),
        send: (signal) => send(review, { signal }),
        settle: (result, at, began) =>
          settle(userId, review, result.ok && result.data !== null, at, began),
        isFinal: neverSaves,
      }),

    holdRecall: (userId: string, recall: RecallToSave) =>
      holdRecall(userId, recall),

    /** Sent right away with no time, so the API counts it as now and not by the phone's clock */
    saveRecall: (userId: string, recall: RecallToSave, send: SaveRecall) =>
      saveNow(recall.id, {
        hold: (at) => holdRecall(userId, recall, at),
        send: (signal) => {
          const { id, step, rating } = recall;
          return send(recall.mistakeId, { id, step, rating }, { signal });
        },
        settle: (result, at, began) =>
          settleRecall(userId, recall, result.ok, at, began),
        isFinal: (result) => neverSaves(result, RECALL_NEVER_SAVES),
      }),

    /** Sends what's waiting, oldest first, and stops at the first that can't go */
    send(
      userId: string,
      save: Save,
      undo: Undo = notSent,
      recall: SaveRecall = notSent,
    ): Promise<SendResult> {
      if (sending?.at === generation) return sending.pass;
      const at = generation;
      const pass = sendAll(userId, save, undo, recall, at)
        // A screen waits on this, so nothing thrown may leave it hanging
        .catch((): SendResult => ({ state: "waiting", dropped: 0 }))
        .finally(() => {
          if (sending?.pass === pass) sending = null;
        });
      sending = { at, pass };
      return pass;
    },

    /**
     * After a reset, drops what's held from before it, for one track or for
     * everything when the track is null. A send in progress carries on with the
     * other tracks. One track's undos stay, since only their ids are kept, and
     * the API answers that each rating is gone, which settles them.
     */
    async forget(
      userId: string,
      trackId: string | null,
      /** The mistakes the reset cleared, as far as the phone knows */
      mistakes: Promise<ReadonlySet<string>>,
    ): Promise<boolean> {
      const at = generation;
      // Before the first await, so a reply that comes in between is not counted
      resets += 1;
      resetAt.set(trackId, resets);
      const gone = await mistakes;
      for (const id of gone) clearedMistakes.add(id);
      return change(userId, at, (file) =>
        trackId === null
          ? empty(userId)
          : {
              ...file,
              reviews: file.reviews.filter(
                ({ card }) => card.trackId !== trackId,
              ),
              recalls: file.recalls.filter(
                ({ mistakeId }) => !gone.has(mistakeId),
              ),
              // It may be from the cleared track, and the server says if today counts
              markedAt: null,
            },
      );
    },

    /** What stopped waiting unsaved, which a screen says until it's dismissed */
    dropped: (): Dropped => ({ ...dropped }),

    dismissDropped(): void {
      dropped = nothingDropped();
    },

    /**
     * When a session ends without the person asking. What's held stays for the
     * same account's next sign-in, and any pass stops, since a later request
     * would carry the next account's session. Answers with how many are kept.
     */
    pause(): Promise<number> {
      generation += 1;
      dropped = nothingDropped();
      return inTurn(async () => {
        const text = await store.read();
        const held = text === null ? null : parse(text);
        // Whose a damaged file is can't be read, so none stays for the next account
        if (held) await store.tidy();
        else await store.remove();
        if (!held) return 0;
        return held.saved.reviews.length + held.saved.recalls.length;
      }, 0);
    },

    /** When the person signs out, which leaves nothing of theirs on the phone */
    async clear(): Promise<void> {
      generation += 1;
      clearedAt = generation;
      dropped = nothingDropped();
      await inTurn(() => store.remove(), undefined);
    },
  };
}

export type WaitingReviews = ReturnType<typeof createWaitingReviews>;

/**
 * Today's square shows as waiting when a review that earns a mark is held
 * from today, and this phone hasn't already saved a mark today. The server
 * count never has the held review added to it.
 */
export function pendingToday(
  waiting: ReviewToSave[],
  markedAt: Date | null,
  dayEndsAt: Date,
  /** Without it the day is taken as 24 hours, which is off when the clocks change */
  dayStartedAt: Date | null = null,
): boolean {
  const end = dayEndsAt.getTime();
  const start = dayStartedAt?.getTime() ?? end - DAY_MS;
  const today = (time: Date) => time.getTime() < end && time.getTime() >= start;
  if (markedAt && today(markedAt)) return false;
  return waiting.some(
    (review) => earnsMark(review) && today(review.answeredAt),
  );
}

/** Said before a sign-out that would remove reviews the API never got */
export function signOutAsk(count: number): string {
  const held =
    count === 1 ? "1 review hasn't synced" : `${count} reviews haven't synced`;
  return `${held} yet. Signing out removes ${count === 1 ? "it" : "them"} from this phone, so ${count === 1 ? "it" : "they"} won't count.`;
}

/** "2 reviews waiting to sync", said with what happens to them */
export function waitingLine(count: number): string {
  if (count === 1) {
    return "1 review waiting to sync. It's kept on this phone until then.";
  }
  return `${count} reviews waiting to sync. They're kept on this phone until then.`;
}

/** One line for held answers that stopped waiting unsaved, or null when none did */
export function droppedLine(dropped: Dropped, waiting: number): string | null {
  const lines: string[] = [];
  if (dropped.refused === 1) {
    lines.push("1 review couldn't be saved, because its card has changed.");
  } else if (dropped.refused > 1) {
    lines.push(
      `${dropped.refused} reviews couldn't be saved, because their cards have changed.`,
    );
  }
  if (dropped.recalls === 1) {
    lines.push(
      "1 mistake recall couldn't be saved, because its mistake has changed.",
    );
  } else if (dropped.recalls > 1) {
    lines.push(
      `${dropped.recalls} mistake recalls couldn't be saved, because their mistakes have changed.`,
    );
  }
  // Only when it's true of all the rest
  const rest = waiting === 0 && !dropped.damaged && dropped.unreadable === 0;
  if (lines.length > 0 && dropped.saved > 0 && rest) {
    lines.push(
      dropped.saved === 1
        ? "The other one is saved."
        : `The other ${dropped.saved} are saved.`,
    );
  }
  if (dropped.damaged) {
    lines.push(
      "Some reviews kept on this phone couldn't be read, so they weren't saved.",
    );
  } else if (dropped.unreadable === 1) {
    lines.push(
      "1 review kept on this phone couldn't be read, so it wasn't saved.",
    );
  } else if (dropped.unreadable > 1) {
    lines.push(
      `${dropped.unreadable} reviews kept on this phone couldn't be read, so they weren't saved.`,
    );
  }
  return lines.length > 0 ? lines.join(" ") : null;
}

/** What the sitting says under a rating that neither the API nor the phone has */
export const unsavedText = (rating: string) =>
  `The connection dropped before ${rating} reached us, and this phone couldn't keep your answer. Save again to record it.`;
