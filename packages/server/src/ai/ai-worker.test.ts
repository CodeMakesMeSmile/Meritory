import { randomUUID } from "node:crypto";
import {
  type AiProvider,
  AiReplyError,
  createMockProvider,
  type FeedbackRequest,
} from "@meritory/ai";
import type { Job, PgBoss } from "pg-boss";
import { describe, expect, it } from "vitest";
import type { AiCallRow, AiLedger } from "./ai-ledger.ts";
import type { AiJob } from "./ai-queue.ts";
import { createAiHandler } from "./ai-worker.ts";

const SECRET_ANSWER = "My private answer about sharding the ledger";
const NOW = new Date("2026-12-23T12:00:00Z");
const PRICES = { input: 0.1, output: 0.5 };

const request = (): FeedbackRequest => ({
  requestId: randomUUID(),
  promptVersion: "p1",
  rubricVersion: "r1",
  submission: SECRET_ANSWER,
});

const job = (retryCount = 0, req = request()): Job<AiJob> =>
  ({
    id: req.requestId,
    retryCount,
    data: { kind: "feedback", userId: randomUUID(), request: req },
  }) as Job<AiJob>;

function fakeLedger(spent = 0, done = false) {
  const rows: AiCallRow[] = [];
  const ledger: AiLedger = {
    spentSince: async () =>
      spent + rows.reduce((sum, row) => sum + row.costMicroUsd, 0),
    finished: async () => done,
    record: async (row) => {
      rows.push(row);
    },
    latest: async () => null,
    forget: async () => {},
  };
  return { ledger, rows };
}

function fakeLog() {
  const lines: { details: object; message: string }[] = [];
  const keep = (details: object, message: string) => {
    lines.push({ details, message });
  };
  return { log: { info: keep, warn: keep, error: keep }, lines };
}

/** A provider that fails with the error given, and counts its calls */
function failing(err: unknown) {
  let calls = 0;
  const provider: AiProvider = {
    name: "anthropic",
    model: "claude-haiku-5-5",
    feedback: async () => {
      calls++;
      throw err;
    },
    requirements: async () => {
      calls++;
      throw err;
    },
    company: async () => {
      calls++;
      throw err;
    },
    checklist: async () => {
      calls++;
      throw err;
    },
  };
  return { provider, calls: () => calls };
}

function handler(
  provider: AiProvider,
  ledger: AiLedger,
  log: ReturnType<typeof fakeLog>["log"],
  capMicroUsd = 2_000_000,
) {
  return createAiHandler({
    boss: {} as PgBoss,
    provider,
    prices: PRICES,
    ledger,
    settings: {
      ownerEmail: "rowan@meritory.test",
      monthlyCapMicroUsd: capMicroUsd,
    },
    log,
    now: () => NOW,
  });
}

describe("AI worker", () => {
  it("records a done reply with its tokens and cost", async () => {
    const { ledger, rows } = fakeLedger();
    const { log, lines } = fakeLog();
    const one = job();
    const [result] = await handler(createMockProvider(), ledger, log)([one]);
    expect(result).toEqual({ id: one.id, status: "completed" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      jobId: one.id,
      attempt: 1,
      outcome: "done",
    });
    expect(lines[0]?.details).toMatchObject({
      jobId: one.id,
      inputTokens: expect.any(Number),
      outputTokens: expect.any(Number),
      costMicroUsd: expect.any(Number),
    });
  });

  it("doesn't call the model again for a job that's already done", async () => {
    const { ledger, rows } = fakeLedger(0, true);
    const { provider, calls } = failing(new Error("should not be called"));
    const [result] = await handler(provider, ledger, fakeLog().log)([job(1)]);
    expect(result?.status).toBe("completed");
    expect(calls()).toBe(0);
    expect(rows).toHaveLength(0);
  });

  it("sends nothing once the month's cap is used up", async () => {
    const { ledger, rows } = fakeLedger(2_000_000);
    const { provider, calls } = failing(new Error("should not be called"));
    const { log, lines } = fakeLog();
    const [result] = await handler(provider, ledger, log)([job()]);
    expect(result).toMatchObject({
      status: "deadletter",
      output: { failure: "cap_reached" },
    });
    expect(calls()).toBe(0);
    // A free row that says the job ended, so the page stops waiting
    expect(rows).toEqual([
      expect.objectContaining({
        outcome: "cap_reached",
        costMicroUsd: 0,
        final: true,
      }),
    ]);
    expect(lines[0]?.message).toBe("AI cap reached, job not sent");
  });

  it("counts a refused reply toward the cap and doesn't retry it", async () => {
    const { ledger, rows } = fakeLedger();
    const usage = { inputTokens: 1000, outputTokens: 10 };
    const { provider } = failing(
      new AiReplyError("refused", usage, false, "cyber"),
    );
    const [result] = await handler(provider, ledger, fakeLog().log)([job()]);
    expect(result).toMatchObject({
      status: "deadletter",
      output: { failure: "refused" },
    });
    expect(rows[0]).toMatchObject({
      outcome: "refused",
      costMicroUsd: 105,
      final: true,
    });
  });

  it.each(["cut_off", "unreadable"] as const)(
    "records what a %s reply cost, since the provider billed it",
    async (failure) => {
      const { ledger, rows } = fakeLedger();
      const usage = { inputTokens: 1000, outputTokens: 4000 };
      const { provider } = failing(new AiReplyError(failure, usage, false));
      const [result] = await handler(provider, ledger, fakeLog().log)([job()]);
      expect(result).toMatchObject({
        status: "deadletter",
        output: { failure },
      });
      expect(rows[0]).toMatchObject({
        outcome: failure,
        inputTokens: 1000,
        outputTokens: 4000,
        costMicroUsd: 2100,
        final: true,
      });
    },
  );

  it("retries a timeout and records nothing, since nothing was billed", async () => {
    const { ledger, rows } = fakeLedger();
    const { provider } = failing(new AiReplyError("timed_out", null, true));
    const [result] = await handler(provider, ledger, fakeLog().log)([job()]);
    expect(result).toMatchObject({
      status: "failed",
      output: { failure: "timed_out" },
    });
    expect(rows).toHaveLength(0);
  });

  it("records a free final row when the last try times out", async () => {
    const { ledger, rows } = fakeLedger();
    const { provider } = failing(new AiReplyError("timed_out", null, true));
    await handler(provider, ledger, fakeLog().log)([job(3)]);
    expect(rows).toEqual([
      expect.objectContaining({
        attempt: 4,
        outcome: "timed_out",
        costMicroUsd: 0,
        final: true,
      }),
    ]);
  });

  it("reads a posting and keeps the requirements as the reply", async () => {
    const { ledger, rows } = fakeLedger();
    const requestId = randomUUID();
    const one = {
      id: requestId,
      retryCount: 0,
      data: {
        kind: "requirements",
        userId: randomUUID(),
        request: {
          requestId,
          posting: "- API design for public services",
          skills: [
            {
              key: "design/apis/api-design",
              name: "API design",
              track: "Design",
            },
          ],
        },
      },
    } as Job<AiJob>;
    const [result] = await handler(
      createMockProvider(),
      ledger,
      fakeLog().log,
    )([one]);
    expect(result?.status).toBe("completed");
    expect(rows[0]).toMatchObject({
      kind: "requirements",
      final: true,
      result: {
        requirements: [
          {
            quote: "API design for public services",
            required: true,
            skill: "design/apis/api-design",
          },
        ],
      },
    });
  });

  it("looks up a company, and counts its searches in the cost", async () => {
    const { ledger, rows } = fakeLedger();
    const requestId = randomUUID();
    const provider = createMockProvider();
    const searching: AiProvider = {
      ...provider,
      company: async (request) => ({
        ...(await provider.company(request)),
        usage: { inputTokens: 0, outputTokens: 0, webSearches: 5 },
      }),
    };
    const one = {
      id: requestId,
      retryCount: 0,
      data: {
        kind: "company",
        userId: randomUUID(),
        request: {
          requestId,
          company: "Larkspur Payments",
          website: "https://larkspur.example",
        },
      },
    } as Job<AiJob>;
    const [result] = await handler(searching, ledger, fakeLog().log)([one]);
    expect(result?.status).toBe("completed");
    expect(rows[0]).toMatchObject({
      kind: "company",
      webSearches: 5,
      // Five searches at one cent each
      costMicroUsd: 50_000,
      result: {
        facts: expect.arrayContaining([
          expect.objectContaining({ url: "https://larkspur.example/" }),
        ]),
      },
    });
  });

  it("gives up at once on an error retrying can't fix", async () => {
    const { ledger, rows } = fakeLedger();
    const bad = Object.assign(new Error(`401 ${SECRET_ANSWER}`), {
      name: "AuthenticationError",
      status: 401,
    });
    const { provider } = failing(bad);
    const { log, lines } = fakeLog();
    const [result] = await handler(provider, ledger, log)([job()]);
    expect(result).toMatchObject({
      status: "deadletter",
      output: { failure: "rejected" },
    });
    expect(lines[0]?.details).toMatchObject({
      error: "AuthenticationError",
      status: 401,
    });
    expect(rows[0]).toMatchObject({ outcome: "rejected", final: true });
  });

  it("never puts the submission in a log line", async () => {
    const { log, lines } = fakeLog();
    const cases: AiProvider[] = [
      createMockProvider(),
      failing(
        new AiReplyError("cut_off", { inputTokens: 1, outputTokens: 1 }, false),
      ).provider,
      failing(Object.assign(new Error(SECRET_ANSWER), { name: "Error" }))
        .provider,
    ];
    for (const provider of cases) {
      await handler(provider, fakeLedger().ledger, log)([job()]);
    }
    expect(lines.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(lines)).not.toContain(SECRET_ANSWER);
  });
});
