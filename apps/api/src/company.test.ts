import { describe, expect, it } from "vitest";
import { factsOf, websiteOf } from "./company.ts";

const SITE = "https://larkspur.example";

describe("company website", () => {
  it("keeps only a public https site, as its origin", () => {
    expect(websiteOf(" https://www.Larkspur.example/about?x=1 ")).toBe(SITE);
    expect(websiteOf("https://careers.larkspur.example")).toBe(
      "https://careers.larkspur.example",
    );
    for (const bad of [
      "http://larkspur.example",
      "javascript:alert(1)",
      "https://localhost",
      "https://10.0.0.1",
      "https://[::1]",
      "https://user:pass@larkspur.example",
      "https://www.linkedin.com/company/larkspur",
      "larkspur.example",
    ]) {
      expect(websiteOf(bad), bad).toBeNull();
    }
  });
});

describe("facts from a reply", () => {
  it("checks every fact again, and marks the company's own pages", () => {
    const facts = factsOf(
      {
        facts: [
          {
            fact: "Founded in 2014.",
            quote: "Since 2014.",
            url: `${SITE}/about`,
          },
          {
            fact: "Third round is design.",
            quote: "Third round.",
            url: "https://notes.example/x",
          },
          { fact: "No real link.", quote: "x", url: "http://larkspur.example" },
          { fact: "Skipped site.", quote: "x", url: "https://glassdoor.com/x" },
          { fact: "  ", quote: "x", url: `${SITE}/` },
          { fact: "Bell\u0007 here.", quote: "<b>bold</b>", url: `${SITE}/` },
        ],
      },
      SITE,
    );
    expect(facts).toEqual([
      {
        fact: "Founded in 2014.",
        question: null,
        quote: "Since 2014.",
        url: `${SITE}/about`,
        fromCompany: true,
      },
      {
        fact: "Third round is design.",
        question: null,
        quote: "Third round.",
        url: "https://notes.example/x",
        fromCompany: false,
      },
      {
        fact: "Bell here.",
        question: null,
        quote: "<b>bold</b>",
        url: `${SITE}/`,
        fromCompany: true,
      },
    ]);
  });

  it("refuses a reply of another shape", () => {
    expect(factsOf({ facts: [{ fact: 1 }] }, SITE)).toBeNull();
    expect(factsOf("facts", SITE)).toBeNull();
    expect(factsOf({ facts: [] }, SITE)).toEqual([]);
  });
});
