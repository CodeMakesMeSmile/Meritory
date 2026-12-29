import { afterEach, describe, expect, it, vi } from "vitest";
import { createRecallApi } from "./api.ts";
import { noReviewsLine } from "./progress.ts";

const NOTHING =
  "No cards recalled in the last 30 days. Your results show here once you recall some.";
const NEW_ONLY =
  "No reviews yet. New cards count here once they come back for review.";

afterEach(() => vi.unstubAllGlobals());

/** The line both apps show for what the API sent */
async function lineFor(change: { answeredAny?: boolean }) {
  const recall = {
    answered: 0,
    recalled: 0,
    missedThisWeek: 0,
    dueToday: 0,
    target: 90,
    ...change,
  };
  vi.stubGlobal("fetch", async () => Response.json({ recall }));
  const result = await createRecallApi().loadProgress();
  if (!result.ok) throw new Error("Progress didn't load");
  return noReviewsLine(result.data.recall);
}

describe("noReviewsLine", () => {
  it("says new cards count later once any card was answered", async () => {
    expect(await lineFor({ answeredAny: true })).toBe(NEW_ONLY);
  });

  it("says no cards were recalled when none were answered", async () => {
    expect(await lineFor({ answeredAny: false })).toBe(NOTHING);
  });

  it("keeps the earlier line when an older API doesn't say", async () => {
    expect(await lineFor({})).toBe(NOTHING);
  });
});
