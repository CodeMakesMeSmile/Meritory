import type {
  ContentResponse,
  Mistake,
  RecallAheadCard,
  RecallAheadDay,
  RecallAheadResponse,
  RecallDueResponse,
  RecallSessionResponse,
  TodayItem,
  TodayResponse,
} from "@meritory/contracts";
import {
  buildRecallQueue,
  isLearned,
  nextDueDates,
  type RecallCard,
  reviewRecallCard,
  SCHEDULER_VERSION,
} from "@meritory/learning";
import type { ReviewToSave } from "@meritory/recall-client";
import { mistakesRow, mistakesToday } from "./saved-mistakes";
import {
  type Held,
  isKept,
  isKeptRecall,
  type Kept,
  type KeptRecall,
  keep,
  type RecallToSave,
  revive,
  type WaitingStore,
} from "./waiting-reviews";

export const WEEK_FILES = {
  kept: "saved-week.json",
  next: "saved-week.next.json",
  aside: "saved-week.damaged.json",
} as const;

/** The most cards one sitting holds, the same as the API's */
export const SITTING_LIMIT = 100;

const VERSION = 1;

/** What Today and Recall need for the next 7 days, all from the same sync */
export interface SavedWeek {
  /** The file's layout, so a build that can't read it leaves it alone */
  version: typeof VERSION;
  /** The account it belongs to, so no other account sees it */
  userId: string;
  ahead: RecallAheadResponse;
  due: RecallDueResponse;
  today: TodayResponse;
  /** Answers the server took after the sync, which its cards here don't count yet */
  since: Kept[];
  /** Mistakes to recall over the same days, or null when they didn't load */
  mistakes: Mistake[] | null;
  /** The same as since, for mistake recalls */
  recalled: KeptRecall[];
  /** The account had only the sample track at the sync, so Today says so offline too */
  sampleOnly?: boolean;
}

const time = (value: string) => new Date(value).getTime();

/** A light check, since the API already checked each part against its schema */
export function parseWeek(text: string): SavedWeek | null {
  try {
    const value = JSON.parse(text) as Partial<SavedWeek> | null;
    const fits =
      value?.version === VERSION &&
      typeof value.userId === "string" &&
      // Another scheduler's cards can't be worked ahead from
      value.ahead?.schedulerVersion === SCHEDULER_VERSION &&
      Array.isArray(value.ahead.cards) &&
      Array.isArray(value.ahead.days) &&
      value.ahead.days.length > 0 &&
      Array.isArray(value.due?.chapters) &&
      Array.isArray(value.today?.top) &&
      Array.isArray(value.today.more) &&
      Array.isArray(value.since);
    if (!fits) return null;
    const week = value as SavedWeek;
    // A file from before mistakes were saved has neither list
    const { mistakes, recalled } = value;
    return {
      ...week,
      since: week.since.filter(isKept),
      mistakes: Array.isArray(mistakes) ? mistakes : null,
      recalled: Array.isArray(recalled) ? recalled.filter(isKeptRecall) : [],
    };
  } catch {
    return null;
  }
}

/** The week of cards the phone keeps from its last sync */
export function createSavedWeek(
  store: Pick<WaitingStore, "read" | "write" | "remove">,
) {
  // Reads and changes take turns, so a save can't land in the middle of a clear
  let turn: Promise<unknown> = Promise.resolve();
  // Goes up with each clear, so a sync that began before one can't put the week back
  let cleared = 0;
  // Goes up with each answer the server takes, so a sync keeps the ones it may have missed
  let taken = 0;
  const takenAt = new Map<string, number>();

  function inTurn<T>(work: () => Promise<T>, failed: T): Promise<T> {
    const next = turn.then(work).catch(() => failed);
    turn = next;
    return next;
  }

  async function read(userId: string): Promise<SavedWeek | null> {
    const text = await store.read();
    const week = text === null ? null : parseWeek(text);
    return week?.userId === userId ? week : null;
  }

  function change(userId: string, edit: (week: SavedWeek) => SavedWeek) {
    return inTurn(async () => {
      const week = await read(userId);
      if (week) await store.write(JSON.stringify(edit(week)));
    }, undefined);
  }

  function take(id: string) {
    taken += 1;
    takenAt.set(id, taken);
  }

  return {
    /** Read at the start of a sync, since a sign-out or an answer may come before it ends */
    began: () => ({ cleared, taken }),

    /** A failed save keeps the last good week, so it only costs newer cards */
    save(
      userId: string,
      parts: Pick<
        SavedWeek,
        "ahead" | "due" | "today" | "mistakes" | "sampleOnly"
      >,
      began: { cleared: number; taken: number },
    ): Promise<void> {
      return inTurn(async () => {
        if (began.cleared !== cleared) return;
        const last = await read(userId);
        const isAfter = ({ id }: { id: string }) =>
          (takenAt.get(id) ?? 0) > began.taken;
        const week: SavedWeek = {
          version: VERSION,
          userId,
          ...parts,
          since: (last?.since ?? []).filter(isAfter),
          recalled: (last?.recalled ?? []).filter(isAfter),
        };
        await store.write(JSON.stringify(week));
      }, undefined);
    },

    /** The server took this answer, so its card isn't asked again before the next sync */
    answered(userId: string, review: ReviewToSave): Promise<void> {
      take(review.id);
      return change(userId, (week) => ({
        ...week,
        since: [
          ...week.since.filter(({ id }) => id !== review.id),
          keep(review),
        ],
      }));
    },

    /** The same for a mistake recall */
    recalled(userId: string, recall: RecallToSave): Promise<void> {
      take(recall.id);
      return change(userId, (week) => ({
        ...week,
        recalled: [
          ...week.recalled.filter(({ id }) => id !== recall.id),
          keep(recall),
        ],
      }));
    },

    /** The server took that answer back */
    undone(userId: string, id: string): Promise<void> {
      return change(userId, (week) => ({
        ...week,
        since: week.since.filter((one) => one.id !== id),
      }));
    },

    /** Removes a week that leans on a track the account no longer gets */
    keepTo(trackIds: readonly string[]): Promise<void> {
      return inTurn(async () => {
        const text = await store.read();
        const week = text === null ? null : parseWeek(text);
        if (!week) return;
        // A company card belongs to a job, so its track is never in the lessons
        const lessons = week.ahead.cards.filter(({ company }) => !company);
        const gone = [
          ...week.due.chapters,
          ...lessons,
          ...(week.mistakes ?? []),
        ].some(({ trackId }) => !trackIds.includes(trackId));
        if (gone) await store.remove();
      }, undefined);
    },

    /**
     * After a reset, takes one track out of the week, or the whole week when the
     * track is null. A sync that began before can't put it back. Answers with
     * the mistakes that went, since a held recall only knows its mistake.
     */
    forget(
      userId: string,
      trackId: string | null,
    ): Promise<ReadonlySet<string>> {
      cleared += 1;
      return inTurn(async () => {
        const week = await read(userId);
        if (!week) return new Set<string>();
        const gone = new Set(
          (week.mistakes ?? [])
            .filter((one) => trackId === null || one.trackId === trackId)
            .map(({ id }) => id),
        );
        if (trackId === null) {
          await store.remove();
          return gone;
        }
        try {
          await store.write(JSON.stringify(withoutTrack(week, trackId, gone)));
        } catch {
          // No week is better than one with cards the reset cleared
          await store.remove();
        }
        return gone;
      }, new Set<string>());
    },

    /** Null when nothing is saved for this account */
    read(userId: string): Promise<SavedWeek | null> {
      return inTurn(() => read(userId), null);
    },

    clear(): Promise<void> {
      cleared += 1;
      return inTurn(() => store.remove(), undefined);
    },
  };
}

export type SavedWeeks = ReturnType<typeof createSavedWeek>;

/** The week as if the track had never been started */
function withoutTrack(
  week: SavedWeek,
  trackId: string,
  mistakeIds: ReadonlySet<string>,
): SavedWeek {
  const stays = (one: { trackId: string }) => one.trackId !== trackId;
  // The mistakes item only has titles, so whose they are can't be told
  const owed = (item: TodayItem) =>
    item.kind !== "mistakes" && (!("trackId" in item) || stays(item));
  return {
    ...week,
    ahead: { ...week.ahead, cards: week.ahead.cards.filter(stays) },
    due: { ...week.due, chapters: week.due.chapters.filter(stays) },
    today: {
      ...week.today,
      top: week.today.top.filter(owed),
      more: week.today.more.filter(owed),
    },
    since: week.since.filter(({ card }) => stays(card)),
    mistakes: week.mistakes?.filter(stays) ?? null,
    recalled: week.recalled.filter(
      ({ mistakeId }) => !mistakeIds.has(mistakeId),
    ),
  };
}

const keyOf = (card: { trackId: string; chapterId: string; cardId: string }) =>
  `${card.trackId}/${card.chapterId}/${card.cardId}`;

const toCard = (saved: RecallAheadCard): RecallCard =>
  ({
    ...saved.schedule,
    cardId: keyOf(saved),
    dueAt: new Date(saved.schedule.dueAt),
    lastReviewAt:
      saved.schedule.lastReviewAt === null
        ? null
        : new Date(saved.schedule.lastReviewAt),
  }) as RecallCard;

interface Standing {
  saved: RecallAheadCard;
  card: RecallCard;
  retry: boolean;
}

const holds = (day: RecallAheadDay, at: number) =>
  time(day.startsAt) <= at && at < time(day.endsAt);

/**
 * Where each card stands once every answer since the sync is counted, held or
 * taken. The saved cards never change, so taking an answer back undoes it here too.
 */
function standings(week: SavedWeek, held: readonly ReviewToSave[], now: Date) {
  const { days, cards } = week.ahead;
  const byKey = new Map<string, Standing>(
    cards.map((saved) => [
      keyOf(saved),
      { saved, card: toCard(saved), retry: saved.retry },
    ]),
  );
  /** Reviews that count toward a day's cap, by its date */
  const spent = new Map<string, number>();
  // One can be in both for a moment, on its way from held to taken
  const answers = new Map(
    [...week.since.map(revive), ...held].map((review) => [review.id, review]),
  );
  const inOrder = [...answers.values()].sort(
    (a, b) => a.answeredAt.getTime() - b.answeredAt.getTime(),
  );
  for (const review of inOrder) {
    const standing = byKey.get(keyOf(review.card));
    if (!standing) continue;
    const { card } = standing;
    const last = card.lastReviewAt?.getTime() ?? null;
    // The server has this one, and only its reply was lost
    if (last !== null && review.answeredAt.getTime() <= last) continue;
    const at = Math.min(review.answeredAt.getTime(), now.getTime());
    const day = days.find((one) => holds(one, at));
    // The server counts a card once a day, and never a new one
    if (
      day &&
      card.scheduleStatus !== "new" &&
      (last === null || last < time(day.startsAt))
    ) {
      spent.set(day.date, (spent.get(day.date) ?? 0) + 1);
    }
    standing.card = reviewRecallCard(
      card,
      review.rating,
      new Date(at),
      (day ?? days[0])?.target,
    ).card;
    standing.retry = review.rating === "again";
  }
  return { standings: [...byKey.values()], spent };
}

/** One day of recall, worked out on the phone */
export interface OfflineDay {
  date: string;
  endsAt: Date;
  /** The same shape the API serves a sitting in */
  session: RecallSessionResponse;
  /** Today's list: recall, then mistakes, then owed work that needs a connection */
  items: TodayItem[];
  /** Mistakes to recall today, or null when the last sync didn't get them */
  mistakes: Mistake[] | null;
  /** Each started chapter, with the cards learned offline counted */
  chapters: RecallDueResponse["chapters"];
  /** Cards that come up tomorrow, or null when tomorrow isn't saved */
  tomorrow: number | null;
  /** Whether any card is left in the saved days after today */
  later: boolean;
  /** New cards are left, but the phone only has the ones for the day of the sync */
  newWait: boolean;
  /** The last day whose cards are saved */
  through: string;
}

/** Over means the last saved day has ended. Early means the phone's clock was set back. */
export type WeekState = "open" | "over" | "early";

export function weekState(week: SavedWeek, now: Date): WeekState {
  const { days } = week.ahead;
  const at = now.getTime();
  if (days.some((day) => holds(day, at))) return "open";
  return at < time(days[0]?.startsAt ?? "") ? "early" : "over";
}

/** Today's recall from the saved week and what's held, or null when the week isn't open */
export function offlineDay(
  week: SavedWeek,
  held: readonly ReviewToSave[],
  now: Date,
  heldRecalls: readonly RecallToSave[] = [],
): OfflineDay | null {
  const { days } = week.ahead;
  const at = days.findIndex((one) => holds(one, now.getTime()));
  const day = days[at];
  if (!day) return null;
  const next = days[at + 1];
  const { standings: all, spent } = standings(week, held, now);
  const pausedBy = ({ saved }: Standing, when: number) =>
    saved.pausesAt !== null && time(saved.pausesAt) <= when;

  const queue = buildRecallQueue(
    all
      .filter((one) => !pausedBy(one, now.getTime()))
      .map((one) => ({
        dueAt: one.card.dueAt,
        scheduleStatus: one.card.scheduleStatus,
        trackId: one.saved.trackId,
        one,
      })),
    now,
    {
      // The API only sent the new cards its own limits let in, for the first day
      newLeft: at === 0 ? all.length : 0,
      reviewsLeft:
        day.reviewsLeft === null
          ? null
          : day.reviewsLeft - (spent.get(day.date) ?? 0),
    },
  ).map(({ one }) => one);

  const dueBetween = (from: string, to: string) =>
    all.filter((one) => {
      if (one.card.scheduleStatus === "new") return false;
      const due = one.card.dueAt.getTime();
      const start = time(from);
      return (
        due >= start && due < time(to) && !pausedBy(one, Math.max(due, start))
      );
    }).length;

  // One can be in both for a moment here too
  const recalls = new Map(
    [...week.recalled.map(revive), ...heldRecalls].map((one) => [one.id, one]),
  );
  // An answer from before the sync counts from its first day, which is never too early
  const dayOf = (given: Date) => {
    const ms = Math.min(given.getTime(), now.getTime());
    return (days.find((one) => holds(one, ms)) ?? days[0] ?? day).date;
  };
  const mistakes =
    week.mistakes &&
    mistakesToday(week.mistakes, [...recalls.values()], dayOf, day.date);
  const owed = [...week.today.top, ...week.today.more];

  const last = days[days.length - 1] ?? day;
  return {
    date: day.date,
    endsAt: new Date(day.endsAt),
    session: {
      newLeftToday: 0,
      cards: queue
        .slice(0, SITTING_LIMIT)
        .map((one) => sessionCard(one, now, day.target)),
    },
    items: [
      ...recallItems(queue, week.due),
      ...(mistakes
        ? mistakesRow(mistakes)
        : owed.filter(({ kind }) => kind === "mistakes")),
      // Owed until they're done, while the daily extras are picked fresh each day
      ...owed.filter(({ kind }) => kind === "check"),
    ],
    mistakes,
    chapters: learnedNow(week, all),
    tomorrow: next ? dueBetween(next.startsAt, next.endsAt) : null,
    later: next !== undefined && dueBetween(next.startsAt, last.endsAt) > 0,
    newWait: at > 0 && week.due.newCardsPerDay > 0 && newLeft(week, all) > 0,
    through: last.date,
  };
}

function sessionCard(
  { saved, card, retry }: Standing,
  now: Date,
  target: number,
): RecallSessionResponse["cards"][number] {
  const next = nextDueDates(card, now, target);
  return {
    trackId: saved.trackId,
    chapterId: saved.chapterId,
    cardId: saved.cardId,
    version: saved.version,
    isNew: card.scheduleStatus === "new",
    retry,
    dueAt: card.dueAt.toISOString(),
    ...(saved.addedAt ? { addedAt: saved.addedAt } : {}),
    next: {
      again: next.again.toISOString(),
      hard: next.hard.toISOString(),
      good: next.good.toISOString(),
      easy: next.easy.toISOString(),
    },
    ...(saved.company ? { company: saved.company } : {}),
  };
}

/** A row for each chapter in the lessons' order, then one for each job's company cards */
function recallItems(
  queue: readonly Standing[],
  due: RecallDueResponse,
): TodayItem[] {
  const count = (cards: readonly Standing[]) => {
    const fresh = cards.filter(({ card }) => card.scheduleStatus === "new");
    return { due: cards.length - fresh.length, offered: fresh.length };
  };
  const chapters = due.chapters.flatMap(({ trackId, chapterId }) => {
    const cards = queue.filter(
      ({ saved }) => saved.trackId === trackId && saved.chapterId === chapterId,
    );
    return cards.length > 0
      ? [{ kind: "recall" as const, trackId, chapterId, ...count(cards) }]
      : [];
  });
  const jobs = new Map<string, Standing[]>();
  for (const one of queue) {
    if (!one.saved.company) continue;
    const jobId = one.saved.chapterId;
    jobs.set(jobId, [...(jobs.get(jobId) ?? []), one]);
  }
  const companies = [...jobs].map(([jobId, cards]) => ({
    kind: "company" as const,
    jobId,
    company: cards[0]?.saved.company?.company ?? "",
    ...count(cards),
  }));
  return [...chapters, ...companies];
}

/** New cards nobody has answered yet, here or before the sync */
function newLeft({ due }: SavedWeek, all: readonly Standing[]): number {
  const started = all.filter(
    ({ saved, card }) =>
      !saved.company &&
      saved.schedule.scheduleStatus === "new" &&
      card.scheduleStatus !== "new",
  ).length;
  return due.chapters.reduce((sum, chapter) => sum + chapter.new, 0) - started;
}

/** The synced counts, moved by cards that left or went back to their learning steps since */
function learnedNow(
  { due }: SavedWeek,
  all: readonly Standing[],
): RecallDueResponse["chapters"] {
  const moved = new Map<string, number>();
  for (const { saved, card } of all) {
    const change = Number(isLearned(card)) - Number(isLearned(toCard(saved)));
    if (change === 0) continue;
    const key = `${saved.trackId}/${saved.chapterId}`;
    moved.set(key, (moved.get(key) ?? 0) + change);
  }
  return due.chapters.map((chapter) => ({
    ...chapter,
    learned:
      chapter.learned +
      (moved.get(`${chapter.trackId}/${chapter.chapterId}`) ?? 0),
  }));
}

/** What the phone can show without the server */
export type Offline =
  | {
      state: "ready";
      content: ContentResponse;
      day: OfflineDay;
      waiting: number;
      sampleOnly: boolean;
    }
  /** The last saved day has ended, so it's time to sign in again */
  | { state: "over" }
  | { state: "none" };

export async function openOffline(
  parts: {
    week: () => Promise<SavedWeek | null>;
    content: () => Promise<ContentResponse | null>;
    held: () => Promise<Held>;
  },
  now: Date,
): Promise<Offline> {
  const week = await parts.week();
  if (!week) return { state: "none" };
  if (weekState(week, now) === "over") return { state: "over" };
  const [content, held] = await Promise.all([parts.content(), parts.held()]);
  const day = offlineDay(week, held.reviews, now, held.recalls);
  if (!content || !day) return { state: "none" };
  return {
    state: "ready",
    content,
    day,
    waiting: held.reviews.length + held.recalls.length,
    sampleOnly: week.sampleOnly === true,
  };
}

/** When a card rated offline comes back, counted from when it was answered */
export function heldDueAt(review: ReviewToSave, loadedAt: Date): Date {
  const waited = review.answeredAt.getTime() - loadedAt.getTime();
  return new Date(time(review.card.next[review.rating]) + waited);
}
