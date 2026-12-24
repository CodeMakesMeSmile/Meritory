import { randomUUID } from "node:crypto";
import { type AiService, readAiSettings } from "@meritory/server";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import type { ServedContent } from "./content.ts";
import type { CurrentSession } from "./session.ts";

const ORIGIN = "https://meritory.test";

let app: Awaited<ReturnType<typeof buildApp>> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

// Fails the test if a request reaches a store this route never needs
const UNREACHABLE = new Proxy(
  {},
  {
    get: () => () => {
      throw new Error("The request reached a store");
    },
  },
);

const session = (email: string): CurrentSession => ({
  user: { id: randomUUID(), name: "Rowan", email },
  sessionId: randomUUID(),
  fresh: true,
});

const SESSIONS: Record<string, CurrentSession> = {
  owner: session("rowan@meritory.test"),
  other: session("sam@meritory.test"),
};

// Answers like the real service, from the owner setting alone
const settings = readAiSettings({ OWNER_EMAIL: "rowan@meritory.test" });
type Ai = Pick<
  AiService,
  "status" | "requestRequirements" | "requestCompany" | "result" | "forget"
>;
const fakeAi: Ai = {
  status: async (user) =>
    user.email === settings.ownerEmail ? "ready" : "not_allowed",
  requestRequirements: UNREACHABLE as never,
  requestCompany: UNREACHABLE as never,
  result: UNREACHABLE as never,
  forget: UNREACHABLE as never,
};

async function start(ai?: Ai) {
  app = await buildApp({
    pingDatabase: async () => true,
    handleAuth: async () => new Response(null),
    publicApiUrl: `${ORIGIN}/api`,
    webOrigin: ORIGIN,
    currentSession: async (headers) =>
      SESSIONS[headers.get("cookie") ?? ""] ?? null,
    accountSessions: UNREACHABLE as never,
    signInMethods: UNREACHABLE as never,
    accountDeletion: UNREACHABLE as never,
    dataExport: UNREACHABLE as never,
    mistakes: UNREACHABLE as never,
    marks: UNREACHABLE as never,
    record: UNREACHABLE as never,
    ranks: UNREACHABLE as never,
    stamps: UNREACHABLE as never,
    recall: UNREACHABLE as never,
    practice: UNREACHABLE as never,
    content: { chapters: [] } as unknown as ServedContent,
    ai,
  });
  return app;
}

const read = (cookie?: string) =>
  app?.inject({
    method: "GET",
    url: "/v1/ai",
    headers: cookie ? { cookie } : {},
  });

describe("AI status", () => {
  it("answers 401 without a session", async () => {
    await start(fakeAi);
    expect((await read())?.statusCode).toBe(401);
  });

  it("is ready for the owner", async () => {
    await start(fakeAi);
    const res = await read("owner");
    expect(res?.statusCode).toBe(200);
    expect(res?.json()).toEqual({ status: "ready" });
  });

  it("turns another account away", async () => {
    await start(fakeAi);
    expect((await read("other"))?.json()).toEqual({ status: "not_allowed" });
  });

  it("is off when the server has no AI", async () => {
    await start();
    expect((await read("owner"))?.json()).toEqual({ status: "off" });
  });
});
