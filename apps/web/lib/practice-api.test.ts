import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clockAhead,
  finishPractice,
  getPractice,
  listPractice,
  lockPractice,
  savePracticeTime,
  startPractice,
} from "./practice-api";

const ID = "6eb9b581-dd5d-4009-9975-04eccd55e61a";

function answer(status: number, body: string) {
  const calls: [string, RequestInit][] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      return new Response(body, { status });
    }),
  );
  return calls;
}

describe("practice api", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends each request to its own path without caching", async () => {
    const calls = answer(200, JSON.stringify({ id: ID }));
    await startPractice({
      id: ID,
      trackId: "dsa",
      chapterId: "c",
      exerciseId: "e",
      mode: "practice",
    });
    await listPractice("dsa", "a&b=c");
    await getPractice(ID);
    await lockPractice(ID, "answer");
    await finishPractice(ID, {
      scores: { approach: 3 },
      lookedUp: false,
      explained: true,
    });
    expect(calls.map(([url, init]) => [init.method, url])).toEqual([
      ["POST", "/api/v1/practice/sessions"],
      ["GET", "/api/v1/practice/sessions?trackId=dsa&exerciseId=a%26b%3Dc"],
      ["GET", `/api/v1/practice/sessions/${ID}`],
      ["POST", `/api/v1/practice/sessions/${ID}/lock`],
      ["POST", `/api/v1/practice/sessions/${ID}/finish`],
    ]);
    expect(calls.every(([, init]) => init.cache === "no-store")).toBe(true);
  });

  it("sends time so it still arrives as the page closes", async () => {
    const calls = answer(200, JSON.stringify({ activeSeconds: 60 }));
    expect(await savePracticeTime(ID, { id: ID, seconds: 60 })).toEqual({
      ok: true,
      value: { activeSeconds: 60 },
    });
    const [url, init] = calls[0] ?? [];
    expect(url).toBe(`/api/v1/practice/sessions/${ID}/time`);
    expect(init?.keepalive).toBe(true);
    expect(init?.body).toBe(JSON.stringify({ id: ID, seconds: 60 }));
  });

  it("names each way a request can fail", async () => {
    answer(401, "{}");
    expect(await lockPractice(ID, "x")).toEqual({
      ok: false,
      reason: "signed_out",
    });
    answer(409, JSON.stringify({ code: "practice_deadline_passed" }));
    expect(await lockPractice(ID, "x")).toEqual({
      ok: false,
      reason: "failed",
      code: "practice_deadline_passed",
    });
    answer(200, "not json");
    expect(await lockPractice(ID, "x")).toEqual({
      ok: false,
      reason: "failed",
      code: undefined,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    );
    expect(await lockPractice(ID, "x")).toEqual({
      ok: false,
      reason: "offline",
    });
  });
});

describe("clockAhead", () => {
  const SENT = "Tue, 15 Dec 2026 15:00:00 GMT";
  const at = (iso: string) => Date.parse(iso);

  it("is how far the device's clock is ahead of the reply's Date", () => {
    expect(clockAhead(SENT, at("2026-12-15T15:31:00Z"))).toBe(31 * 60_000);
    expect(clockAhead(SENT, at("2026-12-15T14:57:00Z"))).toBe(-3 * 60_000);
    expect(clockAhead(SENT, at("2026-12-15T15:00:00.400Z"))).toBe(400);
  });

  it("says nothing for a reply with no Date it can read", () => {
    expect(clockAhead(null, 0)).toBeUndefined();
    expect(clockAhead("", 0)).toBeUndefined();
    expect(clockAhead("not a date", 0)).toBeUndefined();
  });

  it("comes with a reply, so a page can count down by the server's clock", async () => {
    vi.useFakeTimers({ now: at("2026-12-15T15:31:00Z") });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ id: ID }), {
            status: 200,
            headers: { date: SENT },
          }),
      ),
    );
    try {
      expect(await getPractice(ID)).toEqual({
        ok: true,
        value: { id: ID },
        clockAhead: 31 * 60_000,
      });
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});
