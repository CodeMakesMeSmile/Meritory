import type { PlanResponse } from "@meritory/contracts";
import { ATTACKS, escapeHtml } from "@meritory/security-testing";
import { prerender } from "react-dom/static";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  plan: null as unknown,
  owner: true,
  redirected: null as string | null,
}));

vi.mock("next/navigation", () => ({
  unstable_rethrow: () => {},
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
  notFound: () => {
    throw new Error("not found");
  },
  redirect: (to: string) => {
    api.redirected = to;
    throw new Error("redirect");
  },
}));
vi.mock("@/lib/server-api", () => ({
  requireMe: async () => ({
    id: "1",
    name: "Rowan",
    email: "a@b.test",
    timeZone: "America/Toronto",
    owner: api.owner,
  }),
  getJobPlan: async () => api.plan,
}));

const { default: Plan } = await import("./page.tsx");

function plan(change: Partial<PlanResponse> = {}): PlanResponse {
  return {
    job: {
      id: "j1",
      title: "Backend Developer",
      company: "Larkspur Payments",
      interviewOn: "2027-01-12",
      status: "confirmed",
      active: true,
      total: 3,
      covered: 2,
    },
    daysLeft: 20,
    learnFirst: [
      {
        trackId: "design",
        chapterId: "apis",
        skillId: "idempotency",
        name: "Idempotency keys",
        track: "System design",
        level: "unseen",
        asked: 2,
        required: true,
      },
      {
        trackId: "design",
        chapterId: "apis",
        skillId: "api-design",
        name: "API design",
        track: "System design",
        level: "independent",
        asked: 1,
        required: true,
      },
    ],
    notCovered: [
      { quote: "Kotlin services on the JVM", required: false, request: null },
      {
        quote: "GraphQL schema design",
        required: true,
        request: { status: "planned", requestedOn: "2026-12-23" },
      },
    ],
    next: { trackId: "design", chapterId: "apis" },
    ...change,
  };
}

async function page() {
  const { prelude } = await prerender(
    await Plan({ params: Promise.resolve({ id: "j1" }) }),
  );
  return (await new Response(prelude).text()).replaceAll("<!-- -->", "");
}

beforeEach(() => {
  api.owner = true;
  api.plan = plan();
  api.redirected = null;
});

describe("Your plan", () => {
  it("lists skills in order with their level, then what isn't covered", async () => {
    const html = await page();
    expect(html).toContain(
      "Backend Developer at Larkspur Payments. Interview on Tuesday, January 12, in 20 days.",
    );
    expect(html.indexOf("Idempotency keys")).toBeLessThan(
      html.indexOf("API design"),
    );
    expect(html).toContain("Asked for twice. Unseen.");
    expect(html).toContain(">Unseen<");
    expect(html).toContain("Kotlin services on the JVM");
    expect(html).toContain("Nice to have");
    expect(html).toContain("Request it");
    expect(html).toContain("You asked for this on December 23.");
    expect(html).toContain(">Planned<");
    expect(html).toContain("are counted, without your name");
    expect(html).toContain('href="/tracks/design/chapters/apis"');
    expect(html).toContain("Start the next lesson");
    expect(html).toContain("Reviews already due stay where they are.");
  });

  it("says so when nothing is covered, and offers no lesson to start", async () => {
    api.plan = plan({ learnFirst: [], next: null });
    const html = await page();
    expect(html).toContain("Nothing this job asks for has a lesson yet");
    expect(html).not.toContain("Start the next lesson");
  });

  it("says when the job isn't the active one", async () => {
    api.plan = plan({ job: { ...plan().job, active: false }, next: null });
    expect(await page()).toContain("This job isn&#x27;t active");
  });

  it("handles no date and a passed date", async () => {
    api.plan = plan({
      job: { ...plan().job, interviewOn: null },
      daysLeft: null,
    });
    const none = await page();
    expect(none).toContain("No interview date yet.");
    expect(none).toContain("Add the date");
    api.plan = plan({ daysLeft: -3 });
    expect(await page()).toContain("has passed.");
  });

  it("sends an unchecked job back to its match", async () => {
    api.plan = "unchecked";
    await expect(page()).rejects.toThrow("redirect");
    expect(api.redirected).toBe("/jobs/j1");
  });

  it("stays closed to anyone but the owner", async () => {
    api.owner = false;
    const html = await page();
    expect(html).toContain("Job prep isn&#x27;t open yet");
    expect(html).not.toContain("Learn first");
  });

  it("escapes every attack string", async () => {
    for (const attack of ATTACKS) {
      api.plan = plan({
        job: { ...plan().job, title: attack, company: attack },
        notCovered: [{ quote: attack, required: true, request: null }],
      });
      const html = await page();
      expect(html).toContain(escapeHtml(attack));
    }
  });
});
