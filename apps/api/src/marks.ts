import rateLimit from "@fastify/rate-limit";
import { MARK_AVERAGE_WEEKS, MarksResponse } from "@meritory/contracts";
import { recentWeeks } from "@meritory/learning";
import type { MarkStore, RecallStore } from "@meritory/server";
import type { FastifyInstance } from "fastify";
import type { CurrentSession } from "./session.ts";

export interface MarkDependencies {
  marks: MarkStore;
  recall: RecallStore;
  /** The server's clock, which tests replace */
  now: () => Date;
}

/** Reads each user may make in a minute */
export const MARK_READS = 60;

export async function registerMarkRoutes(
  scope: FastifyInstance,
  deps: MarkDependencies,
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
    "/me/marks",
    {
      schema: {
        summary: "Your marks from checked work, by week",
        tags: ["marks"],
        response: { 200: MarksResponse },
      },
      config: {
        rateLimit: { max: MARK_READS, timeWindow: "1 minute" },
      },
    },
    async (request) => {
      // Only ever the session's own user, so no one else's marks can be asked for
      const { user } = request.current as CurrentSession;
      const { learner, timeZone } = await deps.recall.settings(user.id);
      const weeks = recentWeeks(
        deps.now(),
        MARK_AVERAGE_WEEKS + 1,
        timeZone,
        learner.dayStartsAt,
      );
      const totals = await deps.marks.weekTotals(
        user.id,
        weeks.map((week) => week.start),
      );
      const finished = totals
        .slice(0, MARK_AVERAGE_WEEKS)
        .reduce((sum, marks) => sum + marks, 0);
      return {
        weeks: weeks.map((week, i) => ({
          start: week.date,
          marks: totals[i] ?? 0,
        })),
        thisWeek: totals.at(-1) ?? 0,
        average: Math.round((finished / MARK_AVERAGE_WEEKS) * 10) / 10,
      } satisfies MarksResponse;
    },
  );
}
