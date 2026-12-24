import rateLimit from "@fastify/rate-limit";
import {
  type Mistake,
  type RecallDueResponse,
  TODAY_SHOWN,
  type TodayItem,
  TodayResponse,
  type TransferChecksResponse,
} from "@meritory/contracts";
import { recallDate, weekStart } from "@meritory/learning";
import type {
  CompanyStore,
  JobStore,
  MistakeStore,
  PracticeStore,
  RecallStore,
} from "@meritory/server";
import type { FastifyInstance } from "fastify";
import type { ChapterKey, ServedChapter } from "./content.ts";
import { activePlan } from "./jobs.ts";
import { openMistakes } from "./mistakes.ts";
import { mixedPool } from "./mixed.ts";
import { planNext } from "./plan.ts";
import { checkedExercises, transferChecks } from "./practice.ts";
import { type PriorityPick, pickPriority } from "./priority.ts";
import { companyDue, recallDue } from "./recall.ts";
import { type RehearsalPick, suggestRehearsal } from "./rehearsal.ts";
import type { CurrentSession } from "./session.ts";
import type { SkillLevels } from "./skills.ts";
import type { View } from "./view.ts";

export interface TodayDependencies {
  recall: RecallStore;
  practice: PracticeStore;
  mistakes: MistakeStore;
  chapters: ServedChapter[];
  /** The server's clock, which tests replace */
  now: () => Date;
  /** The learner's own calendar day, as YYYY-MM-DD */
  today: (userId: string) => Promise<string>;
  /** The skill map's levels, so Today and the skill map agree */
  skillLevels: SkillLevels;
  /** Saved jobs, whose active one picks the next chapter. Unset leaves the usual order. */
  jobs?: JobStore;
  /** Company cards from the learner's jobs, listed after the lessons' cards */
  company?: Pick<CompanyStore, "liveCards">;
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
 * chapter's recall in content order, then the week's rehearsal, then mixed
 * practice, then priority work.
 */
export function rankToday({
  checks,
  mistakes,
  due,
  chapters,
  rehearsal = null,
  mixed = 0,
  priority = null,
  company = [],
}: {
  checks: TransferChecksResponse["checks"];
  mistakes: readonly Mistake[];
  due: RecallDueResponse;
  chapters: readonly ChapterKey[];
  /** The week's timed rehearsal, or null outside the interview weeks and once one is finished */
  rehearsal?: RehearsalPick | null;
  /** Patterns mixed practice serves today, or 0 once it's done for the day */
  mixed?: number;
  /** The weakest skill studied but not shown, or null once worked on today */
  priority?: PriorityPick | null;
  /** Each job's company cards due today */
  company?: readonly TodayItem[];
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
    items: [
      ...owed,
      ...recall,
      ...company,
      // Below everything owed, and above the daily extras, since it has a date
      ...(rehearsal ? [{ kind: "rehearsal" as const, ...rehearsal }] : []),
      ...(mixed > 0 ? [{ kind: "mixed" as const, patterns: mixed }] : []),
      ...(priority ? [{ kind: "priority" as const, ...priority }] : []),
    ],
    next: next ? { trackId: next.trackId, chapterId: next.chapterId } : null,
  };
}

const perMinute = (max: number, groupId: string) => ({
  rateLimit: { max, timeWindow: "1 minute", groupId },
});

export async function registerTodayRoutes(
  scope: FastifyInstance,
  view: View<TodayDependencies>,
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
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      const { chapters, now } = deps;
      const [today, { checks }, { mistakes }, due, finished, settings] =
        await Promise.all([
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
          deps.practice.finished(user.id),
          deps.recall.settings(user.id),
        ]);
      const company = deps.company
        ? await companyDue(
            { store: deps.recall, chapters, company: deps.company },
            user.id,
            now(),
          )
        : [];
      const { timeZone, learner, interviewDate } = settings;
      // Read only with a date set, since nothing else needs checks that aren't due yet
      const owed = interviewDate
        ? await checkedExercises(
            { store: deps.practice, mistakes: deps.mistakes, chapters },
            user.id,
          )
        : [];
      const dayOf = (time: Date) =>
        recallDate(time, timeZone, learner.dayStartsAt);
      const tracks = [...new Set(chapters.map(({ trackId }) => trackId))];
      const levels = await Promise.all(
        tracks.map(async (trackId) => ({
          trackId,
          skills: (await deps.skillLevels(user.id, trackId)).skills,
        })),
      );
      // One mixed exercise a day, so it leaves the list once one is finished today
      const mixedToday = finished.some(
        ({ mixed, finishedAt }) => mixed && dayOf(finishedAt) === today,
      );
      const { items, next } = rankToday({
        checks,
        mistakes,
        due,
        chapters,
        rehearsal: suggestRehearsal({
          chapters,
          finished,
          interviewDate,
          settings: learner,
          today,
          weekStart: weekStart(now(), timeZone, learner.dayStartsAt),
          owed,
        }),
        mixed: mixedToday ? 0 : mixedPool(chapters, finished).length,
        priority: pickPriority({ chapters, levels, finished, today, dayOf }),
        company,
      });
      // The active job only reorders new chapters, so nothing due moves
      const forJob = deps.jobs
        ? await activePlan(
            {
              store: deps.jobs,
              chapters,
              skillLevels: deps.skillLevels,
              recall: deps.recall,
            },
            user.id,
          )
        : null;
      const started = new Set(
        due.chapters.map(({ trackId, chapterId }) => `${trackId}/${chapterId}`),
      );
      return {
        today,
        top: items.slice(0, TODAY_SHOWN),
        more: items.slice(TODAY_SHOWN),
        next:
          (forJob && planNext(forJob.plan.learnFirst, chapters, started)) ??
          next,
      } satisfies TodayResponse;
    },
  );
}
