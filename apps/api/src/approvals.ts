import rateLimit from "@fastify/rate-limit";
import {
  APPROVAL_ERRORS,
  ApprovalParams,
  ApprovalsResponse,
  ApproveBody,
  type ErrorResponse,
} from "@meritory/contracts";
import { type ApprovalStore, MAX_APPROVED } from "@meritory/server";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { CurrentSession } from "./session.ts";

export interface ApprovalDependencies {
  approvals: ApprovalStore;
  isOwner: (email: string) => boolean;
  /** Whether lessons are held back for approved accounts */
  on: boolean;
  /** The owner's own calendar day a time falls on */
  dayOf: (userId: string, time: Date) => Promise<string>;
}

/** Requests a minute for each account */
export const APPROVAL_LIMITS = { reads: 60, writes: 30 } as const;

const perMinute = (max: number, groupId: string) => ({
  rateLimit: { max, timeWindow: "1 minute", groupId },
});

function refuse(reply: FastifyReply, status: number, body: ErrorResponse) {
  return reply.code(status).send(body);
}

/** The owner's list of email addresses that get the lessons */
export async function registerApprovalRoutes(
  scope: FastifyInstance,
  deps: ApprovalDependencies,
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

  // Before any route's own work, so nothing about the list reaches another account
  scope.addHook("preHandler", async (request, reply) => {
    const { user } = request.current as CurrentSession;
    if (!deps.isOwner(user.email)) {
      return refuse(reply, 403, {
        code: APPROVAL_ERRORS.ownerOnly,
        message: "Only the owner can approve accounts.",
      });
    }
  });

  async function listed(userId: string): Promise<ApprovalsResponse> {
    const rows = await deps.approvals.list();
    return {
      on: deps.on,
      approved: await Promise.all(
        rows.map(async ({ id, email, approvedAt }) => ({
          id,
          email,
          approvedOn: await deps.dayOf(userId, approvedAt),
        })),
      ),
    };
  }

  scope.get(
    "/approvals",
    {
      schema: {
        summary: "The email addresses that get the lessons, for the owner only",
        tags: ["account"],
        response: { 200: ApprovalsResponse },
      },
      config: perMinute(APPROVAL_LIMITS.reads, "approval-reads"),
    },
    async (request) => {
      const { user } = request.current as CurrentSession;
      return listed(user.id);
    },
  );

  scope.post<{ Body: ApproveBody }>(
    "/approvals",
    {
      bodyLimit: 1024,
      schema: {
        summary:
          "Approve an email address, before or after it signs up. Approving it twice changes nothing.",
        tags: ["account"],
        body: ApproveBody,
        response: { 200: ApprovalsResponse },
      },
      config: perMinute(APPROVAL_LIMITS.writes, "approval-writes"),
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      const added = await deps.approvals.add(request.body.email);
      if (added === "full") {
        return refuse(reply, 409, {
          code: APPROVAL_ERRORS.full,
          message: `The list holds ${MAX_APPROVED} addresses. Take one back to approve another.`,
        });
      }
      return listed(user.id);
    },
  );

  scope.delete<{ Params: ApprovalParams }>(
    "/approvals/:id",
    {
      schema: {
        summary:
          "Take an approval back. The account keeps its progress and gets the sample track.",
        tags: ["account"],
        params: ApprovalParams,
        response: { 200: ApprovalsResponse },
      },
      config: perMinute(APPROVAL_LIMITS.writes, "approval-writes"),
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      if (!(await deps.approvals.remove(request.params.id))) {
        return refuse(reply, 404, {
          code: "not_found",
          message: "That address isn't on the list.",
        });
      }
      return listed(user.id);
    },
  );
}
