import rateLimit from "@fastify/rate-limit";
import { COMPANY_TRACK, ProgressResponse } from "@meritory/contracts";
import {
  firstTryPasses,
  practiceResults,
  progressStart,
  READINESS_GOALS,
  recallResults,
  rehearsalPasses,
  rehearsalResults,
  weekStart,
} from "@meritory/learning";
import type { PracticeStore, RecallStore } from "@meritory/server";
import type { FastifyInstance } from "fastify";
import type { ServedChapter } from "./content.ts";
import { interviewAnswer } from "./learner-day.ts";
import type { TrackRanks } from "./ranks.ts";
import { servedCards } from "./served-cards.ts";
import type { CurrentSession } from "./session.ts";
import { perView, type View } from "./view.ts";

export interface ProgressDependencies {
  practice: PracticeStore;
  recall: RecallStore;
  chapters: ServedChapter[];
  ranks: TrackRanks;
  /** The server's clock, which tests replace */
  now: () => Date;
}

/** Reads each user may make in a minute */
export const PROGRESS_READS = 60;

/** A count toward a goal, which never goes past it */
const gate = (passed: number, goal: number) => ({
  passed: Math.min(passed, goal),
  goal,
});

export async function registerProgressRoutes(
  scope: FastifyInstance,
  view: View<ProgressDependencies>,
) {
  const indexOf = perView((deps: ProgressDependencies) => ({
    trackIds: [...new Set(deps.chapters.map(({ trackId }) => trackId))],
    medium: new Set(
      deps.chapters.flatMap(({ trackId, exercises = [] }) =>
        exercises
          .filter((exercise) => exercise.difficulty === "medium")
          .map((exercise) => `${trackId}/${exercise.id}`),
      ),
    ),
  }));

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
    "/progress",
    {
      schema: {
        summary:
          "Your recall, practice, and rehearsal results, and the readiness goals",
        tags: ["progress"],
        response: { 200: ProgressResponse },
      },
      config: {
        rateLimit: { max: PROGRESS_READS, timeWindow: "1 minute" },
      },
    },
    async (request) => {
      const deps = view(request);
      const { trackIds, medium } = indexOf(deps);
      const { user } = request.current as CurrentSession;
      const now = deps.now();
      const { day, queue } = await servedCards(
        deps.recall,
        deps.chapters,
        user.id,
        now,
      );
      const { learner, timeZone } = day.stored;
      const since = progressStart(now, timeZone, learner.dayStartsAt);
      const [answers, finished, ranks] = await Promise.all([
        deps.recall.answersSince(user.id, since),
        deps.practice.finished(user.id),
        deps.ranks.all(user.id),
      ]);
      const byTrack = practiceResults(finished, since);
      // Company cards are about one job, not a skill, so Progress leaves them out
      const counted = answers.filter(
        ({ trackId }) => trackId !== COMPANY_TRACK,
      );
      return {
        recall: {
          ...recallResults(
            counted.map((answer) => ({
              ...answer,
              card: `${answer.trackId}/${answer.chapterId}/${answer.cardId}`,
            })),
            weekStart(now, timeZone, learner.dayStartsAt),
            timeZone,
            learner.dayStartsAt,
          ),
          answeredAny: counted.length > 0,
          dueToday: queue.filter(
            ({ scheduleStatus }) => scheduleStatus !== "new",
          ).length,
          target: Math.round(
            interviewAnswer(day.stored, now).answer.target * 100,
          ),
        },
        tracks: trackIds.flatMap((trackId) => {
          const results = byTrack.get(trackId);
          return results ? [{ trackId, ...results }] : [];
        }),
        ranks,
        rehearsals: rehearsalResults(finished, since).map((rehearsal) => ({
          ...rehearsal,
          finishedAt: rehearsal.finishedAt.toISOString(),
        })),
        gates: {
          firstTries: gate(
            firstTryPasses(finished, (trackId, exerciseId) =>
              medium.has(`${trackId}/${exerciseId}`),
            ),
            READINESS_GOALS.firstTries,
          ),
          rehearsals: gate(
            rehearsalPasses(finished),
            READINESS_GOALS.rehearsals,
          ),
        },
      } satisfies ProgressResponse;
    },
  );
}
