import rateLimit from "@fastify/rate-limit";
import { DataExportResponse, ErrorResponse } from "@meritory/contracts";
import { recallDate } from "@meritory/learning";
import type { DataExport } from "@meritory/server";
import type { FastifyInstance } from "fastify";
import type { CurrentSession } from "./session.ts";

export interface ExportDependencies {
  store: DataExport;
  /** The server's clock, which tests replace */
  now: () => Date;
}

/** Downloads each user may start in a minute, since each reads everything they have */
export const EXPORTS_PER_MINUTE = 3;

/** Named for the learner's own calendar day */
export function exportFileName(now: Date, timeZone: string) {
  return `meritory-export-${recallDate(now, timeZone, 0)}.json`;
}

export async function registerExportRoutes(
  scope: FastifyInstance,
  deps: ExportDependencies,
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
    "/me/export",
    {
      schema: {
        summary:
          "Download your practice sessions, Debriefs, mistakes, recall reviews, marks, and record",
        tags: ["account"],
        response: { 200: DataExportResponse, 404: ErrorResponse },
      },
      config: {
        rateLimit: { max: EXPORTS_PER_MINUTE, timeWindow: "1 minute" },
      },
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      const now = deps.now();
      const data = await deps.store.export(user.id, now);
      if (!data) {
        return reply.code(404).send({
          code: "not_found",
          message: "That account is gone.",
        } satisfies ErrorResponse);
      }
      return reply
        .header("content-type", "application/json; charset=utf-8")
        .header(
          "content-disposition",
          `attachment; filename="${exportFileName(now, data.settings.timeZone)}"`,
        )
        .header("cache-control", "no-store")
        .send(data);
    },
  );
}
