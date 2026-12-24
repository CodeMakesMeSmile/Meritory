import rateLimit from "@fastify/rate-limit";
import {
  CODE_ERRORS,
  type CodeLanguage,
  CodeRunBody,
  type CodeRunResponse,
  CodeRunResult,
  type ErrorResponse,
  MAX_CODE_BYTES,
  MAX_RUNS,
  PRACTICE_ERRORS,
} from "@meritory/contracts";
import type { PracticeStore } from "@meritory/server";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { ServedChapter } from "./content.ts";
import { runJson } from "./practice.ts";
import type { CurrentSession } from "./session.ts";
import type { View } from "./view.ts";

/** What the runner said, in terms the route answers with */
export type RunnerAnswer =
  | { kind: "ok"; result: CodeRunResponse }
  | { kind: "busy" }
  | { kind: "offline" }
  | { kind: "failed" };

export interface CodeRunner {
  run(request: {
    language: CodeLanguage;
    code: string;
    signature: Record<string, unknown>;
    cases: unknown[];
  }): Promise<RunnerAnswer>;
}

/** A run waits this long before it counts as failed, above the runner's own limits */
const RUNNER_TIMEOUT_MS = 60_000;

/** Calls the runner inside WSL2 on localhost, see docs/runner.md */
export function createCodeRunner(options: {
  url: string;
  token: string;
  fetch?: typeof fetch;
}): CodeRunner {
  const send = options.fetch ?? fetch;
  return {
    async run(request) {
      let res: Response;
      try {
        res = await send(`${options.url}/runs`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${options.token}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(request),
          signal: AbortSignal.timeout(RUNNER_TIMEOUT_MS),
        });
      } catch (error) {
        const name = (error as Error).name;
        return name === "TimeoutError"
          ? { kind: "failed" }
          : { kind: "offline" };
      }
      if (res.status === 429) return { kind: "busy" };
      if (!res.ok) return { kind: "failed" };
      return { kind: "ok", result: (await res.json()) as CodeRunResponse };
    },
  };
}

export interface CodeDependencies {
  /** Unset when RUNNER_URL and RUNNER_TOKEN aren't */
  runner?: CodeRunner;
  chapters: ServedChapter[];
  /** Every checked run is saved to its practice session */
  practice: PracticeStore;
  /** The server's clock, which tests replace */
  now: () => Date;
  /** Awards stamps after a run earns a mark */
  afterMark: (userId: string) => Promise<void>;
}

/** Test names come from the exercise's cases, so this only guards the database */
const MAX_TEST_NAME = 200;

/** Runs each user may start in a minute */
export const CODE_RUN_LIMIT = 20;

function refuse(reply: FastifyReply, status: number, body: ErrorResponse) {
  return reply.code(status).send(body);
}

const OFFLINE =
  "The code runner isn't running. Start it in Ubuntu, then try again.";
const TOO_LARGE = "Your code is over 64 KB. Shorten it, then run it again.";

export async function registerCodeRoutes(
  scope: FastifyInstance,
  view: View<CodeDependencies>,
) {
  await scope.register(rateLimit, {
    global: false,
    hook: "preHandler",
    keyGenerator: (request) => request.user?.id ?? request.ip,
    errorResponseBuilder: (_request, context) => ({
      statusCode: 429,
      message: `Too many runs. Try again in ${context.after}.`,
    }),
  });

  const running = new Set<string>();

  scope.post<{ Body: CodeRunBody }>(
    "/code/runs",
    {
      bodyLimit: 128 * 1024,
      schema: {
        summary: "Check an answer to a coding exercise against its cases",
        tags: ["code"],
        body: CodeRunBody,
        response: { 200: CodeRunResult },
      },
      config: {
        rateLimit: {
          max: CODE_RUN_LIMIT,
          timeWindow: "1 minute",
          groupId: "code-runs",
        },
      },
    },
    async (request, reply) => {
      const deps = view(request);
      const { sessionId, trackId, chapterId, exerciseId, language, code } =
        request.body;
      const exercise = deps.chapters
        .find((c) => c.trackId === trackId && c.chapterId === chapterId)
        ?.coding?.find((e) => e.id === exerciseId);
      if (!exercise) {
        return refuse(reply, 404, {
          code: "not_found",
          message: "That coding exercise doesn't exist.",
        });
      }
      if (Buffer.byteLength(code) > MAX_CODE_BYTES) {
        return refuse(reply, 413, {
          code: CODE_ERRORS.codeTooLarge,
          message: TOO_LARGE,
        });
      }
      if (!deps.runner) {
        return refuse(reply, 503, {
          code: CODE_ERRORS.runnerOffline,
          message: OFFLINE,
        });
      }
      const { user } = request.current as CurrentSession;
      // Checked before the run, so a run that can't be saved doesn't use the runner
      const session = await deps.practice.session(user.id, sessionId);
      if (
        !session ||
        session.trackId !== trackId ||
        session.chapterId !== chapterId ||
        session.exerciseId !== exerciseId
      ) {
        return refuse(reply, 404, {
          code: "not_found",
          message: "That practice session doesn't exist.",
        });
      }
      if (session.finishedAt) {
        return refuse(reply, 409, {
          code: PRACTICE_ERRORS.finished,
          message: "This session is finished. Start a new one to run tests.",
        });
      }
      if (session.runs.length >= MAX_RUNS) {
        return refuse(reply, 409, {
          code: PRACTICE_ERRORS.runLimit,
          message: `This session has ${MAX_RUNS} saved runs. Finish it, then start a new one.`,
        });
      }
      // One run each, so no one person holds every runner slot
      if (running.has(user.id)) {
        return refuse(reply, 429, {
          code: CODE_ERRORS.runInProgress,
          message: "A run is still going. Wait for it to finish.",
        });
      }
      running.add(user.id);
      const started = deps.now();
      let answer: RunnerAnswer;
      try {
        answer = await deps.runner.run({
          language,
          code,
          signature: exercise.signature,
          cases: exercise.cases,
        });
      } finally {
        running.delete(user.id);
      }
      switch (answer.kind) {
        case "ok": {
          const saved = await deps.practice.addRun(user.id, sessionId, {
            language,
            status: answer.result.status,
            tests: answer.result.tests.map((test) => ({
              name: test.name.slice(0, MAX_TEST_NAME),
              status: test.status,
            })),
            code,
            durationMs: Math.max(0, deps.now().getTime() - started.getTime()),
            ranAt: started,
          });
          if (saved.kind === "saved" && saved.marked) {
            await deps.afterMark(user.id);
          }
          return {
            ...answer.result,
            run: saved.kind === "saved" ? runJson(saved.run) : null,
          };
        }
        case "busy":
          return refuse(reply, 429, {
            code: CODE_ERRORS.runnerBusy,
            message: "The runner is busy. Try again in a moment.",
          });
        case "offline":
          return refuse(reply, 503, {
            code: CODE_ERRORS.runnerOffline,
            message: OFFLINE,
          });
        default:
          return refuse(reply, 502, {
            code: CODE_ERRORS.runnerFailed,
            message: "The runner couldn't check that. Try again.",
          });
      }
    },
  );
}
