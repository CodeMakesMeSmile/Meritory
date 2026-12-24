import type {
  AiProvider,
  FeedbackRequest,
  FeedbackResult,
  RequirementsRequest,
  RequirementsResult,
} from "./provider.ts";

/** Deterministic and free, for local work and tests */
export function createMockProvider(model = "mock-1"): AiProvider {
  return {
    name: "mock",
    model,
    async feedback(request: FeedbackRequest): Promise<FeedbackResult> {
      const words = request.submission.trim().split(/\s+/).filter(Boolean);
      return {
        provider: "mock",
        model,
        summary: `Mock feedback for a ${words.length}-word submission.`,
        strengths: words.length > 0 ? ["Submission received."] : [],
        gaps:
          words.length < 50 ? ["Answer is short. Explain the tradeoffs."] : [],
        usage: { inputTokens: words.length, outputTokens: 0 },
      };
    },
    // Each line starting with "-" is a requirement, matched to a skill whose name it contains
    async requirements(
      request: RequirementsRequest,
    ): Promise<RequirementsResult> {
      const lines = request.posting
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.startsWith("-"));
      return {
        provider: "mock",
        model,
        requirements: lines.map((line) => {
          const quote = line.replace(/^-\s*/, "");
          const lower = quote.toLowerCase();
          const skill = request.skills.find((choice) =>
            lower.includes(choice.name.toLowerCase()),
          );
          return {
            quote,
            required: !/nice to have|bonus|plus/i.test(quote),
            skill: skill?.key ?? null,
          };
        }),
        usage: { inputTokens: request.posting.length, outputTokens: 0 },
      };
    },
  };
}
