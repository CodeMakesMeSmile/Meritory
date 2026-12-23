import rateLimit from "@fastify/rate-limit";
import { AiStatusResponse } from "@meritory/contracts";
import type { AiService } from "@meritory/server";
import type { FastifyInstance } from "fastify";
import type { CurrentSession } from "./session.ts";

export interface AiDependencies {
  /** Unset when the server has no AI queue, which reads as off */
  ai?: Pick<AiService, "status">;
}

/** Reads each user may make in a minute */
export const AI_READS = 60;

export async function registerAiRoutes(
  scope: FastifyInstance,
  deps: AiDependencies,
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
    "/ai",
    {
      schema: {
        summary: "Whether AI features are open to your account",
        tags: ["ai"],
        response: { 200: AiStatusResponse },
      },
      config: { rateLimit: { max: AI_READS, timeWindow: "1 minute" } },
    },
    async (request) => {
      const { user } = request.current as CurrentSession;
      const status = deps.ai ? await deps.ai.status(user) : "off";
      return { status } satisfies AiStatusResponse;
    },
  );
}
