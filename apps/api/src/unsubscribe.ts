import rateLimit from "@fastify/rate-limit";
import {
  type PracticeEmailKind,
  UNSUBSCRIBE_PATH,
  type UnsubscribeTarget,
} from "@meritory/server";
import type { FastifyInstance, FastifyRequest } from "fastify";
import Type from "typebox";

export interface UnsubscribeDependencies {
  /** Who a link's token is for, or null for anything this server didn't sign */
  readUnsubscribe(token: string): UnsubscribeTarget | null;
  turnOffEmail(userId: string, kind: PracticeEmailKind): Promise<void>;
  webOrigin: string;
  /** Lowercase headers only the edge sets, which name the client behind the proxy */
  edgeIpHeaders?: readonly string[];
}

// The API sits behind the web proxy, so the socket's own address is the same for every caller
function clientOf(request: FastifyRequest, headers: readonly string[]): string {
  for (const name of headers) {
    const value = request.headers[name];
    const first = (Array.isArray(value) ? value[0] : value)?.trim();
    if (first) return first.slice(0, 64);
  }
  return request.ip;
}

/** Requests one address may make in a minute, POST and GET counted together */
export const UNSUBSCRIBES_PER_MINUTE = 30;

// A mail client sends a short form. Nothing in it is read.
const BODY_LIMIT = 4096;

// A wildcard, so a token of any length or shape gets the same check and the same answer.
// It has no schema, since the signature check is the whole of its validation.
type Params = { "*": string };

const Unsubscribed = Type.Object(
  { status: Type.Literal("ok") },
  { additionalProperties: false },
);

/**
 * The one-click unsubscribe link in the Monday summary and the goal reminder (RFC 8058).
 * A mail provider's server sends the POST, with no session and no Origin of ours, so these
 * routes sit outside the signed-in scope and the signed token is the only proof.
 */
export async function registerUnsubscribeRoutes(
  scope: FastifyInstance,
  deps: UnsubscribeDependencies,
) {
  await scope.register(rateLimit, {
    max: UNSUBSCRIBES_PER_MINUTE,
    timeWindow: "1 minute",
    keyGenerator: (request) => clientOf(request, deps.edgeIpHeaders ?? []),
    errorResponseBuilder: (_request, context) => ({
      statusCode: 429,
      message: `Too many requests. Try again in ${context.after}.`,
    }),
  });

  // Mail clients send a form or multipart body, so any type is taken and thrown away
  scope.removeAllContentTypeParsers();
  scope.addContentTypeParser(
    "*",
    { parseAs: "buffer", bodyLimit: BODY_LIMIT },
    (_request, _body, done) => done(null, undefined),
  );

  scope.addHook("onSend", async (_request, reply, payload) => {
    reply.header("cache-control", "no-store");
    return payload;
  });

  const url = `${UNSUBSCRIBE_PATH}/*`;

  scope.post<{ Params: Params }>(
    url,
    {
      schema: {
        summary:
          "Turn off the one email an unsubscribe link names. No sign-in, and safe to repeat.",
        tags: ["record"],
        response: { 200: Unsubscribed },
      },
    },
    async (request, reply) => {
      const target = deps.readUnsubscribe(request.params["*"]);
      // The same answer as an address that doesn't exist, whatever was wrong with the token
      if (!target) return reply.callNotFound();
      await deps.turnOffEmail(target.userId, target.kind);
      return { status: "ok" as const };
    },
  );

  // Scanners open links, so this changes nothing and doesn't say whether the token is real
  scope.get(
    url,
    {
      schema: {
        summary:
          "Send a person who opened an unsubscribe link to Account. Changes nothing.",
        tags: ["record"],
      },
    },
    async (_request, reply) => reply.redirect(`${deps.webOrigin}/account`, 303),
  );
}
