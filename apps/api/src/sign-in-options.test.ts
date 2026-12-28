import { SignInOptionsResponse } from "@meritory/contracts";
import type { Provider } from "@meritory/contracts/sign-in-messages";
import Value from "typebox/value";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import type { ServedContent } from "./content.ts";

const ORIGIN = "https://meritory.test";

// Fails the test if this public route ever reaches a store
const UNREACHABLE = new Proxy(
  {},
  {
    get: () => () => {
      throw new Error("The public route reached a store");
    },
  },
) as never;

let app: Awaited<ReturnType<typeof buildApp>> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function options(signInProviders?: Provider[]) {
  app = await buildApp({
    pingDatabase: async () => false,
    handleAuth: UNREACHABLE,
    publicApiUrl: `${ORIGIN}/api`,
    webOrigin: ORIGIN,
    signInProviders,
    currentSession: async () => {
      throw new Error("The public route asked who this is");
    },
    accountSessions: UNREACHABLE,
    signInMethods: UNREACHABLE,
    accountDeletion: UNREACHABLE,
    dataExport: UNREACHABLE,
    content: { chapters: [] } as unknown as ServedContent,
    recall: UNREACHABLE,
    practice: UNREACHABLE,
    mistakes: UNREACHABLE,
    marks: UNREACHABLE,
    record: UNREACHABLE,
    ranks: UNREACHABLE,
    stamps: UNREACHABLE,
  });
  const res = await app.inject({ url: "/v1/sign-in-options" });
  expect(res.statusCode, res.body).toBe(200);
  expect(Value.Check(SignInOptionsResponse, res.json())).toBe(true);
  return res.json();
}

describe("sign-in options", () => {
  it("names the providers that are set up, to anyone and with nothing else", async () => {
    expect(await options(["google"])).toEqual({ providers: ["google"] });
    expect(await options(["github", "google"])).toEqual({
      providers: ["github", "google"],
    });
  });

  it("names none when none is set up", async () => {
    expect(await options([])).toEqual({ providers: [] });
    expect(await options()).toEqual({ providers: [] });
  });
});
