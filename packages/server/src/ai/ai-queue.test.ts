import { randomUUID } from "node:crypto";
import type { PgBoss } from "pg-boss";
import { describe, expect, it } from "vitest";
import type { AiLedger } from "./ai-ledger.ts";
import { AI_QUEUE, createAiService } from "./ai-queue.ts";

const OWNER = { id: randomUUID(), email: "rowan@meritory.test" };
const OTHER = { id: randomUUID(), email: "sam@meritory.test" };

function service(options: { owner?: string | null; spent?: number } = {}) {
  const sent: { name: string; data: object; options: object }[] = [];
  const boss = {
    send: async (name: string, data: object, opts: object) => {
      sent.push({ name, data, options: opts });
      return "id";
    },
  } as unknown as PgBoss;
  const ledger = {
    spentSince: async () => options.spent ?? 0,
  } as unknown as AiLedger;
  const ai = createAiService({
    boss,
    ledger,
    settings: {
      ownerEmail: options.owner === undefined ? OWNER.email : options.owner,
      monthlyCapMicroUsd: 1_000_000,
    },
    now: () => new Date("2026-12-23T12:00:00Z"),
  });
  return { ai, sent };
}

const request = () => ({
  requestId: randomUUID(),
  promptVersion: "p1",
  rubricVersion: "r1",
  submission: "An answer",
});

describe("AI access", () => {
  it("queues the owner's job under its request id", async () => {
    const { ai, sent } = service();
    const req = request();
    expect(await ai.requestFeedback(OWNER, req)).toEqual({
      status: "ready",
      jobId: req.requestId,
    });
    expect(sent).toEqual([
      {
        name: AI_QUEUE,
        data: { kind: "feedback", userId: OWNER.id, request: req },
        options: { id: req.requestId },
      },
    ]);
  });

  it("turns another account away without queuing anything", async () => {
    const { ai, sent } = service();
    expect(await ai.status(OTHER)).toBe("not_allowed");
    expect(await ai.requestFeedback(OTHER, request())).toEqual({
      status: "not_allowed",
      jobId: null,
    });
    expect(sent).toHaveLength(0);
  });

  it("says the cap is reached and queues nothing", async () => {
    const { ai, sent } = service({ spent: 1_000_000 });
    expect(await ai.requestFeedback(OWNER, request())).toMatchObject({
      status: "cap_reached",
    });
    expect(sent).toHaveLength(0);
  });

  it("is off for everyone when no owner is set", async () => {
    const { ai, sent } = service({ owner: null });
    expect(await ai.status(OWNER)).toBe("off");
    await ai.requestFeedback(OWNER, request());
    expect(sent).toHaveLength(0);
  });
});
