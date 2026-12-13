import { DrizzleQueryError } from "drizzle-orm";

/** An error as the logs may hold it */
export type LoggedError = {
  type: string;
  message: string;
  code?: string;
  stack: string;
  cause?: unknown;
};

/**
 * Drizzle puts every bound value in its error message, and Postgres puts them in `detail`.
 * Those can be session tokens, emails, and answers, so a log gets the query without them.
 */
export function loggedError(err: Error): LoggedError;
export function loggedError(err: unknown): unknown;
export function loggedError(err: unknown) {
  if (!(err instanceof Error)) return err;
  const { code } = err as { code?: unknown };
  const stack = err.stack ?? "";
  const at = stack.indexOf(err.message);
  const logged: LoggedError = {
    type: err.constructor.name,
    message:
      err instanceof DrizzleQueryError
        ? `Failed query: ${err.query}`
        : err.message,
    // The stack opens with the whole message, so only what follows it is kept
    stack: at < 0 ? "" : stack.slice(at + err.message.length).trim(),
  };
  if (typeof code === "string") logged.code = code;
  if (err.cause !== undefined) logged.cause = loggedError(err.cause);
  return logged;
}
