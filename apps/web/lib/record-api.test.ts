import { RECORD_ERRORS } from "@meritory/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AWAY_ERRORS,
  addAwayWeek,
  readRecord,
  setPracticeGoal,
} from "./record-api";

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

  it("reads the record from the same-origin API path", async () => {
    const fetch = reply(200, { daysOnRecord: 3 });
    vi.stubGlobal("fetch", fetch);
    expect(await readRecord()).toEqual({ ok: true, data: { daysOnRecord: 3 } });
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/me/record",
      expect.objectContaining({ method: "GET", cache: "no-store" }),
    );
  });

  it("sends the goal with PUT", async () => {
    const fetch = reply(200, { goal: 3 });
    vi.stubGlobal("fetch", fetch);
    await setPracticeGoal(5);
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/me/practice-goal",
      expect.objectContaining({ method: "PUT", body: '{"goal":5}' }),
    );
  });

  it("passes on the API's own message when an Away week is refused", async () => {
    vi.stubGlobal(
      "fetch",
      reply(409, {
        code: "away_weeks_used",
        message: "You've taken both Away weeks for that quarter.",
      }),
    );
    expect(await addAwayWeek("2026-12-21")).toEqual({
      ok: false,
      reason: "failed",
      message: "You've taken both Away weeks for that quarter.",
    });
  });

  it("keeps a framework message off the page", async () => {
    vi.stubGlobal(
      "fetch",
      reply(400, {
        code: "fst_err_validation",
        message: "body/week must match",
      }),
    );
    expect(await addAwayWeek("x")).toEqual({
      ok: false,
      reason: "failed",
      message: undefined,
    });
  });

  it("says when the browser is offline", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    expect(await readRecord()).toEqual({ ok: false, reason: "offline" });
  });

  it("says when the session has ended", async () => {
    vi.stubGlobal("fetch", reply(401));
    expect(await readRecord()).toEqual({ ok: false, reason: "signed_out" });
  });
});
