import rateLimit from "@fastify/rate-limit";
import {
  type Mistake,
  type RecallDueResponse,
  TODAY_SHOWN,
  type TodayItem,
  TodayResponse,
  type TransferChecksResponse,
} from "@meritory/contracts";
import type {
  MistakeStore,
  PracticeStore,
  RecallStore,
} from "@meritory/server";
import type { FastifyInstance } from "fastify";
import type { ChapterKey, ServedChapter } from "./content.ts";
import { openMistakes } from "./mistakes.ts";
import { transferChecks } from "./practice.ts";
import { recallDue } from "./recall.ts";
import type { CurrentSession } from "./session.ts";

export interface TodayDependencies {
  recall: RecallStore;
  practice: PracticeStore;
  mistakes: MistakeStore;
  chapters: ServedChapter[];
  /** The server's clock, which tests replace */
  now: () => Date;
  /** The learner's own calendar day, as YYYY-MM-DD */
  today: (userId: string) => Promise<string>;
}

/** Requests each user may make in a minute */
export const TODAY_LIMITS = { reads: 60 } as const;

/** The mistakes a recall sitting asks about, the same ones Home counts */
const recallsDue = (mistakes: readonly Mistake[]) =>
  mistakes.filter(
    ({ due, step, lineFor }) => due && step !== "check" && lineFor !== null,
  );

function mistakesItem(mistakes: readonly Mistake[]): TodayItem[] {
  const due = recallsDue(mistakes);
  if (due.length === 0) return [];
  const missed = [...new Set(due.map(({ missedOn }) => missedOn))].sort();
  return [
    {
      kind: "mistakes",
      titles: due.map(({ title }) => title),
      missedOn: missed[0] as string,
      severalDays: missed.length > 1,
      dueOn: due.map(({ dueOn }) => dueOn).sort()[0] as string,
    },
  ];
}

const tieOrder = (item: TodayItem) =>
  item.kind === "check" ? `0${item.id}` : "1";

/**
 * Today's work, ranked: checks and mistakes by the oldest due, then each
 * chapter's recall in content order. Mixed practice and priority work join
 * with MER-279 and MER-280.
 */
export function rankToday({
  checks,
  mistakes,
  due,
  chapters,
}: {
  checks: TransferChecksResponse["checks"];
  mistakes: readonly Mistake[];
  due: RecallDueResponse;
  chapters: readonly ChapterKey[];
}): { items: TodayItem[]; next: ChapterKey | null } {
  const owed = [
    ...checks.map(
      ({ kind, ...check }): TodayItem => ({
        kind: "check",
        ...check,
        exerciseKind: kind,
      }),
    ),
    ...mistakesItem(mistakes),
  ].sort((a, b) => {
    const dueA = "dueOn" in a ? a.dueOn : "";
    const dueB = "dueOn" in b ? b.dueOn : "";
    return dueA.localeCompare(dueB) || tieOrder(a).localeCompare(tieOrder(b));
  });
  // Counts come in content order, and only for started chapters
  const recall = due.chapters.flatMap(
    ({ trackId, chapterId, due: cards, offered }): TodayItem[] =>
      cards + offered > 0
        ? [{ kind: "recall", trackId, chapterId, due: cards, offered }]
        : [],
  );
  const started = new Set(
    due.chapters.map(({ trackId, chapterId }) => `${trackId}/${chapterId}`),
  );
  const next = chapters.find(
    ({ trackId, chapterId }) => !started.has(`${trackId}/${chapterId}`),
  );
  return {
    items: [...owed, ...recall],
    next: next ? { trackId: next.trackId, chapterId: next.chapterId } : null,
  };
}

const perMinute = (max: number, groupId: string) => ({
  rateLimit: { max, timeWindow: "1 minute", groupId },
});

export async function registerTodayRoutes(
  scope: FastifyInstance,
  deps: TodayDependencies,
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

  scope.get(
    "/today",
    {
      schema: {
        summary:
          "Today's work in one ranked list, and the chapter to start next",
        tags: ["recall"],
        response: { 200: TodayResponse },
      },
      config: perMinute(TODAY_LIMITS.reads, "today-reads"),
    },
    async (request) => {
      const { user } = request.current as CurrentSession;
      const { chapters, now } = deps;
      const [today, { checks }, { mistakes }, due] = await Promise.all([
        deps.today(user.id),
        transferChecks(
          {
            store: deps.practice,
            mistakes: deps.mistakes,
            chapters,
            now,
            today: deps.today,
          },
          user.id,
        ),
        openMistakes(
          { store: deps.mistakes, chapters, now, today: deps.today },
          user.id,
        ),
        recallDue({ store: deps.recall, chapters }, user.id, now()),
      ]);
      const { items, next } = rankToday({ checks, mistakes, due, chapters });
      return {
        today,
        top: items.slice(0, TODAY_SHOWN),
        more: items.slice(TODAY_SHOWN),
        next,
      } satisfies TodayResponse;
    },
  );
}
