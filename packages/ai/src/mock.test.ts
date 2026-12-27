import { describe, expect, it } from "vitest";
import { createProvider, readAiConfig } from "./config.ts";
import { createMockProvider } from "./mock.ts";

const request = {
  requestId: "req-1",
  promptVersion: "p1",
  rubricVersion: "r1",
  submission: "Use a queue between the API and the worker.",
};

describe("mock provider", () => {
  it("returns the same feedback for the same request", async () => {
    const provider = createMockProvider();
    expect(await provider.feedback(request)).toEqual(
      await provider.feedback(request),
    );
  });

  it("defaults to the mock provider with the model id from config", () => {
    const config = readAiConfig({});
    expect(config).toEqual({ provider: "mock", model: "claude-haiku-5-5" });
    expect(createProvider(config).name).toBe("mock");
  });

  it("rejects an unknown provider", () => {
    expect(() => createProvider({ provider: "other", model: "x" })).toThrow(
      /Unknown AI_PROVIDER/,
    );
  });
});

describe("mock checklist", () => {
  it("marks a point met when the answer holds its id, and quotes it", async () => {
    const result = await createMockProvider().checklist({
      statement: "Design a queue.",
      modelAnswer: "Use one.",
      points: [
        { id: "uses-a-queue", text: "The answer uses a queue." },
        { id: "retries", text: "The answer retries." },
      ],
      submission: "It uses-a-queue between the two.",
    });
    expect(result.marks).toEqual([
      { id: "uses-a-queue", met: true, quote: "uses-a-queue" },
      { id: "retries", met: false, quote: "" },
    ]);
  });
});
