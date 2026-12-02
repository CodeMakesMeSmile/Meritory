import rateLimit from "@fastify/rate-limit";
import { WeekHoursResponse } from "@meritory/contracts";
import { weekStart } from "@meritory/learning";
import type { PracticeStore, RecallStore } from "@meritory/server";
import type { FastifyInstance } from "fastify";
import type { CurrentSession } from "./session.ts";

export interface HoursDependencies {
  practice: PracticeStore;
  recall: RecallStore;
  /** The server's clock, which tests replace */
  now: () => Date;
}

/** Reads each user may make in a minute */
export const HOURS_READS = 60;

export async function registerHoursRoutes(
  scope: FastifyInstance,
  deps: HoursDependencies,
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
    "/hours/week",
    {
      schema: {
        summary: "Your practice and recall time in use since Monday",
        tags: ["hours"],
        response: { 200: WeekHoursResponse },
      },
      config: {
        rateLimit: { max: HOURS_READS, timeWindow: "1 minute" },
      },
    },
    async (request) => {
      const { user } = request.current as CurrentSession;
      const { learner, timeZone } = await deps.recall.settings(user.id);
      const since = weekStart(deps.now(), timeZone, learner.dayStartsAt);
      const [practiceSeconds, recallMs] = await Promise.all([
        deps.practice.timeSince(user.id, since),
        deps.recall.reviewMsSince(user.id, since),
      ]);
      return {
        weekStart: since.toISOString(),
        practiceSeconds,
        recallSeconds: Math.floor(recallMs / 1000),
      } satisfies WeekHoursResponse;
    },
  );
}
