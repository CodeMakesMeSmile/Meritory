import type { CompanyCard, CompanyCardsResponse } from "@meritory/contracts";
import { ATTACKS, escapeHtml } from "@meritory/security-testing";
import { prerender } from "react-dom/static";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  cards: null as unknown,
  owner: true,
}));

vi.mock("next/navigation", () => ({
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
  getCompanyCards: async () => api.cards,
}));

const { default: Cards } = await import("./page.tsx");

const card = (change: Partial<CompanyCard> = {}): CompanyCard => ({
  id: "11111111-1111-4111-8111-111111111111",
  question: "When was Larkspur Payments founded, and where?",
  answer: "Larkspur Payments was founded in 2014 in Toronto.",
  url: "https://larkspur.example/about",
  foundOn: "2026-12-23",
  fromCompany: true,
  mine: false,
  added: false,
  ...change,
});

function cards(
  change: Partial<CompanyCardsResponse> = {},
): CompanyCardsResponse {
  return {
    company: "Larkspur Payments",
    interviewOn: "2027-01-12",
    cards: [
      card(),
      card({
        id: "22222222-2222-4222-8222-222222222222",
        question: null,
        answer: "My recruiter is Sam.",
        url: null,
        foundOn: null,
        fromCompany: false,
        mine: true,
      }),
    ],
    ...change,
  };
}

async function page() {
  const { prelude } = await prerender(
    await Cards({ params: Promise.resolve({ id: "j1" }) }),
  );
  return (await new Response(prelude).text()).replaceAll("<!-- -->", "");
}

beforeEach(() => {
  api.owner = true;
  api.cards = cards();
});

describe("Recall cards", () => {
  it("previews each card's question, answer, source, and day found before it's added", async () => {
    const html = await page();
    expect(html).toContain("Recall cards");
    expect(html).toContain(
      "Larkspur Payments. Check each question and answer before it&#x27;s added.",
    );
    expect(html).toContain("Add 2 cards");
    expect(html).toContain("When was Larkspur Payments founded, and where?");
    expect(html).toContain("Larkspur Payments was founded in 2014 in Toronto.");
    expect(html).toContain('href="https://larkspur.example/about"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
    expect(html).toContain("Found December 23");
    expect(html).toContain("Your note");
    // A note with no question opens ready to write one
    expect(html).toContain(
      'id="edit-question-22222222-2222-4222-8222-222222222222"',
    );
    expect(html).toContain(
      "They stop after your interview on January 12, and never change a skill level or Progress.",
    );
    expect(html).toContain('href="/jobs/j1/company"');
  });

  it("marks cards in recall and offers to take them out", async () => {
    api.cards = cards({
      interviewOn: null,
      cards: [card({ added: true })],
    });
    const html = await page();
    expect(html).toContain("Save cards");
    expect(html).toContain("In recall");
    expect(html).toContain("Take out of recall");
    expect(html).toContain("They stop when you delete the job");
  });

  it("says what to do when nothing is kept yet", async () => {
    api.cards = cards({ cards: [] });
    const html = await page();
    expect(html).toContain("No kept facts yet");
    expect(html).not.toContain("Add 0");
  });

  it("is closed to anyone but the owner", async () => {
    api.owner = false;
    const html = await page();
    expect(html).not.toContain("Larkspur");
  });

  it("keeps HTML in a card as plain text", async () => {
    for (const attack of ATTACKS) {
      api.cards = cards({
        cards: [card({ question: attack, answer: attack })],
      });
      const html = await page();
      expect(html).toContain(escapeHtml(attack));
    }
  });
});
