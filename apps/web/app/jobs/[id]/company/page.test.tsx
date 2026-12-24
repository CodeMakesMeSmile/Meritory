import type { CompanyFact, CompanyResponse } from "@meritory/contracts";
import { ATTACKS, escapeHtml } from "@meritory/security-testing";
import { prerender } from "react-dom/static";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  company: null as unknown,
  owner: true,
}));

vi.mock("next/navigation", () => ({
  unstable_rethrow: () => {},
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
  notFound: () => {
    throw new Error("not found");
  },
  redirect: () => {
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
  getCompany: async () => api.company,
}));

const { default: Company } = await import("./page.tsx");

const fact = (change: Partial<CompanyFact> = {}): CompanyFact => ({
  id: "11111111-1111-4111-8111-111111111111",
  fact: "Larkspur Payments was founded in 2014 in Toronto.",
  quote: "Since 2014, our Toronto team has helped small shops get paid.",
  url: "https://larkspur.example/about",
  fromCompany: true,
  foundOn: "2026-12-23",
  kept: false,
  edited: false,
  mine: false,
  ...change,
});

function company(change: Partial<CompanyResponse> = {}): CompanyResponse {
  return {
    company: "Larkspur Payments",
    status: "found",
    website: "https://larkspur.example",
    facts: [
      fact(),
      fact({
        id: "22222222-2222-4222-8222-222222222222",
        fact: "Its interviews include a system design round.",
        quote: "Third round was system design, a payments API.",
        url: "https://interviewnotes.example/larkspur",
        fromCompany: false,
        kept: true,
        edited: true,
      }),
      fact({
        id: "33333333-3333-4333-8333-333333333333",
        fact: "My recruiter is Sam.",
        quote: null,
        url: null,
        foundOn: null,
        kept: true,
        mine: true,
      }),
    ],
    ...change,
  };
}

async function page() {
  const { prelude } = await prerender(
    await Company({ params: Promise.resolve({ id: "j1" }) }),
  );
  return (await new Response(prelude).text()).replaceAll("<!-- -->", "");
}

beforeEach(() => {
  api.owner = true;
  api.company = company();
});

describe("Company facts", () => {
  it("shows each fact with its source, unticked until the learner ticks it", async () => {
    const html = await page();
    expect(html).toContain("Larkspur Payments. Tick each fact");
    expect(html).toContain(
      "Only ticked facts are kept, and they can become recall cards.",
    );
    expect(html).toContain('href="/jobs/j1/company/cards"');
    expect(html).toContain("Save 2 facts");
    expect(html).toContain(
      "&quot;Since 2014, our Toronto team has helped small shops get paid.&quot;",
    );
    expect(html).toContain('href="https://larkspur.example/about"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
    expect(html).toContain(">larkspur.example/about<");
    expect(html).toContain("interviewnotes.example/larkspur");
    expect(html).toContain("Not from the company");
    expect(html).toContain(">Edited<");
    expect(html).toContain("Your note");
    // The first fact is unticked and the others are ticked
    expect(html.match(/type="checkbox"[^>]*checked/g)).toHaveLength(2);
    expect(html).toContain("3 facts. Facts start unticked");
    expect(html).not.toContain("approve all");
    expect(html).toContain("Add your own note");
    expect(html).toContain("Look it up again");
    expect(html).toContain('href="/jobs/j1/plan"');
  });

  it("asks for the website before the first look-up", async () => {
    api.company = company({ status: "none", website: null, facts: [] });
    const html = await page();
    expect(html).toContain("Look up Larkspur Payments");
    expect(html).toContain("Company website");
    expect(html).toContain('value="https://"');
    expect(html).toContain(">Look it up<");
    expect(html).not.toContain("Save");
  });

  it("says when it's looking, and when the look-up didn't finish", async () => {
    api.company = company({ status: "looking", facts: [] });
    const looking = await page();
    expect(looking).toContain("Looking up Larkspur Payments");
    expect(looking).toContain("The company&#x27;s own site comes first.");
    api.company = company({ status: "failed", facts: [] });
    const failed = await page();
    expect(failed).toContain("The company lookup didn&#x27;t finish");
    expect(failed).toContain("Your plan still works without company facts.");
    expect(failed).toContain("Look it up again");
  });

  it("says when nothing useful was found", async () => {
    api.company = company({ facts: [] });
    const html = await page();
    expect(html).toContain("Nothing useful was found about Larkspur Payments");
    expect(html).toContain("Look it up again");
  });

  it("stays closed to anyone but the owner", async () => {
    api.owner = false;
    const html = await page();
    expect(html).toContain("Job prep isn&#x27;t open yet");
    expect(html).not.toContain("founded in 2014");
  });

  it("keeps page text as plain text, attack strings included", async () => {
    for (const attack of ATTACKS) {
      api.company = company({
        company: attack,
        facts: [fact({ fact: attack, quote: attack })],
      });
      const html = await page();
      expect(html).toContain(escapeHtml(attack));
    }
  });
});
