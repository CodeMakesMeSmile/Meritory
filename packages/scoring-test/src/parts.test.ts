import { describe, expect, it } from "vitest";
import { namedParts } from "./parts.ts";
import { MODEL_ANSWER } from "./testing.ts";

describe("namedParts", () => {
  it("keeps a named heading with everything under it, up to the next heading at its level", () => {
    expect(namedParts(MODEL_ANSWER, ["Limits"])).toBe(
      "## Limits\n\nCap the orders a shop takes at once.",
    );
    expect(namedParts(MODEL_ANSWER, ["Retries"])).toBe(
      "## Retries\n\nRetry with the same order id.\n\n### Waiting\n\nWait longer each time.",
    );
  });

  it("puts the parts in the answer's order, each once", () => {
    const parts = namedParts(MODEL_ANSWER.replaceAll("\n", "\r\n"), [
      "Costs",
      "Waiting",
      "Retries",
      "Costs",
    ]);
    expect(parts).toBe(
      [
        "## Retries\n\nRetry with the same order id.\n\n### Waiting\n\nWait longer each time.",
        "## Costs\n\nA queue adds a moving part.",
      ].join("\n\n"),
    );
    expect(parts).not.toContain("Cap the orders");
  });

  it("names a heading by its words, without its Markdown marks", () => {
    const answer = "# Model answer\n\n## Reading `by index`\n\nFast.\n";
    expect(namedParts(answer, ["Reading by index"])).toBe(
      "## Reading `by index`\n\nFast.",
    );
  });
});
