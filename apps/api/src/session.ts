import {
  ConfirmPasswordBody,
  EndOthersResponse,
  type ErrorResponse,
  MeResponse,
  ProviderParams,
  SESSION_ERRORS,
  SessionParams,
  SessionsResponse,
  type SignedInUser,
  type SignInMethods,
} from "@meritory/contracts";
import { recallDate } from "@meritory/learning";
import type {
  CompanyStore,
  DataExport,
  JobStore,
  MarkStore,
  MistakeStore,
  PracticeStore,
  RankStore,
  RecallStore,
  RecordStore,
  SkillRequestStore,
  StampStore,
} from "@meritory/server";
import type { FastifyInstance, FastifyReply } from "fastify";
import { registerAiRoutes } from "./ai.ts";
import { toFetchHeaders } from "./auth-routes.ts";
import { type CodeRunner, registerCodeRoutes } from "./code.ts";
import { registerContentRoutes, type ServedContent } from "./content.ts";
import { registerExportRoutes } from "./export.ts";
import { registerHoursRoutes } from "./hours.ts";
import { type JobDependencies, registerJobRoutes } from "./jobs.ts";
import { registerMarkRoutes } from "./marks.ts";
import { registerMistakeRoutes } from "./mistakes.ts";
import { registerPracticeRoutes } from "./practice.ts";
import { registerProgressRoutes } from "./progress.ts";
import { createTrackRanks } from "./ranks.ts";
import { registerRecallRoutes } from "./recall.ts";
import { registerRecordRoutes } from "./record.ts";
import { createSkillLevels, registerSkillsRoutes } from "./skills.ts";
import { createStampAwards, registerStampRoutes } from "./stamps.ts";
import { registerTodayRoutes } from "./today.ts";

export interface CurrentSession {
  user: SignedInUser;
  sessionId: string;
  /** Signed in, or typed the password, within the last day */
  fresh: boolean;
}

declare module "fastify" {
  interface FastifyRequest {
    /** Always set inside the signed-in scope, and null outside it */
    user: SignedInUser | null;
    current: CurrentSession | null;
  }
}

export interface AccountSessionStore {
  list(
    userId: string,
  ): Promise<
    { id: string; device: string; signedInAt: Date; lastActiveAt: Date }[]
  >;
  /** False when the session is gone or belongs to someone else */
  end(userId: string, sessionId: string): Promise<boolean>;
  endOthers(userId: string, keepId: string): Promise<number>;
  confirmPassword(input: {
    userId: string;
    sessionId: string;
    password: string;
    headers: Headers;
  }): Promise<
    | { ok: true }
    | { ok: false; reason: "wrong_password" }
    | { ok: false; reason: "rate_limited"; retryAfter: number }
  >;
}

export interface SignInMethodDependency {
  list(userId: string): Promise<SignInMethods>;
  unlink(
    userId: string,
    provider: ProviderParams["provider"],
  ): Promise<"unlinked" | "not_linked" | "last_method">;
}

export interface AccountDeletionDependency {
  /** Set-Cookie values that clear the session in this browser */
  delete(userId: string): Promise<{ cookies: string[] }>;
}

export interface SessionDependencies {
  /** The signed-in session for these request headers, or null */
  currentSession(headers: Headers): Promise<CurrentSession | null>;
  accountSessions: AccountSessionStore;
  signInMethods: SignInMethodDependency;
  accountDeletion: AccountDeletionDependency;
  /** Reads a copy of everything the learner made */
  dataExport: DataExport;
  /** Whether this email is the owner's, whose account can't be deleted while it runs the AI */
  isOwner?: (email: string) => boolean;
  /** The only site allowed to send changes */
  webOrigin: string;
  content: ServedContent;
  recall: RecallStore;
  practice: PracticeStore;
  mistakes: MistakeStore;
  marks: MarkStore;
  record: RecordStore;
  ranks: RankStore;
  stamps: StampStore;
  /** Checks coding answers, unset until the runner is set up */
  codeRunner?: CodeRunner;
  /** Says whether AI is open to an account and queues its jobs. Only the worker calls the model. */
  ai?: JobDependencies["ai"];
  /** Saved jobs and their postings, unset where tests don't need them */
  jobs?: JobStore;
  /** Requests for skills no lesson covers, set along with jobs */
  skillRequests?: SkillRequestStore;
  companyFacts?: CompanyStore;
  /** The server's clock, which tests replace */
  now?: () => Date;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const SAME_SITE = new Set(["same-origin", "none"]);

function refuse(reply: FastifyReply, status: number, body: ErrorResponse) {
  return reply.code(status).send(body);
}

/** Routes that need a session. Everything else stays public. */
export async function registerSignedInRoutes(
  v1: FastifyInstance,
  deps: SessionDependencies,
) {
  await v1.register(async (scope) => {
    scope.decorateRequest("user", null);
    scope.decorateRequest("current", null);

    // Personal unless a route sets its own rule, so no cache may keep a copy
    scope.addHook("onSend", async (_request, reply, payload) => {
      if (!reply.hasHeader("cache-control")) {
        reply.header("cache-control", "no-store");
      }
      return payload;
    });

    // Browsers always send these on changes. The phone app sends neither.
    scope.addHook("onRequest", async (request, reply) => {
      if (SAFE_METHODS.has(request.method)) return;
      const origin = request.headers.origin;
      const site = request.headers["sec-fetch-site"];
      if (
        (origin !== undefined && origin !== deps.webOrigin) ||
        (site !== undefined && !SAME_SITE.has(site))
      ) {
        return refuse(reply, 403, {
          code: "forbidden",
          message: "Changes can only come from Meritory.",
        });
      }
    });

    scope.addHook("onRequest", async (request, reply) => {
      const current = await deps.currentSession(toFetchHeaders(request));
      if (!current) {
        return refuse(reply, 401, {
          code: "unauthorized",
          message: "Sign in to continue.",
        });
      }
      request.current = current;
      request.user = current.user;
    });

    const now = deps.now ?? (() => new Date());
    const today = async (userId: string) => {
      const { learner, timeZone } = await deps.recall.settings(userId);
      return recallDate(now(), timeZone, learner.dayStartsAt);
    };

    // One for the skill map and Today, so both reuse the same worked levels
    const skillLevels = createSkillLevels({
      practice: deps.practice,
      recall: deps.recall,
      chapters: deps.content.chapters,
      now,
    });
    const trackRanks = createTrackRanks({
      ranks: deps.ranks,
      levels: skillLevels,
      chapters: deps.content.chapters,
      now,
    });
    const stampAwards = createStampAwards({
      stamps: deps.stamps,
      record: deps.record,
      levels: skillLevels,
      chapters: deps.content.chapters,
      now,
    });
    // One after the other, so the awards reuse the levels the raise just worked out
    const afterCheck = async (userId: string, trackId: string) => {
      await trackRanks.raise(userId, trackId);
      await stampAwards.award(userId, trackId);
    };

    registerContentRoutes(scope, deps.content);
    // Its own scope, so its rate limits stay on recall routes
    await scope.register((recall) =>
      registerRecallRoutes(recall, {
        store: deps.recall,
        chapters: deps.content.chapters,
        now,
        afterCheck,
        company: deps.companyFacts,
      }),
    );
    await scope.register((code) =>
      registerCodeRoutes(code, {
        runner: deps.codeRunner,
        chapters: deps.content.chapters,
        practice: deps.practice,
        now,
        afterMark: (userId) => stampAwards.award(userId),
      }),
    );
    await scope.register((practice) =>
      registerPracticeRoutes(practice, {
        store: deps.practice,
        mistakes: deps.mistakes,
        chapters: deps.content.chapters,
        now,
        today,
        afterCheck,
      }),
    );

    await scope.register((mistakes) =>
      registerMistakeRoutes(mistakes, {
        store: deps.mistakes,
        chapters: deps.content.chapters,
        now,
        today,
      }),
    );

    await scope.register((ai) => registerAiRoutes(ai, { ai: deps.ai }));

    const { jobs, skillRequests } = deps;
    if (jobs && skillRequests) {
      await scope.register((scoped) =>
        registerJobRoutes(scoped, {
          store: jobs,
          chapters: deps.content.chapters,
          ai: deps.ai,
          now,
          today,
          skillLevels,
          recall: deps.recall,
          requests: skillRequests,
          company: deps.companyFacts,
          isOwner: deps.isOwner,
        }),
      );
    }

    await scope.register((hours) =>
      registerHoursRoutes(hours, {
        practice: deps.practice,
        recall: deps.recall,
        now,
      }),
    );

    await scope.register((marks) =>
      registerMarkRoutes(marks, {
        marks: deps.marks,
        recall: deps.recall,
        now,
      }),
    );

    await scope.register((record) =>
      registerRecordRoutes(record, { record: deps.record, now }),
    );

    await scope.register((stamps) =>
      registerStampRoutes(stamps, { stamps: deps.stamps }),
    );

    await scope.register((skills) =>
      registerSkillsRoutes(skills, {
        chapters: deps.content.chapters,
        levels: skillLevels,
      }),
    );

    await scope.register((progress) =>
      registerProgressRoutes(progress, {
        practice: deps.practice,
        recall: deps.recall,
        chapters: deps.content.chapters,
        ranks: trackRanks,
        now,
      }),
    );

    await scope.register((todayScope) =>
      registerTodayRoutes(todayScope, {
        recall: deps.recall,
        practice: deps.practice,
        mistakes: deps.mistakes,
        chapters: deps.content.chapters,
        now,
        today,
        skillLevels,
        jobs: deps.jobs,
        company: deps.companyFacts,
      }),
    );

    await scope.register((exportScope) =>
      registerExportRoutes(exportScope, { store: deps.dataExport, now }),
    );

    const needsConfirm = (reply: FastifyReply) =>
      refuse(reply, 403, {
        code: SESSION_ERRORS.confirmPassword,
        message: "Enter your password to keep going.",
      });

    scope.get(
      "/me",
      {
        schema: {
          summary: "The signed-in user",
          tags: ["account"],
          response: { 200: MeResponse },
        },
      },
      async (request) => {
        const { user } = request.current as CurrentSession;
        const [signInMethods, timeZone] = await Promise.all([
          deps.signInMethods.list(user.id),
          deps.recall.timeZone(user.id),
        ]);
        const owner = deps.isOwner?.(user.email) ?? false;
        return { ...user, signInMethods, timeZone, owner };
      },
    );

    scope.delete(
      "/me",
      {
        schema: {
          summary: "Delete the account and everything in it",
          tags: ["account"],
        },
      },
      async (request, reply) => {
        const { user, fresh } = request.current as CurrentSession;
        // Before the password check, since no password would let it through
        if (deps.isOwner?.(user.email)) {
          return refuse(reply, 409, {
            code: SESSION_ERRORS.ownerAccount,
            message:
              "This account runs Meritory's AI, so it can't be deleted. Nothing was removed.",
          });
        }
        if (!fresh) return needsConfirm(reply);
        const { cookies } = await deps.accountDeletion.delete(user.id);
        if (cookies.length > 0) reply.header("set-cookie", cookies);
        return reply.code(204).send();
      },
    );

    scope.get(
      "/me/sessions",
      {
        schema: {
          summary: "Where the signed-in user is signed in",
          tags: ["account"],
          response: { 200: SessionsResponse },
        },
      },
      async (request) => {
        const { user, sessionId } = request.current as CurrentSession;
        const sessions = (await deps.accountSessions.list(user.id))
          .map((session) => ({
            id: session.id,
            device: session.device,
            signedInAt: session.signedInAt.toISOString(),
            lastActiveAt: session.lastActiveAt.toISOString(),
            current: session.id === sessionId,
          }))
          // This device first, then the most recently active
          .sort((a, b) => Number(b.current) - Number(a.current));
        return { sessions };
      },
    );

    scope.delete<{ Params: SessionParams }>(
      "/me/sessions/:id",
      {
        schema: {
          summary: "Sign out one other session",
          tags: ["account"],
          params: SessionParams,
        },
      },
      async (request, reply) => {
        const { user, sessionId, fresh } = request.current as CurrentSession;
        if (!fresh) return needsConfirm(reply);
        if (request.params.id === sessionId) {
          return refuse(reply, 400, {
            code: SESSION_ERRORS.currentSession,
            message: "Use Sign out to end this session.",
          });
        }
        // Someone else's session answers the same as one that's gone
        if (!(await deps.accountSessions.end(user.id, request.params.id))) {
          return refuse(reply, 404, {
            code: "not_found",
            message: "That session already ended.",
          });
        }
        return reply.code(204).send();
      },
    );

    scope.post(
      "/me/sessions/end-others",
      {
        schema: {
          summary: "Sign out every session except this one",
          tags: ["account"],
          response: { 200: EndOthersResponse },
        },
      },
      async (request, reply) => {
        const { user, sessionId, fresh } = request.current as CurrentSession;
        if (!fresh) return needsConfirm(reply);
        const ended = await deps.accountSessions.endOthers(user.id, sessionId);
        return { ended };
      },
    );

    scope.delete<{ Params: ProviderParams }>(
      "/me/sign-in-methods/:provider",
      {
        schema: {
          summary: "Unlink GitHub or Google",
          tags: ["account"],
          params: ProviderParams,
        },
      },
      async (request, reply) => {
        const { user, fresh } = request.current as CurrentSession;
        if (!fresh) return needsConfirm(reply);
        const result = await deps.signInMethods.unlink(
          user.id,
          request.params.provider,
        );
        if (result === "not_linked") {
          return refuse(reply, 404, {
            code: "not_found",
            message: "That provider isn't linked.",
          });
        }
        if (result === "last_method") {
          return refuse(reply, 409, {
            code: SESSION_ERRORS.lastMethod,
            message: "Keep at least one way to sign in.",
          });
        }
        return reply.code(204).send();
      },
    );

    scope.post<{ Body: ConfirmPasswordBody }>(
      "/me/confirm-password",
      {
        schema: {
          summary: "Type the password again before ending sessions",
          tags: ["account"],
          body: ConfirmPasswordBody,
        },
      },
      async (request, reply) => {
        const { user, sessionId } = request.current as CurrentSession;
        const result = await deps.accountSessions.confirmPassword({
          userId: user.id,
          sessionId,
          password: request.body.password,
          headers: toFetchHeaders(request),
        });
        if (result.ok) return reply.code(204).send();
        if (result.reason === "rate_limited") {
          reply.header("retry-after", String(result.retryAfter));
          return refuse(reply, 429, {
            code: "rate_limited",
            message: "Too many tries.",
          });
        }
        return refuse(reply, 400, {
          code: SESSION_ERRORS.wrongPassword,
          message: "That isn't your password.",
        });
      },
    );
  });
}
