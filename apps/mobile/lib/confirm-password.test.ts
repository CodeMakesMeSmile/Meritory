import { SESSION_ERRORS } from "@meritory/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createConfirmPassword, WRONG_PASSWORD } from "./confirm-password";

const confirm = createConfirmPassword({
  baseUrl: "https://example.com/api/v1",
  headers: () => ({ Cookie: "session=1" }),
});

const answers = (status: number, body?: unknown, headers = {}) => {
  const send = vi.fn<typeof fetch>(
    async () =>
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers,
      }),
  );
  vi.stubGlobal("fetch", send);
  return send;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("typing the password again", () => {
  it("copies the server's own code", () => {
    expect(WRONG_PASSWORD).toBe(SESSION_ERRORS.wrongPassword);
  });

  it("sends it in the body only, with the phone's own cookie", async () => {
    const send = answers(204);
    expect(await confirm("a long password")).toEqual({ ok: true });
    const [url, init] = send.mock.calls[0] ?? [];
    expect(url).toBe("https://example.com/api/v1/me/confirm-password");
    expect(init).toMatchObject({
      method: "POST",
      credentials: "omit",
      headers: { Cookie: "session=1" },
      body: JSON.stringify({ password: "a long password" }),
    });
  });

  it("tells a wrong password from a request that failed", async () => {
    answers(400, { code: "wrong_password", message: "No." });
    expect(await confirm("x")).toEqual({ ok: false, reason: "wrong" });
    answers(400, { code: "validation_failed", message: "No." });
    expect(await confirm("x")).toEqual({ ok: false, reason: "failed" });
    answers(502);
    expect(await confirm("x")).toEqual({ ok: false, reason: "failed" });
    vi.stubGlobal("fetch", async () => {
      throw new Error("offline");
    });
    expect(await confirm("x")).toEqual({ ok: false, reason: "failed" });
  });

  it("passes on how long to wait after too many tries", async () => {
    answers(429, { code: "rate_limited" }, { "retry-after": "840" });
    expect(await confirm("x")).toEqual({
      ok: false,
      reason: "limited",
      retryAfter: "840",
    });
  });

  it("says when the session has ended", async () => {
    answers(401);
    expect(await confirm("x")).toEqual({ ok: false, reason: "signed_out" });
  });
});
