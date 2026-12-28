import swagger from "@fastify/swagger";
import {
  type TypeBoxTypeProvider,
  TypeBoxValidatorCompiler,
} from "@fastify/type-provider-typebox";
import {
  API_PREFIX,
  type ErrorResponse,
  LiveResponse,
  ReadyResponse,
  SignInOptionsResponse,
} from "@meritory/contracts";
import {
  type Provider,
  SIGN_IN_OPTIONS_PATH,
} from "@meritory/contracts/sign-in-messages";
import Fastify, { type FastifyError, type FastifyServerOptions } from "fastify";
import {
  type AuthRouteDependencies,
  registerAuthRoutes,
} from "./auth-routes.ts";
import { registerSignedInRoutes, type SessionDependencies } from "./session.ts";

/** Our own codes, so clients never see framework internals */
const CODES_BY_STATUS: Record<number, string> = {
  400: "bad_request",
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  413: "payload_too_large",
  415: "unsupported_media_type",
  429: "rate_limited",
};

function errorCode(error: FastifyError, status: number): string {
  if (status >= 500) return "internal_error";
  if (error.validation) return "validation_failed";
  return CODES_BY_STATUS[status] ?? "bad_request";
}

export interface AppDependencies
  extends AuthRouteDependencies,
    SessionDependencies {
  /** Resolves true when the database answers */
  pingDatabase(): Promise<boolean>;
  /** The providers with credentials on this server, none when unset */
  signInProviders?: readonly Provider[];
}

export async function buildApp(
  deps: AppDependencies,
  options: FastifyServerOptions = {},
) {
  const app = Fastify(options)
    .setValidatorCompiler(TypeBoxValidatorCompiler)
    .withTypeProvider<TypeBoxTypeProvider>();

  await app.register(swagger, {
    openapi: {
      info: { title: "Meritory API", version: "1" },
    },
  });

  // On every response, errors and 404s included, so browsers never guess a type
  app.addHook("onSend", async (_request, reply, payload) => {
    reply.header("x-content-type-options", "nosniff");
    return payload;
  });

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send({
      code: "not_found",
      message: `No route for ${request.method} ${request.url}`,
    } satisfies ErrorResponse);
  });

  app.setErrorHandler<FastifyError>((error, request, reply) => {
    const status =
      typeof error.statusCode === "number" && error.statusCode >= 400
        ? error.statusCode
        : 500;
    // Without its own message, the line would repeat the error's, query values included
    if (status >= 500) request.log.error({ err: error }, "request failed");
    reply.code(status).send({
      code: errorCode(error, status),
      message: status >= 500 ? "Something went wrong." : error.message,
    } satisfies ErrorResponse);
  });

  await app.register(
    async (v1) => {
      v1.get(
        "/health/live",
        {
          schema: {
            summary: "The process is up",
            tags: ["operations"],
            response: { 200: LiveResponse },
          },
        },
        async () => ({ status: "ok" as const }),
      );

      v1.get(
        "/health/ready",
        {
          schema: {
            summary: "The process can serve traffic",
            tags: ["operations"],
            response: { 200: ReadyResponse, 503: ReadyResponse },
          },
        },
        async (_request, reply) => {
          const database = (await deps.pingDatabase()) ? "ok" : "down";
          const status = database === "ok" ? "ok" : "down";
          return reply
            .code(status === "ok" ? 200 : 503)
            .send({ status, checks: { database } });
        },
      );

      v1.get(
        SIGN_IN_OPTIONS_PATH,
        {
          schema: {
            summary: "The providers this server can sign people in with",
            tags: ["account"],
            response: { 200: SignInOptionsResponse },
          },
        },
        async () => ({ providers: [...(deps.signInProviders ?? [])] }),
      );

      v1.get("/openapi.json", { schema: { hide: true } }, async () =>
        app.swagger(),
      );

      registerAuthRoutes(v1, deps);
      await registerSignedInRoutes(v1, deps);
    },
    { prefix: API_PREFIX },
  );

  return app;
}
