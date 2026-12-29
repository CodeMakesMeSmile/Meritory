import rateLimit from "@fastify/rate-limit";
import {
  ChapterParams,
  COMPANY_TRACK,
  type ErrorResponse,
  InterviewDateResponse,
  RECALL_ERRORS,
  RecallAheadResponse,
  RecallDueResponse,
  RecallSessionResponse,
  RecordReviewBody,
  RecordReviewResponse,
  ReviewParams,
  StartChapterResponse,
  TimeZoneBody,
  type TodayItem,
  UndoReviewResponse,
} from "@meritory/contracts";
import {
  isKnownTimeZone,
  isLearned,
  nextDueDates,
  nextRecallDayStart,
  recallDate,
} from "@meritory/learning";
import type { CompanyStore, RecallStore } from "@meritory/server";
import type { FastifyInstance, FastifyReply } from "fastify";
import Type from "typebox";
import type { ServedChapter } from "./content.ts";
import { interviewAnswer } from "./learner-day.ts";
import { cardChecks } from "./mistakes.ts";
import { recallAhead } from "./recall-ahead.ts";
import { chapterKey, companyText, servedCards } from "./served-cards.ts";
import type { CurrentSession } from "./session.ts";
import { registerSettingsRoutes } from "./settings.ts";
import { perView, type View } from "./view.ts";

/** The most cards one session answer holds, so a long gap can't make it huge */
export const SESSION_LIMIT = 100;

/** Requests each user may make in a minute */
export const RECALL_LIMITS = {
  reviews: 120,
  reads: 60,
  starts: 10,
  timeZone: 10,
  settings: 20,
} as const;

/** Bodies here are a few hundred bytes at most */
const BODY_LIMIT = 1024;

export interface RecallDependencies {
  store: RecallStore;
  chapters: ServedChapter[];
  /** The server's clock, which tests replace */
  now: () => Date;
  /** Raises a track's rank and awards stamps after its evidence changes */
  afterCheck: (userId: string, trackId: string) => Promise<void>;
  /** Company cards from the learner's jobs, left out when unset */
  company?: Pick<CompanyStore, "liveCards">;
}

/** A client asks for company cards once it can show them, so an older phone build never gets one */
const SessionQuery = Type.Object(
  { company: Type.Optional(Type.Boolean()) },
  { additionalProperties: false },
);

/** Due and new cards for each started chapter, counted from the queue a sitting would serve */
export async function recallDue(
  deps: Pick<RecallDependencies, "store" | "chapters">,
  userId: string,
  now: Date,
): Promise<RecallDueResponse> {
  const { day, cards, queue } = await servedCards(
    deps.store,
    deps.chapters,
    userId,
    now,
  );
  const { timeZone, learner } = day.stored;
  const tomorrow = nextRecallDayStart(day.start, timeZone, learner.dayStartsAt);
  const dayAfter = nextRecallDayStart(tomorrow, timeZone, learner.dayStartsAt);
  // The same cards a sitting would serve, so the allowances go to them
  const served = new Set(queue.map(({ stored }) => stored));
  const counts = new Map<
    string,
    {
      trackId: string;
      chapterId: string;
      due: number;
      new: number;
      offered: number;
      learned: number;
      total: number;
    }
  >();
  for (const chapter of deps.chapters) {
    counts.set(chapterKey(chapter.trackId, chapter.chapterId), {
      trackId: chapter.trackId,
      chapterId: chapter.chapterId,
      due: 0,
      new: 0,
      offered: 0,
      learned: 0,
      total: chapter.cards.length,
    });
  }
  const started = new Set<string>();
  let dueTomorrow = 0;
  let overdue = 0;
  let waiting = 0;
  for (const stored of cards) {
    const { trackId, chapterId, card } = stored;
    const key = chapterKey(trackId, chapterId);
    const count = counts.get(key);
    if (!count) continue;
    started.add(key);
    if (isLearned(card)) count.learned += 1;
    const due = card.dueAt.getTime();
    if (card.scheduleStatus === "new") {
      count.new += 1;
      if (served.has(stored)) count.offered += 1;
    } else if (due <= now.getTime()) {
      if (served.has(stored)) count.due += 1;
      else waiting += 1;
      if (due < day.start.getTime()) overdue += 1;
    }
    if (
      card.scheduleStatus !== "new" &&
      due >= tomorrow.getTime() &&
      due < dayAfter.getTime()
    ) {
      dueTomorrow += 1;
    }
  }
  return {
    newLeftToday: day.limits.newLeft,
    newCardsPerDay: learner.newCardsPerDay,
    waiting,
    reviewsPerDay: learner.reviewsPerDay,
    reviewsLeftToday: day.limits.reviewsLeft ?? null,
    dueTomorrow,
    overdue,
    dayStartedAt: day.start.toISOString(),
    dayEndsAt: tomorrow.toISOString(),
    chapters: [...counts]
      .filter(([key]) => started.has(key))
      .map(([, count]) => count),
  };
}

/** Company cards a sitting would serve today, one item for each job */
export async function companyDue(
  deps: Pick<RecallDependencies, "store" | "chapters"> & {
    company: Pick<CompanyStore, "liveCards">;
  },
  userId: string,
  now: Date,
): Promise<Extract<TodayItem, { kind: "company" }>[]> {
  const { queue, company } = await servedCards(
    deps.store,
    deps.chapters,
    userId,
    now,
    deps.company,
  );
  const jobs = new Map<string, Extract<TodayItem, { kind: "company" }>>();
  for (const { stored } of queue) {
    const key = chapterKey(stored.trackId, stored.chapterId);
    const live = company.get(`${key}/${stored.cardId}`);
    if (!live) continue;
    const item = jobs.get(live.jobId) ?? {
      kind: "company",
      jobId: live.jobId,
      company: live.company,
      due: 0,
      offered: 0,
    };
    if (stored.card.scheduleStatus === "new") item.offered += 1;
    else item.due += 1;
    jobs.set(live.jobId, item);
  }
  return [...jobs.values()];
}

function refuse(reply: FastifyReply, status: number, body: ErrorResponse) {
  return reply.code(status).send(body);
}

const perMinute = (max: number, groupId: string) => ({
  rateLimit: { max, timeWindow: "1 minute", groupId },
});

export async function registerRecallRoutes(
  scope: FastifyInstance,
  view: View<RecallDependencies>,
) {
  await scope.register(rateLimit, {
    global: false,
    // After the session check, so each user has their own count
    hook: "preHandler",
    keyGenerator: (request) => request.user?.id ?? request.ip,
    errorResponseBuilder: (_request, context) => ({
      statusCode: 429,
      message: `Too many requests. Try again in ${context.after}.`,
    }),
  });

  const helpers = perView((deps: RecallDependencies) => {
    // What could check a card's mistake, for the answer that takes it past Recall 2
    const checks = cardChecks(deps.chapters);

    const findChapter = (trackId: string, chapterId: string) =>
      deps.chapters.find(
        (chapter) =>
          chapter.trackId === trackId && chapter.chapterId === chapterId,
      );

    /** Today's recall target from the learner's settings and interview date */
    async function target(userId: string, now: Date) {
      const stored = await deps.store.settings(userId);
      return interviewAnswer(stored, now).answer.target;
    }

    const servedToday = (userId: string, now: Date, company: boolean) =>
      servedCards(
        deps.store,
        deps.chapters,
        userId,
        now,
        company ? deps.company : undefined,
      );

    /** The current version of a company card, or undefined once it's gone */
    async function companyVersion(userId: string, key: string, now: Date) {
      if (!deps.company) return undefined;
      const { timeZone, learner } = await deps.store.settings(userId);
      const today = recallDate(now, timeZone, learner.dayStartsAt);
      return (await deps.company.liveCards(userId, today)).get(key)?.version;
    }

    return { checks, findChapter, target, servedToday, companyVersion };
  });

  scope.post<{ Params: ChapterParams }>(
    "/recall/tracks/:trackId/chapters/:chapterId/start",
    {
      schema: {
        summary: "Add a chapter's cards to recall",
        tags: ["recall"],
        params: ChapterParams,
        response: { 200: StartChapterResponse },
      },
      config: perMinute(RECALL_LIMITS.starts, "recall-starts"),
    },
    async (request, reply) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      const chapter = helpers(deps).findChapter(
        request.params.trackId,
        request.params.chapterId,
      );
      if (!chapter) {
        return refuse(reply, 404, {
          code: "not_found",
          message: "That chapter doesn't exist.",
        });
      }
      const added = await deps.store.start(user.id, chapter, deps.now());
      return { added };
    },
  );

  scope.get(
    "/recall/due",
    {
      schema: {
        summary: "Due and new cards for each started chapter",
        tags: ["recall"],
        response: { 200: RecallDueResponse },
      },
      config: perMinute(RECALL_LIMITS.reads, "recall-reads"),
    },
    async (request) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      return recallDue(
        { store: deps.store, chapters: deps.chapters },
        user.id,
        deps.now(),
      );
    },
  );

  scope.get<{ Querystring: { company?: boolean } }>(
    "/recall/session",
    {
      schema: {
        summary:
          "The cards to recall now, due cards first. With company=true, company cards from your jobs come too, with their words.",
        tags: ["recall"],
        querystring: SessionQuery,
        response: { 200: RecallSessionResponse },
      },
      config: perMinute(RECALL_LIMITS.reads, "recall-reads"),
    },
    async (request) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      const now = deps.now();
      const { day, queue, company } = await helpers(deps).servedToday(
        user.id,
        now,
        request.query.company === true,
      );
      const { target } = interviewAnswer(day.stored, now).answer;
      return {
        newLeftToday: day.limits.newLeft,
        cards: queue.slice(0, SESSION_LIMIT).map(({ stored }) => {
          const next = nextDueDates(stored.card, now, target);
          return {
            trackId: stored.trackId,
            chapterId: stored.chapterId,
            cardId: stored.cardId,
            version: stored.version,
            isNew: stored.card.scheduleStatus === "new",
            retry: stored.lastMissed,
            dueAt: stored.card.dueAt.toISOString(),
            addedAt: stored.addedAt.toISOString(),
            next: {
              again: next.again.toISOString(),
              hard: next.hard.toISOString(),
              good: next.good.toISOString(),
              easy: next.easy.toISOString(),
            },
            ...companyText(
              company.get(
                `${stored.trackId}/${stored.chapterId}/${stored.cardId}`,
              ),
            ),
          };
        }),
      };
    },
  );

  scope.get<{ Querystring: { company?: boolean } }>(
    "/recall/ahead",
    {
      schema: {
        summary:
          "A week of recall for a phone with no connection: each day's rules, and the cards due in it with their schedules. New cards come for today only.",
        tags: ["recall"],
        querystring: SessionQuery,
        response: { 200: RecallAheadResponse },
      },
      config: perMinute(RECALL_LIMITS.reads, "recall-reads"),
    },
    async (request) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      return recallAhead(
        {
          store: deps.store,
          chapters: deps.chapters,
          company: request.query.company === true ? deps.company : undefined,
        },
        user.id,
        deps.now(),
      );
    },
  );

  scope.post<{ Body: RecordReviewBody }>(
    "/recall/reviews",
    {
      bodyLimit: BODY_LIMIT,
      schema: {
        summary: "Record a rating. A retry with the same id is stored once.",
        tags: ["recall"],
        body: RecordReviewBody,
        response: { 200: RecordReviewResponse },
      },
      config: perMinute(RECALL_LIMITS.reviews, "recall-reviews"),
    },
    async (request, reply) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      const body = request.body;
      const answeredAt = new Date(body.answeredAt);
      const addedAt = body.addedAt ? new Date(body.addedAt) : null;
      for (const [name, time] of Object.entries({ answeredAt, addedAt })) {
        if (time && Number.isNaN(time.getTime())) {
          return refuse(reply, 400, {
            code: "validation_failed",
            message: `body/${name} must be a real date and time`,
          });
        }
      }
      const now = deps.now();
      const version =
        body.trackId === COMPANY_TRACK
          ? await helpers(deps).companyVersion(
              user.id,
              `${body.trackId}/${body.chapterId}/${body.cardId}`,
              now,
            )
          : helpers(deps)
              .findChapter(body.trackId, body.chapterId)
              ?.cards.find((card) => card.id === body.cardId)?.version;
      if (version === undefined || body.cardVersion > version) {
        // Its own code, so a client can tell it from an address that doesn't exist
        return refuse(reply, 404, {
          code: RECALL_ERRORS.cardGone,
          message: "That card doesn't exist.",
        });
      }
      const result = await deps.store.review(
        user.id,
        {
          id: body.id,
          trackId: body.trackId,
          chapterId: body.chapterId,
          cardId: body.cardId,
          cardVersion: body.cardVersion,
          rating: body.rating,
          answeredAt,
          addedAt,
          durationMs: body.durationMs ?? null,
        },
        now,
        await helpers(deps).target(user.id, now),
        helpers(deps).checks,
      );
      if (result.kind === "not_found") {
        return refuse(reply, 404, {
          code: RECALL_ERRORS.notStarted,
          message: "Start recall on this card's chapter first.",
        });
      }
      if (result.kind === "id_reused") {
        return refuse(reply, 422, {
          code: RECALL_ERRORS.idReused,
          message: "That review id was already used for a different answer.",
        });
      }
      if (result.kind === "undone") {
        return refuse(reply, 409, {
          code: RECALL_ERRORS.reviewUndone,
          message: "That rating was undone, so it no longer counts.",
        });
      }
      await deps.afterCheck(user.id, body.trackId);
      return {
        id: result.review.id,
        dueAt: result.review.dueAt.toISOString(),
        undoUntil: result.review.undoUntil.toISOString(),
      };
    },
  );

  scope.post<{ Params: ReviewParams }>(
    "/recall/reviews/:id/undo",
    {
      schema: {
        summary: "Undo a card's latest rating, within a day",
        tags: ["recall"],
        params: ReviewParams,
        response: { 200: UndoReviewResponse },
      },
      config: perMinute(RECALL_LIMITS.reviews, "recall-reviews"),
    },
    async (request, reply) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      const result = await deps.store.undo(
        user.id,
        request.params.id,
        deps.now(),
        helpers(deps).checks,
      );
      if (result.kind === "not_found") {
        return refuse(reply, 404, {
          code: RECALL_ERRORS.reviewNotFound,
          message: "That rating doesn't exist.",
        });
      }
      if (result.kind === "not_latest") {
        return refuse(reply, 409, {
          code: RECALL_ERRORS.notLatest,
          message: "Only the card's latest rating can be undone.",
        });
      }
      if (result.kind === "too_late") {
        return refuse(reply, 409, {
          code: RECALL_ERRORS.undoExpired,
          message: "A rating can only be undone for a day.",
        });
      }
      // Taking back a miss can lift a skill again
      await deps.afterCheck(user.id, result.card.trackId);
      return { ...result.card, dueAt: result.card.dueAt.toISOString() };
    },
  );

  scope.put<{ Body: TimeZoneBody }>(
    "/me/time-zone",
    {
      bodyLimit: BODY_LIMIT,
      schema: {
        summary: "Set the device's time zone, unless the learner picked one",
        tags: ["account"],
        body: TimeZoneBody,
      },
      config: perMinute(RECALL_LIMITS.timeZone, "time-zone"),
    },
    async (request, reply) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      const { timeZone } = request.body;
      if (!isKnownTimeZone(timeZone)) {
        return refuse(reply, 400, {
          code: RECALL_ERRORS.unknownTimeZone,
          message: "That time zone isn't one we know.",
        });
      }
      // Left alone when the learner picked a zone of their own
      await deps.store.setDeviceTimeZone(user.id, timeZone, deps.now());
      return reply.code(204).send();
    },
  );

  scope.get(
    "/me/interview-date",
    {
      schema: {
        summary: "The interview date and today's recall target",
        tags: ["account"],
        response: { 200: InterviewDateResponse },
      },
      config: perMinute(RECALL_LIMITS.reads, "recall-reads"),
    },
    async (request) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      const stored = await deps.store.settings(user.id);
      return interviewAnswer(stored, deps.now()).answer;
    },
  );

  await registerSettingsRoutes(scope, view);
}
