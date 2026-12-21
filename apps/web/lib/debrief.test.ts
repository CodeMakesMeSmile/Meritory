import type { PracticeSession } from "@meritory/contracts";
import { isKnowledgeGap } from "@meritory/learning";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  becomesMistake,
  CAUSES,
  checkAnswers,
  checkDay,
  type DebriefAnswers,
  durationText,
  errorsLeft,
  finishBody,
  NO_ANSWERS,
  readOpenDebrief,
  readTransfer,
  saveDebrief,
  writeOpenDebrief,
} from "./debrief";

const store = new Map<string, string>();
vi.stubGlobal("window", {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  },
});

const ID = "6eb9b581-dd5d-4009-9975-04eccd55e61a";

const answered: DebriefAnswers = {
  lookedUp: false,
  explained: true,
  cause: "code-bug",
  lesson: "  Check that the shares add up  ",
};

describe("checkAnswers", () => {
  it("asks for both yes or no answers", () => {
    expect(checkAnswers(NO_ANSWERS, false)).toEqual({
      lookedUp: "Pick yes or no to save your Debrief.",
      explained: "Pick yes or no to save your Debrief.",
    });
  });

  it("asks for a cause only on a miss", () => {
    const noCause = { ...answered, cause: null };
    expect(checkAnswers(noCause, true)).toEqual({
      cause: "Pick the main cause to save your Debrief.",
    });
    expect(checkAnswers(noCause, false)).toEqual({});
  });

  it("holds the lesson to 140 characters, not counting spaces around it", () => {
    expect(
      checkAnswers({ ...answered, lesson: ` ${"x".repeat(140)} ` }, true),
    ).toEqual({});
    expect(
      checkAnswers({ ...answered, lesson: "x".repeat(141) }, true).lesson,
    ).toBe("One line to remember must be 140 characters or less.");
  });
});

describe("a miss that becomes a mistake", () => {
  it("is for the same causes the API makes mistakes from", () => {
    for (const { value } of CAUSES) {
      expect(becomesMistake(true, value), value).toBe(isKnowledgeGap(value));
      expect(becomesMistake(false, value), value).toBe(false);
    }
    expect(becomesMistake(true, null)).toBe(false);
  });

  it("needs a line, which spaces don't count as", () => {
    for (const lesson of ["", "   "]) {
      expect(checkAnswers({ ...answered, lesson }, true)).toEqual({
        lesson:
          "Write one line to save your Debrief. Tomorrow's recall asks for it.",
      });
      expect(checkAnswers({ ...answered, lesson }, false)).toEqual({});
      const froze = { ...answered, lesson, cause: "froze" as const };
      expect(checkAnswers(froze, true)).toEqual({});
    }
  });
});

describe("errorsLeft", () => {
  it("clears what's fixed, updates what changed, and adds nothing new", () => {
    const shown = { cause: "Pick one.", lesson: "Too long." };
    expect(errorsLeft(shown, { lesson: "Write one." })).toEqual({
      lesson: "Write one.",
    });
    expect(errorsLeft({}, { lesson: "Write one." })).toEqual({});
    expect(errorsLeft(shown, {})).toEqual({});
  });
});

describe("finishBody", () => {
  it("sends the cause only on a miss, and the lesson trimmed", () => {
    const base = { scores: { approach: 3 }, activeSeconds: 900 };
    expect(finishBody(answered, true, base)).toEqual({
      ...base,
      lookedUp: false,
      explained: true,
      cause: "code-bug",
      lesson: "Check that the shares add up",
    });
    expect(finishBody({ ...answered, lesson: "   " }, false, base)).toEqual({
      ...base,
      lookedUp: false,
      explained: true,
    });
  });
});

describe("saveDebrief", () => {
  const body = finishBody(answered, true, { scores: { approach: 3 } });
  const session = {
    finishedAt: "2026-12-02T15:00:00.000Z",
    lookedUp: false,
    explained: true,
    cause: "code-bug",
    lesson: "Check that the shares add up",
  } as PracticeSession;

  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  function answer(...responses: (Response | Error)[]) {
    const fetch = vi.fn();
    for (const response of responses) {
      if (response instanceof Error) fetch.mockRejectedValueOnce(response);
      else fetch.mockResolvedValueOnce(response);
    }
    globalThis.fetch = fetch;
    return fetch;
  }

  const json = (status: number, value: unknown) =>
    new Response(JSON.stringify(value), { status });

  it("saves", async () => {
    answer(json(200, session));
    expect(await saveDebrief(ID, body)).toEqual({ saved: true });
  });

  it("keeps the Debrief with a way to try again when the save fails", async () => {
    answer(new TypeError("offline"));
    expect(await saveDebrief(ID, body)).toEqual({
      saved: false,
      problem:
        "Your Debrief didn't save. It's kept in this browser, so nothing is lost. Check your connection, then try again.",
    });
    answer(json(401, {}));
    expect(await saveDebrief(ID, body)).toMatchObject({
      saved: false,
      problem: expect.stringContaining("signed out"),
    });
  });

  it("counts a retry as saved when the first save landed", async () => {
    const fetch = answer(
      json(409, { code: "practice_finished" }),
      json(200, session),
    );
    expect(await saveDebrief(ID, body)).toEqual({ saved: true });
    expect(fetch.mock.calls[1]?.[0]).toBe(`/api/v1/practice/sessions/${ID}`);
  });

  it("won't count a session finished with other answers", async () => {
    answer(
      json(409, { code: "practice_finished" }),
      json(200, { ...session, cause: "froze" }),
    );
    expect(await saveDebrief(ID, body)).toMatchObject({
      saved: false,
      ended: true,
      problem: expect.stringContaining("already finished"),
    });
  });

  it("asks for another save when a test run finished first", async () => {
    answer(json(409, { code: "practice_run_added" }));
    expect(await saveDebrief(ID, body)).toEqual({
      saved: false,
      problem: "A test run just finished. Save your Debrief again.",
    });
  });
});

describe("open Debriefs", () => {
  beforeEach(() => store.clear());

  it("keeps one per exercise and mode until it saves", () => {
    const open = { sessionId: ID, answers: answered, scores: { approach: 3 } };
    writeOpenDebrief("dsa", "share-the-bill", "practice", open);
    expect(readOpenDebrief("dsa", "share-the-bill", "practice")).toEqual(open);
    expect(readOpenDebrief("dsa", "share-the-bill", "rehearsal")).toBeNull();
    writeOpenDebrief("dsa", "share-the-bill", "practice", null);
    expect(store.size).toBe(0);
  });

  it("drops what doesn't fit", () => {
    store.set(
      "meritory.debrief.dsa.share-the-bill.practice",
      JSON.stringify({
        sessionId: ID,
        answers: { lookedUp: "yes", explained: true, cause: "bad", lesson: 4 },
        scores: { approach: 9, "code-quality": 2 },
      }),
    );
    expect(readOpenDebrief("dsa", "share-the-bill", "practice")).toEqual({
      sessionId: ID,
      answers: { lookedUp: null, explained: true, cause: null, lesson: "" },
      scores: { "code-quality": 2 },
    });
    store.set(
      "meritory.debrief.dsa.share-the-bill.practice",
      JSON.stringify({ sessionId: "1; drop table", answers: {} }),
    );
    expect(readOpenDebrief("dsa", "share-the-bill", "practice")).toBeNull();
    store.set("meritory.debrief.dsa.share-the-bill.practice", "{");
    expect(readOpenDebrief("dsa", "share-the-bill", "practice")).toBeNull();
  });
});

describe("transfer checks", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("names the learner's day the same anywhere", () => {
    expect(checkDay("2026-12-04")).toBe("Friday, December 4");
    expect(checkDay("2027-01-01")).toBe("Friday, January 1");
  });

  it("reads what comes next from the session, and nothing when it can't", async () => {
    const nextCheck = {
      trackId: "dsa",
      chapterId: "splitting-amounts",
      exerciseId: "council-seats",
      title: "Seats on the student council",
      dueOn: "2026-12-04",
    };
    const ifMissed = {
      recallOn: "2026-12-02",
      check: true,
      checkAgainOn: null,
    };
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: ID, checkFor: null, nextCheck, ifMissed }),
        ),
      ) as typeof fetch;
    expect(await readTransfer(ID)).toEqual({
      checkFor: null,
      nextCheck,
      ifMissed,
    });
    globalThis.fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("offline")) as typeof fetch;
    expect(await readTransfer(ID)).toBeNull();
  });
});

describe("durationText", () => {
  it("rounds up, so a short session isn't 0", () => {
    expect(durationText(5)).toBe("1 minute");
    expect(durationText(60)).toBe("1 minute");
    expect(durationText(61)).toBe("2 minutes");
    expect(durationText(23 * 60)).toBe("23 minutes");
  });
});
