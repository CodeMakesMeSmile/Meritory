import { SESSION_ERRORS as CONTRACT } from "@meritory/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  confirmPassword,
  deleteAccount,
  deletePasskey,
  downloadData,
  endSession,
  listSessions,
  renamePasskey,
  SESSION_ERRORS,
} from "./account-api";

const reply = (status: number, body?: object, headers: object = {}) =>
  vi.fn(
    async () =>
      new Response(body ? JSON.stringify(body) : null, {
        status,
        headers: headers as HeadersInit,
      }),
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("account api", () => {
  it("uses the same error codes as the API contract", () => {
    expect(SESSION_ERRORS).toEqual(CONTRACT);
  });

  it("calls the same-origin API path", async () => {
    const fetch = reply(200, { sessions: [] });
    vi.stubGlobal("fetch", fetch);
    expect(await listSessions()).toEqual({ ok: true, data: { sessions: [] } });
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/me/sessions",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("deletes the account with DELETE on /me itself", async () => {
    const fetch = reply(204);
    vi.stubGlobal("fetch", fetch);
    expect(await deleteAccount()).toEqual({ ok: true, data: undefined });
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/me",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("renames and deletes a passkey by its id", async () => {
    const fetch = reply(204);
    vi.stubGlobal("fetch", fetch);
    await renamePasskey("../sessions", "Phone");
    expect(fetch).toHaveBeenLastCalledWith(
      "/api/v1/me/passkeys/..%2Fsessions",
      expect.objectContaining({ method: "PATCH", body: '{"name":"Phone"}' }),
    );
    await deletePasskey("abc");
    expect(fetch).toHaveBeenLastCalledWith(
      "/api/v1/me/passkeys/abc",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("escapes the session id in the path", async () => {
    const fetch = reply(204);
    vi.stubGlobal("fetch", fetch);
    await endSession("../confirm-password");
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/me/sessions/..%2Fconfirm-password",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it.each([
    [403, { code: "confirm_password" }, {}, { reason: "confirm_password" }],
    [400, { code: "wrong_password" }, {}, { reason: "wrong_password" }],
    [
      429,
      { code: "rate_limited" },
      { "retry-after": "42" },
      { reason: "rate_limited", retryAfter: "42" },
    ],
    [409, { code: "owner_account" }, {}, { reason: "owner_account" }],
    [404, { code: "not_found" }, {}, { reason: "gone" }],
    [401, { code: "unauthorized" }, {}, { reason: "signed_out" }],
    [403, { code: "forbidden" }, {}, { reason: "failed" }],
    [500, undefined, {}, { reason: "failed" }],
  ])("turns %i %j into a reason", async (status, body, headers, result) => {
    vi.stubGlobal("fetch", reply(status, body, headers));
    expect(await confirmPassword("x")).toEqual({ ok: false, ...result });
  });

  it("treats a dropped connection as a failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    expect(await listSessions()).toEqual({ ok: false, reason: "failed" });
  });

  it("downloads the export from the same-origin API path as a file", async () => {
    const fetch = reply(
      200,
      { format: 1 },
      {
        "content-type": "application/json",
        "content-disposition":
          'attachment; filename="meritory-export-2026-12-23.json"',
      },
    );
    vi.stubGlobal("fetch", fetch);
    const result = await downloadData();
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/me/export",
      expect.objectContaining({ cache: "no-store" }),
    );
    if (!result.ok) throw new Error("The download failed");
    expect(result.data.name).toBe("meritory-export-2026-12-23.json");
    expect(JSON.parse(await result.data.file.text())).toEqual({ format: 1 });
  });

  it.each([
    'attachment; filename="../../evil.html"',
    'attachment; filename="meritory-export-2026-12-23.json.html"',
    "",
  ])(
    "keeps its own name for the file when the API names it %j",
    async (header) => {
      vi.stubGlobal(
        "fetch",
        reply(200, {}, header ? { "content-disposition": header } : {}),
      );
      const result = await downloadData();
      expect(result.ok && result.data.name).toBe("meritory-export.json");
    },
  );

  it.each([
    [401, {}, { reason: "signed_out" }],
    [
      429,
      { "retry-after": "60" },
      { reason: "rate_limited", retryAfter: "60" },
    ],
    [404, {}, { reason: "failed" }],
    [500, {}, { reason: "failed" }],
  ])("turns a %i download into a reason", async (status, headers, result) => {
    vi.stubGlobal("fetch", reply(status, { code: "x" }, headers));
    expect(await downloadData()).toEqual({ ok: false, ...result });
  });
});
