import { RECORD_ERRORS } from "@meritory/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AWAY_ERRORS, createRecordApi } from "./record-api";

const api = createRecordApi({
  baseUrl: "https://meritory.test/api/v1",
  headers: () => ({ Cookie: "session=abc" }),
});

const reply = (status: number, body?: object) =>
  vi.fn(
    async () => new Response(body ? JSON.stringify(body) : null, { status }),
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("record api", () => {
  it("uses the same error codes as the API contract", () => {
    expect(AWAY_ERRORS).toEqual(RECORD_ERRORS);
  });

  it("reads the record with the phone's own cookie", async () => {
    const fetch = reply(200, { daysOnRecord: 3 });
    vi.stubGlobal("fetch", fetch);
    expect(await api.readRecord()).toEqual({
      ok: true,
      data: { daysOnRecord: 3 },
    });
    expect(fetch).toHaveBeenCalledWith(
      "https://meritory.test/api/v1/me/record",
      expect.objectContaining({
        method: "GET",
        credentials: "omit",
        headers: { Cookie: "session=abc" },
      }),
    );
  });

  it("sends the goal with PUT", async () => {
    const fetch = reply(200, { goal: 3 });
    vi.stubGlobal("fetch", fetch);
    await api.setPracticeGoal(5);
    expect(fetch).toHaveBeenCalledWith(
      "https://meritory.test/api/v1/me/practice-goal",
      expect.objectContaining({
        method: "PUT",
        body: '{"goal":5}',
        headers: { Cookie: "session=abc", "content-type": "application/json" },
      }),
    );
  });

  it("passes on the API's own message for an Away week it refused", async () => {
    vi.stubGlobal(
      "fetch",
      reply(409, {
        code: RECORD_ERRORS.quarterFull,
        message: "You've used both Away weeks this quarter.",
      }),
    );
    expect(await api.addAwayWeek("2026-12-21")).toEqual({
      ok: false,
      reason: "failed",
      message: "You've used both Away weeks this quarter.",
    });
  });

  it("keeps other messages to itself", async () => {
    vi.stubGlobal("fetch", reply(500, { code: "x", message: "stack trace" }));
    expect(await api.readStamps()).toEqual({
      ok: false,
      reason: "failed",
      message: undefined,
    });
  });

  it("tells signed out apart from offline", async () => {
    vi.stubGlobal("fetch", reply(401));
    expect(await api.readMarks()).toEqual({ ok: false, reason: "signed_out" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Network request failed");
      }),
    );
    expect(await api.readMarks()).toEqual({ ok: false, reason: "offline" });
  });
});
