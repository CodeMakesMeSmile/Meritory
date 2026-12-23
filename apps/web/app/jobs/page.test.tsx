import type { JobSummary } from "@meritory/contracts";
import { ATTACKS, escapeHtml } from "@meritory/security-testing";
import { prerender } from "react-dom/static";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  jobs: null as unknown,
  owner: true,
}));

vi.mock("next/navigation", () => ({
  unstable_rethrow: () => {},
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
}));
vi.mock("@/lib/server-api", () => ({
  requireMe: async () => ({
    id: "1",
    name: "Rowan",
    email: "a@b.test",
    timeZone: "America/Toronto",
    owner: api.owner,
  }),
  getJobs: async () => {
    if (api.jobs === "down") throw new Error("GET failed");
    return { jobs: api.jobs };
  },
}));

const { default: Jobs } = await import("./page.tsx");

function job(change: Partial<JobSummary> = {}): JobSummary {
  return {
    id: "j1",
    title: "Backend Developer",
    company: "Larkspur Payments",
    interviewOn: "2027-01-12",
    status: "confirmed",
    active: true,
    total: 12,
    covered: 9,
    ...change,
  };
}

async function page() {
  const { prelude } = await prerender(await Jobs());
  return (await new Response(prelude).text()).replaceAll("<!-- -->", "");
}

beforeEach(() => {
  api.owner = true;
  api.jobs = [
    job(),
    job({
      id: "j2",
      title: "Platform Engineer",
      active: false,
      interviewOn: "2027-01-20",
      total: 10,
      covered: 7,
    }),
    job({
      id: "j3",
      title: "Software Engineer II",
      active: false,
      status: "checking",
      interviewOn: null,
    }),
  ];
});

describe("Jobs", () => {
  it("sits between Progress and Settings, for the owner", async () => {
    const html = await page();
    const nav = html.slice(html.indexOf("<nav"), html.indexOf("</nav>"));
    const links = [...nav.matchAll(/href="([^"]+)"/g)].map(([, href]) => href);
    expect(links).toEqual([
      "/",
      "/mistakes",
      "/skill-map",
      "/progress",
      "/jobs",
      "/settings",
      "/account",
    ]);
    expect(html).toMatch(/<a aria-current="page"[^>]*href="\/jobs">Jobs<\/a>/);
  });

  it("lists each job with its date, match, and next step", async () => {
    const html = await page();
    expect(html).toContain(
      "3 saved. The active job sets the order of new lessons.",
    );
    expect(html).toContain("Tuesday, January 12");
    expect(html).toContain("No date yet");
    expect(html).toContain("9 of 12 requirements covered");
    expect(html).toContain("Match not checked yet");
    expect(html).toContain(">Active<");
    expect(html).toContain("Make active");
    expect(html).toMatch(/href="\/jobs\/j3"[^>]*>Check the match<\/a>/);
  });

  it("starts with one way in when nothing is saved", async () => {
    api.jobs = [];
    const html = await page();
    expect(html).toContain("No jobs yet");
    expect(html).toMatch(/href="\/jobs\/new"[^>]*>Add a job<\/a>/);
  });

  it("says when the jobs didn't load", async () => {
    api.jobs = "down";
    expect(await page()).toContain("Your jobs didn&#x27;t load");
  });

  it("stays closed, and out of the menu, for anyone but the owner", async () => {
    api.owner = false;
    api.jobs = "down";
    const html = await page();
    expect(html).toContain("Job prep isn&#x27;t open yet");
    expect(html).not.toContain('href="/jobs"');
  });

  it("shows a job's own words as text", async () => {
    for (const attack of ATTACKS) {
      api.jobs = [job({ title: attack, company: attack })];
      const html = await page();
      expect(html).toContain(escapeHtml(attack));
    }
  });
});
