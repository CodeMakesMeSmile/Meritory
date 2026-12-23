import type { SkillRequestsResponse } from "@meritory/contracts";
import { ATTACKS, escapeHtml } from "@meritory/security-testing";
import { prerender } from "react-dom/static";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  data: null as unknown,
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
  getSkillRequests: async () => api.data,
}));

const { default: Requests } = await import("./page.tsx");

const CHOICE = {
  trackId: "design",
  chapterId: "apis",
  skillId: "rate-limits",
  name: "Rate limiting",
  track: "System design",
};

function data(
  change: Partial<SkillRequestsResponse> = {},
): SkillRequestsResponse {
  return {
    requests: [
      {
        id: "r1",
        name: "Kotlin services on the JVM",
        status: "planned",
        skill: null,
        postings: 6,
        people: 4,
        soonest: "2027-01-12",
      },
      {
        id: "r2",
        name: "Rate limiting",
        status: "added",
        skill: CHOICE,
        postings: 4,
        people: 2,
        soonest: null,
      },
    ],
    choices: [CHOICE],
    ...change,
  };
}

async function page() {
  const { prelude } = await prerender(await Requests());
  return (await new Response(prelude).text()).replaceAll("<!-- -->", "");
}

beforeEach(() => {
  api.owner = true;
  api.data = data();
});

describe("Requested skills", () => {
  it("lists each skill with its counts, soonest interview, and status", async () => {
    const html = await page();
    expect(html).toContain(
      "Private to you. Counts are postings and people, never names.",
    );
    expect(html).toContain("Kotlin services on the JVM");
    expect(html).toContain("Tuesday, January 12");
    expect(html).toContain("None ahead");
    expect(html).toMatch(
      /<option value="planned" selected="">Planned<\/option>/,
    );
    expect(html).toContain("Merge");
  });

  it("says when nothing has been requested", async () => {
    api.data = data({ requests: [] });
    expect(await page()).toContain("No requests yet");
  });

  it("stays closed to anyone but the owner", async () => {
    api.owner = false;
    api.data = null;
    const html = await page();
    expect(html).toContain("Only the owner");
    expect(html).not.toContain("Kotlin");
  });

  it("escapes every attack string in a name", async () => {
    for (const attack of ATTACKS) {
      api.data = data({
        requests: [{ ...data().requests[0], name: attack } as never],
      });
      expect(await page()).toContain(escapeHtml(attack));
    }
  });
});
