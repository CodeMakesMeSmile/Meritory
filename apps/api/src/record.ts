import rateLimit from "@fastify/rate-limit";
import {
  AwayWeekBody,
  type ErrorResponse,
  PracticeEmailsBody,
  PracticeGoalBody,
  RECORD_ERRORS,
  RecordResponse,
} from "@meritory/contracts";
import {
  type AwayWeekProblem,
  awayWeekProblem,
  learnerRecord,
} from "@meritory/learning";
import type { RecordStore } from "@meritory/server";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { CurrentSession } from "./session.ts";

export interface RecordDependencies {
  record: RecordStore;
  /** The server's clock, which tests replace */
  now: () => Date;
}

/** Requests each user may make in a minute */
export const RECORD_LIMITS = { reads: 60, writes: 20 } as const;

const BODY_LIMIT = 1024;

const AWAY_PROBLEMS: Record<AwayWeekProblem, ErrorResponse> = {
  not_monday: {
    code: RECORD_ERRORS.notMonday,
    message: "Pick the Monday that starts the week.",
  },
  passed: {
    code: RECORD_ERRORS.passed,
    message: "That week has passed. Pick this week or a later one.",
  },
  too_far: {
    code: RECORD_ERRORS.tooFar,
    message: "That week is too far ahead. Pick one within a year.",
  },
};

export async function registerRecordRoutes(
  scope: FastifyInstance,
  deps: RecordDependencies,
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

  const perMinute = (max: number, groupId: string) => ({
    rateLimit: { max, timeWindow: "1 minute", groupId },
  });

  async function recordOf(userId: string) {
    const inputs = await deps.record.inputs(userId);
    return learnerRecord({ ...inputs, now: deps.now() });
  }

  async function answer(userId: string): Promise<RecordResponse> {
    const [record, emails] = await Promise.all([
      recordOf(userId),
      deps.record.emails(userId),
    ]);
    return {
      daysOnRecord: record.daysOnRecord,
      bestRun: record.bestRun,
      goal: record.thisWeek.goal,
      nextGoal: record.nextGoal,
      thisWeek: {
        start: record.thisWeek.date,
        practiceDays: record.thisWeek.practiceDays,
        goal: record.thisWeek.goal,
        away: record.thisWeek.away,
        todayCounts: record.thisWeek.todayCounts,
      },
      awayWeeksLeft: record.awayWeeksLeft,
      awayWeeks: record.upcomingAway,
      weeklySummary: emails.weeklySummary,
      reminderDay: emails.reminderDay,
    };
  }

  function refuse(reply: FastifyReply, status: number, body: ErrorResponse) {
    return reply.code(status).send(body);
  }

  scope.get(
    "/me/record",
    {
      schema: {
        summary: "Your practice days on record and this week's goal",
        tags: ["record"],
        response: { 200: RecordResponse },
      },
      config: perMinute(RECORD_LIMITS.reads, "record-reads"),
    },
    async (request) => {
      // Only ever the session's own user, so no one else's record can be asked for
      const { user } = request.current as CurrentSession;
      return answer(user.id);
    },
  );

  scope.put<{ Body: PracticeGoalBody }>(
    "/me/practice-goal",
    {
      bodyLimit: BODY_LIMIT,
      schema: {
        summary: "Set practice days a week. It applies from next week.",
        tags: ["record"],
        body: PracticeGoalBody,
        response: { 200: RecordResponse },
      },
      config: perMinute(RECORD_LIMITS.writes, "record-writes"),
    },
    async (request) => {
      const { user } = request.current as CurrentSession;
      await deps.record.setGoal(user.id, request.body.goal, deps.now());
      return answer(user.id);
    },
  );

  scope.put<{ Body: PracticeEmailsBody }>(
    "/me/practice-emails",
    {
      bodyLimit: BODY_LIMIT,
      schema: {
        summary:
          "Turn the Monday summary or the goal reminder on or off. Both start off.",
        tags: ["record"],
        body: PracticeEmailsBody,
        response: { 200: RecordResponse },
      },
      config: perMinute(RECORD_LIMITS.writes, "record-writes"),
    },
    async (request) => {
      const { user } = request.current as CurrentSession;
      await deps.record.setEmails(user.id, request.body);
      return answer(user.id);
    },
  );

  scope.post<{ Body: AwayWeekBody }>(
    "/me/away-weeks",
    {
      bodyLimit: BODY_LIMIT,
      schema: {
        summary:
          "Take this week or a later one as an Away week, which counts neither way",
        tags: ["record"],
        body: AwayWeekBody,
        response: { 200: RecordResponse },
      },
      config: perMinute(RECORD_LIMITS.writes, "record-writes"),
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      const { week } = request.body;
      const { thisWeek } = await recordOf(user.id);
      const problem = awayWeekProblem(week, thisWeek.date);
      if (problem) return refuse(reply, 400, AWAY_PROBLEMS[problem]);
      const added = await deps.record.addAwayWeek(user.id, week);
      if (added === "quarter_full") {
        return refuse(reply, 409, {
          code: RECORD_ERRORS.quarterFull,
          message: "You've taken both Away weeks for that quarter.",
        });
      }
      return answer(user.id);
    },
  );
}
