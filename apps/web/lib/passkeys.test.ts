import {
  PASSKEY_MESSAGES,
  SIGN_IN_MESSAGES,
} from "@meritory/contracts/sign-in-messages";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const browser = vi.hoisted(() => ({
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
  cancelCeremony: vi.fn(),
}));
vi.mock("@simplewebauthn/browser", async (original) => ({
  ...(await original<typeof import("@simplewebauthn/browser")>()),
  startAuthentication: browser.startAuthentication,
  startRegistration: browser.startRegistration,
  WebAuthnAbortService: { cancelCeremony: browser.cancelCeremony },
}));

const { WebAuthnError } = await import("@simplewebauthn/browser");
const {
  addPasskey,
  anotherTabAsked,
  cancelPasskeyPrompt,
  passkeySignInNotice,
  pickPasskey,
  signInWithPasskey,
} = await import("./passkeys");

const BASE = "/api/v1/auth/passkey";
const ANSWER = { id: "credential" } as never;

/** Answers each request in turn with a status, a body, and headers */
function server(...replies: [number, object?, Record<string, string>?][]) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => {
    const [status, body = {}, headers = {}] = replies.shift() ?? [500];
    return Response.json(body, { status, headers });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

beforeEach(() => {
  browser.startAuthentication.mockResolvedValue(ANSWER);
  browser.startRegistration.mockResolvedValue(ANSWER);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("signing in with a passkey", () => {
  it("asks the device with the server's options", async () => {
    const fetch = server([200, { challenge: "c" }]);
    expect(await pickPasskey()).toEqual({ ok: true, response: ANSWER });
    expect(fetch).toHaveBeenCalledWith(
      `${BASE}/generate-authenticate-options`,
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(browser.startAuthentication).toHaveBeenCalledWith({
      optionsJSON: { challenge: "c" },
      useBrowserAutofill: false,
    });
  });

  it("can wait quietly under the email field", async () => {
    server([200, {}]);
    await pickPasskey(true);
    expect(browser.startAuthentication).toHaveBeenCalledWith(
      expect.objectContaining({ useBrowserAutofill: true }),
    );
  });

  it("says a cancel, a timeout, and a failure the same way", async () => {
    server([200, {}]);
    browser.startAuthentication.mockRejectedValue(
      new DOMException("no", "NotAllowedError"),
    );
    expect(await pickPasskey()).toEqual({ ok: false, reason: "unfinished" });
  });

  // Each reply sets the cookie the answer is checked against, so the last one asked has to land last
  it("asks for one set of options at a time, and only uses the newest", async () => {
    const order: string[] = [];
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetch = vi.fn(async () => {
      const mine = `request ${fetch.mock.calls.length}`;
      order.push(`${mine} sent`);
      if (mine === "request 1") await held;
      order.push(`${mine} answered`);
      return Response.json({ challenge: mine });
    });
    vi.stubGlobal("fetch", fetch);
    const quiet = pickPasskey(true);
    const pressed = pickPasskey();
    release();
    expect(await quiet).toEqual({ ok: false, reason: "replaced" });
    expect(await pressed).toEqual({ ok: true, response: ANSWER });
    expect(order).toEqual([
      "request 1 sent",
      "request 1 answered",
      "request 2 sent",
      "request 2 answered",
    ]);
    expect(browser.startAuthentication).toHaveBeenCalledTimes(1);
    expect(browser.startAuthentication).toHaveBeenCalledWith(
      expect.objectContaining({ optionsJSON: { challenge: "request 2" } }),
    );
  });

  it("opens nothing once it's cancelled", async () => {
    server([200, {}]);
    const picking = pickPasskey();
    cancelPasskeyPrompt();
    expect(await picking).toEqual({ ok: false, reason: "replaced" });
    expect(browser.startAuthentication).not.toHaveBeenCalled();
    expect(browser.cancelCeremony).toHaveBeenCalled();
  });

  it("sends the answer and nothing else, and says who signed in", async () => {
    const fetch = server([200, { user: { id: "u1", name: "Rowan" } }]);
    expect(await signInWithPasskey(ANSWER)).toEqual({
      ok: true,
      account: "u1",
    });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(`${BASE}/verify-authentication`);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ response: ANSWER });
  });

  it.each([
    [401, "PASSKEY_NOT_FOUND", PASSKEY_MESSAGES.gone],
    [403, "PASSKEY_OTHER_ACCOUNT", PASSKEY_MESSAGES.otherAccount],
    [401, "AUTHENTICATION_FAILED", PASSKEY_MESSAGES.unfinished],
    [400, "CHALLENGE_NOT_FOUND", PASSKEY_MESSAGES.unfinished],
    [500, "OOPS", SIGN_IN_MESSAGES.failed],
  ])("explains %i %s", async (status, code, text) => {
    server([status, { code }]);
    const result = await signInWithPasskey(ANSWER);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(passkeySignInNotice(result).text).toBe(text);
  });

  it("says how long to wait after too many tries", async () => {
    server([429, {}, { "X-Retry-After": "30" }]);
    const result = await signInWithPasskey(ANSWER);
    if (result.ok) throw new Error("should have failed");
    expect(passkeySignInNotice(result)).toEqual({
      tone: "danger",
      text: "Too many tries. Wait 30 seconds, then try again.",
    });
  });

  it("gives up on a request that hangs, so the next one gets its turn", async () => {
    vi.useFakeTimers();
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation((ms) => {
        const controller = new AbortController();
        setTimeout(() => controller.abort(), ms);
        return controller.signal;
      });
    const hangs = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("too slow", "TimeoutError")),
        );
      });
    const fetch = vi
      .fn(hangs)
      .mockImplementationOnce(hangs)
      .mockImplementationOnce(async () => Response.json({ challenge: "c" }));
    vi.stubGlobal("fetch", fetch);
    const quiet = pickPasskey(true);
    const pressed = pickPasskey();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await quiet).toEqual({ ok: false, reason: "replaced" });
    expect(await pressed).toEqual({ ok: true, response: ANSWER });
    timeout.mockRestore();
    vi.useRealTimers();
  });

  it("knows when another tab asked last", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    });
    expect(anotherTabAsked()).toBe(false);
    server([200, {}]);
    await pickPasskey();
    expect(anotherTabAsked()).toBe(false);
    for (const key of store.keys()) store.set(key, "another tab");
    expect(anotherTabAsked()).toBe(true);
  });

  it("carries on without storage", async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    server([200, {}]);
    expect((await pickPasskey()).ok).toBe(true);
    expect(anotherTabAsked()).toBe(false);
  });

  it("treats an answer cut off halfway as a failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response('{"user":', { status: 200 })),
    );
    expect(await signInWithPasskey(ANSWER)).toEqual({
      ok: false,
      reason: "failed",
    });
  });

  it("says when there's no connection", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    const result = await pickPasskey();
    if (result.ok || result.reason === "replaced") throw new Error("no");
    expect(passkeySignInNotice(result).text).toBe(SIGN_IN_MESSAGES.offline);
  });
});

describe("adding a passkey", () => {
  it("saves what the device made", async () => {
    const saved = { id: "p", name: "Passkey added Dec 24, 2026" };
    const fetch = server([200, { challenge: "c" }], [200, saved]);
    expect(await addPasskey()).toEqual({ ok: true, passkey: saved });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${BASE}/generate-register-options`,
      `${BASE}/verify-registration`,
    ]);
    expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toEqual({
      response: ANSWER,
    });
  });

  it.each([
    [403, "confirm_password", "confirm_password"],
    [409, "PASSKEY_LIMIT_REACHED", "limit"],
    [401, "UNAUTHORIZED", "signed_out"],
    [500, "OOPS", "not_added"],
  ])("stops before the device on %i %s", async (status, code, reason) => {
    server([status, { code }]);
    expect(await addPasskey()).toEqual({ ok: false, reason });
    expect(browser.startRegistration).not.toHaveBeenCalled();
  });

  it("knows a device that already has one", async () => {
    server([200, {}]);
    browser.startRegistration.mockRejectedValue(
      new WebAuthnError({
        message: "already registered",
        code: "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED",
        cause: new Error("InvalidStateError"),
      }),
    );
    expect(await addPasskey()).toEqual({ ok: false, reason: "already" });
  });

  it("saves nothing after a cancel", async () => {
    const fetch = server([200, {}]);
    browser.startRegistration.mockRejectedValue(
      new DOMException("no", "NotAllowedError"),
    );
    expect(await addPasskey()).toEqual({ ok: false, reason: "not_added" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
