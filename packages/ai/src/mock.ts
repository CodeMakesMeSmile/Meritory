import { httpsHost } from "./company.ts";
import type {
  AiProvider,
  ChecklistRequest,
  ChecklistResult,
  CompanyRequest,
  CompanyResult,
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
    // Two facts from the company's own site, and one from elsewhere
    async company(request: CompanyRequest): Promise<CompanyResult> {
      const host = httpsHost(request.website) ?? "example.com";
      return {
        provider: "mock",
        model,
        facts: [
          {
            fact: `${request.company} has its own website at ${host}.`,
            question: `Where is ${request.company}'s website?`,
            quote: `Welcome to ${request.company}.`,
            url: `https://${host}/`,
          },
          {
            fact: `${request.company} lists open roles on its careers page.`,
            question: `Where does ${request.company} list its open roles?`,
            quote: "See our open roles.",
            url: `https://${host}/careers`,
          },
          {
            fact: `${request.company} has been written about by others.`,
            question: null,
            quote: `A look at ${request.company}.`,
            url: "https://news.example/company",
          },
        ],
        usage: { inputTokens: 0, outputTokens: 0, webSearches: 0 },
      };
    },
    // A point is met when the answer holds its id, which is then the quote
    async checklist(request: ChecklistRequest): Promise<ChecklistResult> {
      return {
        provider: "mock",
        model,
        marks: request.points.map(({ id }) => {
          const met = request.submission.includes(id);
          return { id, met, quote: met ? id : "" };
        }),
        usage: { inputTokens: request.submission.length, outputTokens: 0 },
      };
    },
  };
}
