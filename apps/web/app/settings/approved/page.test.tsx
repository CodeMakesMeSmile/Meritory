import type { ApprovalsResponse } from "@meritory/contracts";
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
  getApprovals: async () => api.data,
}));

const { default: Approved } = await import("./page.tsx");

function data(change: Partial<ApprovalsResponse> = {}): ApprovalsResponse {
  return {
    on: true,
    approved: [
      { id: "a1", email: "rowan.ellis@example.com", approvedOn: "2026-12-23" },
      { id: "a2", email: "sam.okafor@example.com", approvedOn: "2026-12-20" },
    ],
    ...change,
  };
}

async function page() {
  const { prelude } = await prerender(await Approved());
  return (await new Response(prelude).text()).replaceAll("<!-- -->", "");
}

beforeEach(() => {
  api.owner = true;
  api.data = data();
});

describe("Approved accounts", () => {
  it("lists each address with its day and a way to take it back", async () => {
    const html = await page();
    expect(html).toContain(
      "These email addresses get the lessons. Everyone else gets the sample track.",
    );
    expect(html).toContain("rowan.ellis@example.com");
    expect(html).toContain("December 23");
    expect(html).toContain("December 20");
    expect(html).toContain(
      'aria-label="Take back approval for sam.okafor@example.com"',
    );
    expect(html).toContain("Taking approval back keeps that person");
    expect(html).toMatch(/<label for="approve-email"[^>]*>Email address/);
    expect(html).toContain('href="/settings"');
  });

  it("says when no one is approved yet", async () => {
    api.data = data({ approved: [] });
    const html = await page();
    expect(html).toContain("No one is approved yet");
    expect(html).toContain("only your own account gets the lessons");
    expect(html).not.toContain("<table");
  });

  it("says when lessons are open to everyone, so the list isn't used yet", async () => {
    api.data = data({ on: false });
    expect(await page()).toContain(
      "Lessons are open to every account right now",
    );
  });

  it("stays closed to anyone but the owner", async () => {
    api.owner = false;
    api.data = null;
    const html = await page();
    expect(html).toContain("Only the owner");
    expect(html).not.toContain("example.com");
    expect(html).not.toContain("approve-email");
  });

  it("shows attack strings in an address as plain text", async () => {
    for (const attack of ATTACKS) {
      api.data = data({
        approved: [{ id: "x", email: attack, approvedOn: "2026-12-23" }],
      });
      const html = await page();
      expect(html, attack).toContain(escapeHtml(attack));
    }
  });
});
