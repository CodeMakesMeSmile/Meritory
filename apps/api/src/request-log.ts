import { loggedError } from "@meritory/server";
import type { FastifyRequest, FastifyServerOptions } from "fastify";

/** The path alone, since query strings, reset paths, and unsubscribe links carry tokens */
export function loggedUrl(url: string): string {
  const path = url.split(/[?#]/, 1)[0] ?? "";
  return path
    .replace(/(\/reset-password\/)[^/]+/, "$1[token]")
    .replace(/(\/practice-emails\/unsubscribe\/).*/, "$1[token]");
}

export function loggerOptions(
  level: string,
  stream?: { write(line: string): void },
): FastifyServerOptions["logger"] {
  return {
    level,
    stream,
    serializers: {
      err: loggedError,
      req: (request: FastifyRequest) => ({
        method: request.method,
        url: loggedUrl(request.url),
        host: request.host,
        remoteAddress: request.ip,
        remotePort: request.socket?.remotePort,
      }),
    },
  };
}
