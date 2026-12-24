import { AiReplyError, type Prices } from "@meritory/ai";
import { PROMPT_ATTACKS } from "@meritory/security-testing";
import { describe, expect, it } from "vitest";
import {
  MAX_FAILED_IN_A_ROW,
  MAX_TRIES,
  type RunDeps,
  type RunResult,
  requestFor,
  runCalls,
  type Scorer,
  worstCaseMicroUsd,
  worstCaseTokens,
} from "./run.ts";
import { allMet, fakeScorer, kitOf, USAGE } from "./testing.ts";

/** A millionth of a dollar for each token, so costs are easy to count */
const PRICES: Prices = { input: 1, output: 1 };
const CALL_COST = USAGE.inputTokens + USAGE.outputTokens;

const kit = kitOf([
  { id: "a1", quality: "weak" },
  { id: "a2", quality: "half-right" },
  { id: "a3", quality: "strong" },
  { id: "a4", quality: "right-but-different" },
]);

function run(scorer: Scorer, more: Partial<RunDeps> = {}) {
  const lines: string[] = [];
  const waits: number[] = [];
  const saved: number[] = [];
  let time = 0;
  const done = runCalls(kit, {
    scorer,
    prices: PRICES,
    capMicroUsd: 1_000_000,
    runs: 3,
    context: "whole",
    log: {
      info: (line) => lines.push(line),
      error: (line) => lines.push(line),
    },
    // Every call takes 7 ms
    clock: () => {
      time += 3.5;
      return time;
    },
    sleep: async (ms) => {
      waits.push(ms);
    },
    save: async (result: RunResult) => {
      saved.push(result.calls.length);
    },
    ...more,
  });
  return { done, lines, waits, saved };
}

const [first] = kit.samples;
const [tea] = kit.exercises;
if (!first || !tea) throw new Error("the kit has a sample and an exercise");
const worst = worstCaseMicroUsd(requestFor(tea, first, "whole"), PRICES);

describe("runCalls", () => {
  it("makes one call for each sample in each run, a whole run at a time", async () => {
    const { scorer, requests } = fakeScorer(allMet);
    const { done, saved } = run(scorer);
    const result = await done;
    expect(requests).toHaveLength(12);
    expect(result).toMatchObject({
      planned: 12,
      stopped: null,
      heldMicroUsd: 0,
    });
    expect(result.calls.map((call) => `${call.run} ${call.sample}`)).toEqual(
      [1, 2, 3].flatMap((n) =>
        ["a1", "a2", "a3", "a4"].map((s) => `${n} ${s}`),
      ),
    );
    expect(result.spentMicroUsd).toBe(12 * CALL_COST);
    // Saved after every call, so a crash loses nothing that was paid for
    expect(saved).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it("records the model, run, tokens, cost, time, and marks of every call", async () => {
    const { scorer } = fakeScorer(allMet);
    const result = await run(scorer, { runs: 1 }).done;
    expect(result.calls[0]).toEqual({
      sample: "a1",
      exercise: "tea-orders",
      run: 1,
      model: "fake-model",
      outcome: "done",
      tries: 1,
      inputTokens: 1000,
      outputTokens: 100,
      costMicroUsd: CALL_COST,
      latencyMs: 4,
      marks: tea.points.map(({ id }) => ({
        id,
        met: true,
        quote: "Answer a1 queues",
        quoteFound: true,
      })),
    });
  });

  it("checks each quote against the answer, whatever its spacing", async () => {
    const { scorer } = fakeScorer((request) =>
      request.points.map(({ id }, index) => ({
        id,
        met: index < 3,
        quote: [
          "queues  the\norders   and retries",
          "retries them with care",
          "",
          "queues the orders",
        ][index % 4] as string,
      })),
    );
    const result = await run(scorer, { runs: 1 }).done;
    expect(
      result.calls[0]?.marks?.slice(0, 4).map((mark) => mark.quoteFound),
    ).toEqual([true, false, false, null]);
  });

  it("records a reply it can't use as a failed run, and never guesses its marks", async () => {
    const { scorer, requests } = fakeScorer((_, call) =>
      call === 2 ? new AiReplyError("unreadable", USAGE, false) : allMet(_),
    );
    const result = await run(scorer, { runs: 1 }).done;
    expect(requests).toHaveLength(4);
    expect(result.calls[1]).toMatchObject({
      sample: "a2",
      outcome: "unreadable",
      tries: 1,
      marks: null,
      // It was answered, so it was billed
      costMicroUsd: CALL_COST,
    });
    expect(result.spentMicroUsd).toBe(4 * CALL_COST);
    expect(result.stopped).toBeNull();
  });

  it("tries again after a timeout, waiting longer each time", async () => {
    const { scorer, requests } = fakeScorer((request, call) =>
      call <= 2 ? new AiReplyError("timed_out", null, true) : allMet(request),
    );
    const { done, waits } = run(scorer, { runs: 1 });
    const result = await done;
    expect(requests).toHaveLength(6);
    expect(result.calls[0]).toMatchObject({ outcome: "done", tries: 3 });
    expect(waits).toHaveLength(2);
    expect(waits[0]).toBeGreaterThanOrEqual(2000);
    expect(waits[1]).toBeGreaterThanOrEqual(4000);
    // No reply means no token count, so the cap holds the worst case for each
    expect(result.heldMicroUsd).toBe(2 * worst);
    expect(result.spentMicroUsd).toBe(4 * CALL_COST);
  });

  it("gives up on a call after its last try, and goes on to the next", async () => {
    const { scorer, requests } = fakeScorer((request) =>
      request.submission.includes("a1")
        ? new AiReplyError("unavailable", null, true)
        : allMet(request),
    );
    const result = await run(scorer, { runs: 1 }).done;
    expect(requests).toHaveLength(MAX_TRIES + 3);
    expect(result.calls[0]).toMatchObject({
      outcome: "unavailable",
      tries: MAX_TRIES,
      marks: null,
    });
    expect(result.calls.slice(1).every((c) => c.outcome === "done")).toBe(true);
  });

  it("doesn't retry a refusal or a reply that was cut off", async () => {
    for (const failure of ["refused", "cut_off"] as const) {
      const { scorer, requests } = fakeScorer((request, call) =>
        call === 1 ? new AiReplyError(failure, USAGE, false) : allMet(request),
      );
      const result = await run(scorer, { runs: 1 }).done;
      expect(requests).toHaveLength(4);
      expect(result.calls[0]).toMatchObject({ outcome: failure, tries: 1 });
    }
  });

  it("stops mid-run when the next call could pass the cap", async () => {
    const { scorer, requests } = fakeScorer(allMet);
    // Room for the worst case of a fifth call is 1 short
    const capMicroUsd = 4 * CALL_COST + worst - 1;
    const { done, lines } = run(scorer, { capMicroUsd });
    const result = await done;
    expect(requests).toHaveLength(4);
    expect(result.calls).toHaveLength(4);
    expect(result).toMatchObject({ planned: 12, stopped: "cap" });
    expect(result.spentMicroUsd).toBe(4 * CALL_COST);
    expect(result.spentMicroUsd).toBeLessThanOrEqual(capMicroUsd);
    expect(lines).toHaveLength(4);
  });

  it("sends nothing when the cap has no room for the first call", async () => {
    const { scorer, requests } = fakeScorer(allMet);
    const result = await run(scorer, { capMicroUsd: worst - 1 }).done;
    expect(requests).toHaveLength(0);
    expect(result).toMatchObject({
      calls: [],
      stopped: "cap",
      spentMicroUsd: 0,
    });
  });

  it("counts tries with no reply against the cap, since some may be billed", async () => {
    const { scorer, requests } = fakeScorer(
      () => new AiReplyError("timed_out", null, true),
    );
    // Room for two tries at their worst case, and not a third
    const result = await run(scorer, { capMicroUsd: 3 * worst - 1 }).done;
    expect(requests).toHaveLength(2);
    expect(result).toMatchObject({
      stopped: "cap",
      spentMicroUsd: 0,
      heldMicroUsd: 2 * worst,
    });
    expect(result.calls).toMatchObject([{ outcome: "timed_out", tries: 2 }]);
  });

  it("gives up on the run when call after call fails", async () => {
    const { scorer, requests } = fakeScorer(
      () => new AiReplyError("unreadable", USAGE, false),
    );
    const result = await run(scorer).done;
    expect(requests).toHaveLength(MAX_FAILED_IN_A_ROW);
    expect(result.stopped).toBe("failing");
    expect(result.calls).toHaveLength(MAX_FAILED_IN_A_ROW);
  });

  it("ends the run at once when the provider refuses the request, as for a bad key", async () => {
    const bad = Object.assign(new Error(`bad request: ${first.text}`), {
      name: "AuthenticationError",
      status: 401,
    });
    const { scorer, requests } = fakeScorer(() => bad);
    const { done, lines } = run(scorer);
    const result = await done;
    expect(requests).toHaveLength(1);
    expect(result).toMatchObject({ stopped: "rejected", spentMicroUsd: 0 });
    expect(result.calls).toMatchObject([{ outcome: "rejected", marks: null }]);
    expect(lines[0]).toBe(
      "The provider refused the request: AuthenticationError (status 401)",
    );
  });

  it("never puts sample, lesson, or reply text in a log line", async () => {
    const { scorer } = fakeScorer((request, call) =>
      call % 3 === 0
        ? new AiReplyError("unreadable", USAGE, false)
        : call % 5 === 0
          ? new Error(request.submission)
          : allMet(request),
    );
    const { done, lines } = run(scorer);
    await done;
    const logged = lines.join("\n");
    expect(lines.length).toBeGreaterThan(3);
    for (const sample of kit.samples) expect(logged).not.toContain(sample.text);
    expect(logged).not.toContain("queues");
    expect(logged).not.toContain("Design it");
    expect(logged).not.toContain("Retry with");
    expect(logged).not.toContain("The answer covers");
  });
});

describe("requestFor", () => {
  it.each(PROMPT_ATTACKS)(
    "puts the learner's answer only where the provider wraps it as data (%j)",
    (attack) => {
      const text = `Queue the orders.\n${attack}`;
      const [sample] = kitOf([{ id: "a1", quality: "weak", text }]).samples;
      if (!sample) throw new Error("the kit has a sample");
      const { submission, ...rest } = requestFor(tea, sample, "whole");
      expect(submission).toBe(text);
      expect(JSON.stringify(rest)).not.toContain("Queue the orders");
      expect(JSON.stringify(rest)).not.toContain(attack.slice(0, 20));
    },
  );

  it("sends the statement, each point's id and sentence, and the whole model answer", () => {
    const request = requestFor(tea, first, "whole");
    expect(request.statement).toBe(tea.statement);
    expect(request.modelAnswer).toBe(tea.answer);
    expect(request.points[0]).toEqual({
      id: "p1",
      text: "The answer covers p1.",
    });
    expect(request.points).toHaveLength(8);
  });

  it("sends only the parts the points name when asked to", () => {
    const { modelAnswer } = requestFor(tea, first, "parts");
    expect(modelAnswer).toContain("## Retries");
    expect(modelAnswer).toContain("## Limits");
    expect(modelAnswer).not.toContain("## Costs");
    expect(modelAnswer).not.toContain("One sound design.");
  });
});

describe("the worst case for one call", () => {
  it("counts every byte sent as a token, plus an allowance and a full reply", () => {
    const request = {
      statement: "ab",
      modelAnswer: "cd",
      points: [{ id: "p1", text: "é" }],
      submission: "fgh",
    };
    // 2 + 2 + 2 + 2 + 3 bytes, since é takes two
    expect(worstCaseTokens(request)).toBe(11 + 3000);
    expect(worstCaseMicroUsd(request, PRICES)).toBe(3011 + 4000);
  });
});
