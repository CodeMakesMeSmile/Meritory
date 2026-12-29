import {
  APPROVAL_ERRORS,
  ConfirmPasswordBody,
  EndOthersResponse,
  type ErrorResponse,
  MeResponse,
  PasskeyParams,
  ProviderParams,
  RenamePasskeyBody,
  SESSION_ERRORS,
  SessionParams,
  SessionsResponse,
  type SignedInUser,
  type SignInMethods,
} from "@meritory/contracts";
import { recallDate } from "@meritory/learning";
import type {
  ApprovalStore,
  CompanyStore,
  DataExport,
  JobStore,
  MarkStore,
  MistakeStore,
  PracticeStore,
  ProgressStore,
  RankStore,
  RecallStore,
  RecordStore,
  SkillRequestStore,
  StampStore,
} from "@meritory/server";
import type { FastifyInstance, FastifyReply } from "fastify";
import { registerAiRoutes } from "./ai.ts";
import { registerApprovalRoutes } from "./approvals.ts";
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
import { registerResetRoutes } from "./reset.ts";
import { createSkillLevels, registerSkillsRoutes } from "./skills.ts";
import { createStampAwards, registerStampRoutes } from "./stamps.ts";
import { registerTodayRoutes } from "./today.ts";
import type { View } from "./view.ts";

export interface CurrentSession {
  user: SignedInUser;
  sessionId: string;
  /** Signed in, or typed the password, within the last day */
  fresh: boolean;
  /** Whether the account's own address was confirmed. An approval only counts for one that was. */
  emailVerified?: boolean;
}

declare module "fastify" {
  interface FastifyRequest {
    /** Always set inside the signed-in scope, and null outside it */
    user: SignedInUser | null;
    current: CurrentSession | null;
    /** Whether this account gets the lessons. False only where they're for approved accounts and it isn't one. */
    lessons: boolean;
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
  /** False when it's gone or belongs to someone else */
  renamePasskey(userId: string, id: string, name: string): Promise<boolean>;
  deletePasskey(
    userId: string,
    id: string,
  ): Promise<"deleted" | "not_found" | "last_method">;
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
  /** What an account gets until it's approved. Unset, every account gets the lessons. */
  sample?: ServedContent;
  /** The email addresses the owner approved */
  approvals?: ApprovalStore;
  recall: RecallStore;
  practice: PracticeStore;
  mistakes: MistakeStore;
  marks: MarkStore;
  record: RecordStore;
  ranks: RankStore;
  stamps: StampStore;
  /** Counts and clears a learner's study, unset where tests don't need it */
  progress?: ProgressStore;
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
    scope.decorateRequest("lessons", false);
    const isOwner = (email: string) => deps.isOwner?.(email) ?? false;
    // Set where lessons are for approved accounts, with the store that says who is
    const approval =
      deps.sample && deps.approvals
        ? { sample: deps.sample, approvals: deps.approvals }
        : undefined;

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
      // Read on every request, so approving shows the lessons without signing in again
      request.lessons =
        !approval ||
        isOwner(current.user.email) ||
        (current.emailVerified === true &&
          (await approval.approvals.has(current.user.email)));
    });

    const now = deps.now ?? (() => new Date());
    const dayOf = async (userId: string, at: Date) => {
      const { learner, timeZone } = await deps.recall.settings(userId);
      return recallDate(at, timeZone, learner.dayStartsAt);
    };
    const today = (userId: string) => dayOf(userId, now());

    /** Everything built from one bundle, so a route only ever holds the content its account gets */
    const viewOf = (content: ServedContent) => {
      const { chapters } = content;
      const { recall, practice, mistakes } = deps;
      // One for the skill map and Today, so both reuse the same worked levels
      const skillLevels = createSkillLevels({
        practice,
        recall,
        chapters,
        now,
      });
      const trackRanks = createTrackRanks({
        ranks: deps.ranks,
        levels: skillLevels,
        chapters,
        now,
      });
      const stampAwards = createStampAwards({
        stamps: deps.stamps,
        record: deps.record,
        levels: skillLevels,
        chapters,
        now,
      });
      // One after the other, so the awards reuse the levels the raise just worked out
      const afterCheck = async (userId: string, trackId: string) => {
        await trackRanks.raise(userId, trackId);
        await stampAwards.award(userId, trackId);
      };
      return {
        content,
        recall: {
          store: recall,
          chapters,
          now,
          afterCheck,
          company: deps.companyFacts,
        },
        code: {
          runner: deps.codeRunner,
          chapters,
          practice,
          now,
          afterMark: (userId: string) => stampAwards.award(userId),
        },
        practice: {
          store: practice,
          mistakes,
          chapters,
          now,
          today,
          afterCheck,
          hasRunner: deps.codeRunner !== undefined,
        },
        mistakes: { store: mistakes, chapters, now, today, dayOf },
        skills: { chapters, levels: skillLevels },
        progress: { practice, recall, chapters, ranks: trackRanks, now },
        today: {
          recall,
          practice,
          mistakes,
          chapters,
          now,
          today,
          skillLevels,
          jobs: deps.jobs,
          company: deps.companyFacts,
        },
      };
    };
    const lessons = viewOf(deps.content);
    const sample = approval ? viewOf(approval.sample) : lessons;
    /** The lessons for an approved account, and the sample for everyone else */
    const pick =
      <K extends keyof typeof lessons>(part: K): View<(typeof lessons)[K]> =>
      (request) =>
        (request.lessons ? lessons : sample)[part];

    registerContentRoutes(scope, pick("content"));
    // Its own scope, so its rate limits stay on recall routes
    await scope.register((recall) =>
      registerRecallRoutes(recall, pick("recall")),
    );
    await scope.register((code) => registerCodeRoutes(code, pick("code")));
    await scope.register((practice) =>
      registerPracticeRoutes(practice, pick("practice")),
    );
    await scope.register((mistakes) =>
      registerMistakeRoutes(mistakes, pick("mistakes")),
    );

    await scope.register((ai) => registerAiRoutes(ai, { ai: deps.ai }));

    const { jobs, skillRequests } = deps;
    if (jobs && skillRequests) {
      await scope.register((scoped) => {
        // Job prep is built from the lessons, so an account without them has none
        scoped.addHook("onRequest", async (request, reply) => {
          if (request.lessons) return;
          return refuse(reply, 403, {
            code: APPROVAL_ERRORS.lessonsNotOpen,
            message: "Job prep opens with the lessons.",
          });
        });
        return registerJobRoutes(scoped, {
          store: jobs,
          chapters: deps.content.chapters,
          ai: deps.ai,
          now,
          today,
          skillLevels: lessons.today.skillLevels,
          recall: deps.recall,
          requests: skillRequests,
          company: deps.companyFacts,
          isOwner: deps.isOwner,
        });
      });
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
      registerSkillsRoutes(skills, pick("skills")),
    );
    await scope.register((progress) =>
      registerProgressRoutes(progress, pick("progress")),
    );
    await scope.register((todayScope) =>
      registerTodayRoutes(todayScope, pick("today")),
    );

    const { progress } = deps;
    if (progress) {
      await scope.register((reset) =>
        registerResetRoutes(reset, { progress, isOwner, now }, pick("skills")),
      );
    }

    const { approvals } = deps;
    if (approvals) {
      await scope.register((scoped) =>
        registerApprovalRoutes(scoped, {
          approvals,
          isOwner,
          on: approval !== undefined,
          dayOf: async (userId, time) => {
            const { learner, timeZone } = await deps.recall.settings(userId);
            return recallDate(time, timeZone, learner.dayStartsAt);
          },
        }),
      );
    }

    await scope.register((exportScope) =>
      registerExportRoutes(exportScope, { store: deps.dataExport, now }),
    );

    const needsConfirm = (reply: FastifyReply) =>
      refuse(reply, 403, {
        code: SESSION_ERRORS.confirmPassword,
        message: "Enter your password to keep going.",
      });

    const lastMethod = (reply: FastifyReply) =>
      refuse(reply, 409, {
        code: SESSION_ERRORS.lastMethod,
        message: "Keep at least one way to sign in.",
      });

    // Someone else's passkey answers the same as one that's gone
    const noPasskey = (reply: FastifyReply) =>
      refuse(reply, 404, {
        code: "not_found",
        message: "That passkey was already deleted.",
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
        const owner = isOwner(user.email);
        const { lessons } = request;
        return { ...user, signInMethods, timeZone, owner, lessons };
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
        if (result === "last_method") return lastMethod(reply);
        return reply.code(204).send();
      },
    );

    scope.patch<{ Params: PasskeyParams; Body: RenamePasskeyBody }>(
      "/me/passkeys/:id",
      {
        schema: {
          summary: "Rename a passkey",
          tags: ["account"],
          params: PasskeyParams,
          body: RenamePasskeyBody,
        },
      },
      async (request, reply) => {
        const { user } = request.current as CurrentSession;
        const renamed = await deps.signInMethods.renamePasskey(
          user.id,
          request.params.id,
          request.body.name,
        );
        return renamed ? reply.code(204).send() : noPasskey(reply);
      },
    );

    scope.delete<{ Params: PasskeyParams }>(
      "/me/passkeys/:id",
      {
        schema: {
          summary: "Delete a passkey",
          tags: ["account"],
          params: PasskeyParams,
        },
      },
      async (request, reply) => {
        const { user, fresh } = request.current as CurrentSession;
        if (!fresh) return needsConfirm(reply);
        const result = await deps.signInMethods.deletePasskey(
          user.id,
          request.params.id,
        );
        if (result === "not_found") return noPasskey(reply);
        if (result === "last_method") return lastMethod(reply);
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
