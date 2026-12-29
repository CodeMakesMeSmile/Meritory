import rateLimit from "@fastify/rate-limit";
import {
  type ErrorResponse,
  isResetWord,
  RESET_ERRORS,
  RESET_WORDS,
  ResetCountsResponse,
  ResetProgressBody,
  type ResetScope,
  SESSION_ERRORS,
} from "@meritory/contracts";
import type { ProgressStore } from "@meritory/server";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { ServedChapter } from "./content.ts";
import type { CurrentSession } from "./session.ts";
import type { View } from "./view.ts";

export interface ResetDependencies {
  progress: ProgressStore;
  /** Whether this email is the owner's, who confirms without typing */
  isOwner: (email: string) => boolean;
  /** The server's clock, which tests replace */
  now: () => Date;
}

/** Requests each user may make in a minute */
export const RESET_LIMITS = { reads: 60, resets: 10 } as const;

/** Bodies here are a few hundred bytes at most */
const BODY_LIMIT = 1024;

function refuse(reply: FastifyReply, status: number, body: ErrorResponse) {
  return reply.code(status).send(body);
}

export async function registerResetRoutes(
  scope: FastifyInstance,
  deps: ResetDependencies,
  view: View<{ chapters: ServedChapter[] }>,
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
    "/me/progress",
    {
      schema: {
        summary: "What a reset would clear, for each track and for everything",
        tags: ["account"],
        response: { 200: ResetCountsResponse },
      },
      config: {
        rateLimit: { max: RESET_LIMITS.reads, timeWindow: "1 minute" },
      },
    },
    async (request) => {
      const { user } = request.current as CurrentSession;
      const { tracks, everything } = await deps.progress.counts(user.id);
      const trackIds = new Set(
        view(request).chapters.map(({ trackId }) => trackId),
      );
      return {
        tracks: [...trackIds].flatMap((trackId) => {
          const counts = tracks.get(trackId);
          return counts ? [{ trackId, counts }] : [];
        }),
        everything,
      };
    },
  );

  scope.post<{ Body: ResetProgressBody }>(
    "/me/progress/reset",
    {
      bodyLimit: BODY_LIMIT,
      schema: {
        summary:
          "Clear one track's progress, or everything, for good. Stamps, ranks, settings, and saved jobs stay.",
        tags: ["account"],
        body: ResetProgressBody,
      },
      config: {
        rateLimit: { max: RESET_LIMITS.resets, timeWindow: "1 minute" },
      },
    },
    async (request, reply) => {
      const { user, fresh } = request.current as CurrentSession;
      const { body } = request;
      if (!fresh) {
        return refuse(reply, 403, {
          code: SESSION_ERRORS.confirmPassword,
          message: "Enter your password to keep going.",
        });
      }
      const trackId = "trackId" in body ? body.trackId : null;
      const scope: ResetScope = trackId === null ? "everything" : "track";
      if (
        !deps.isOwner(user.email) &&
        !isResetWord(body.confirm ?? "", scope)
      ) {
        return refuse(reply, 400, {
          code: RESET_ERRORS.confirm,
          message: `Type "${RESET_WORDS[scope]}" to confirm.`,
        });
      }
      // A track this account doesn't get answers the same as one that doesn't exist
      if (
        trackId !== null &&
        !view(request).chapters.some((chapter) => chapter.trackId === trackId)
      ) {
        return refuse(reply, 404, {
          code: "not_found",
          message: "That track doesn't exist.",
        });
      }
      await deps.progress.reset(user.id, trackId, deps.now());
      return reply.code(204).send();
    },
  );
}
