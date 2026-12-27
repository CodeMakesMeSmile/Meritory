import type { SkillLevel } from "@meritory/contracts";
import { MISLEADING_URLS, URL_ATTACKS } from "@meritory/security-testing";
import { describe, expect, it } from "vitest";
import {
  certificationViews,
  FURTHER_EMPTY,
  FURTHER_FOOTNOTE,
  FURTHER_HIDDEN,
  FURTHER_INTRO,
} from "./certifications";
import type { Track } from "./content";
import type { ChapterView } from "./skill-map";

const TODAY = "2026-12-24";

type Entry = NonNullable<Track["certifications"]>[number];

const badge = (change: Partial<Entry> = {}): Entry => ({
  id: "ledger-badge",
  name: "Ledger Basics Badge",
  provider: "Example Ledger School",
  link: {
    url: "https://www.example.com/badges/ledger-basics",
    text: "See the Example Ledger School badge page",
  },
  skills: ["whole-cents", "fair-split"],
  time: "A 30-minute quiz. Free.",
  retakes: "You can try again 7 days after your last attempt",
  studyToo: "Rounding rules",
  sources: [
    { url: "https://www.example.com/badges/ledger-basics", title: "Badge" },
  ],
  checkedOn: "2026-12-23",
  ...change,
});

const skill = (id: string, name: string, level: SkillLevel) => ({
  id,
  name,
  level,
  words: level,
  rows: [],
  link: null,
});

function chapters(
  levels: Partial<Record<string, SkillLevel>> = {},
): ChapterView[] {
  const level = (id: string) => levels[id] ?? "unseen";
  return [
    {
      id: "splitting-amounts",
      title: "Splitting money",
      solid: 0,
      total: 3,
      skills: [
        skill(
          "whole-cents",
          "Store money as whole cents",
          level("whole-cents"),
        ),
        skill("fair-split", "Split an amount fairly", level("fair-split")),
        skill("record-split", "Record a split", level("record-split")),
      ],
    },
    {
      id: "refunds",
      title: "Refunds",
      solid: 0,
      total: 2,
      skills: [
        skill("refund-part", "Refund part of a payment", level("refund-part")),
        skill("refund-twice", "Stop a second refund", level("refund-twice")),
      ],
    },
  ];
}

const views = (
  entries: Entry[] | undefined,
  levels: Partial<Record<string, SkillLevel>> = {},
  today = TODAY,
) => certificationViews({ certifications: entries }, chapters(levels), today);

describe("certificationViews", () => {
  it("has nothing for a track with no entries", () => {
    expect(views(undefined)).toEqual([]);
    expect(views([])).toEqual([]);
  });

  it("marks an entry ready once every matching skill is Independent or Retained", () => {
    const [view] = views([badge()], {
      "whole-cents": "independent",
      "fair-split": "retained",
    });
    expect(view).toMatchObject({
      ready: true,
      solid: 2,
      total: 2,
      countWords: "2 of 2 skills ready",
    });
  });

  it.each<[SkillLevel, number]>([
    ["unseen", 1],
    ["learning", 1],
  ])(
    "keeps it visible while a skill is %s, with how many are ready",
    (level, solid) => {
      const [view] = views([badge()], {
        "whole-cents": "independent",
        "fair-split": level,
      });
      expect(view).toMatchObject({
        ready: false,
        solid,
        total: 2,
        countWords: "1 of 2 skills ready",
      });
    },
  );

  it("doesn't count skills the entry doesn't match", () => {
    const [view] = views([badge()], {
      "record-split": "retained",
      "refund-part": "retained",
    });
    expect(view).toMatchObject({ ready: false, solid: 0, total: 2 });
  });

  it("never marks an entry ready on a skill the track doesn't have", () => {
    const [view] = views([badge({ skills: ["whole-cents", "gone"] })], {
      "whole-cents": "retained",
    });
    expect(view).toMatchObject({
      ready: false,
      countWords: "1 of 2 skills ready",
    });
  });

  it("names the matching skills under their chapter, in the track's order", () => {
    const [view] = views([
      badge({ skills: ["refund-twice", "fair-split", "whole-cents"] }),
    ]);
    expect(view?.matches).toEqual([
      {
        line: "Splitting money:",
        skills: ["Store money as whole cents", "Split an amount fairly"],
      },
      { line: "Refunds:", skills: ["Stop a second refund"] },
    ]);
  });

  it("names a chapter alone when every skill in it matches", () => {
    const [all] = views([
      badge({ skills: ["whole-cents", "fair-split", "record-split"] }),
    ]);
    expect(all?.matches).toEqual([
      { line: "Splitting money, all 3 skills", skills: [] },
    ]);
    const [both] = views([badge({ skills: ["refund-part", "refund-twice"] })]);
    expect(both?.matches).toEqual([
      { line: "Refunds, both skills", skills: [] },
    ]);
  });

  it("lists what the provider's page says, with the date it was checked", () => {
    const [view] = views([badge()]);
    expect(view?.rows).toEqual([
      { label: "Takes", text: "A 30-minute quiz. Free." },
      {
        label: "Retakes",
        text: "You can try again 7 days after your last attempt",
      },
      { label: "Study too", text: "Rounding rules" },
      { label: "Checked", text: "December 23, 2026" },
    ]);
    expect(view?.warning).toBeNull();
  });

  it("leaves out a row the entry has nothing for", () => {
    const [view] = views([badge({ retakes: undefined, studyToo: undefined })]);
    expect(view?.rows.map((row) => row.label)).toEqual(["Takes", "Checked"]);
  });

  it.each([
    [1, "Wait until this skill is ready."],
    [2, "Wait until both skills are ready."],
    [3, "Wait until all 3 skills are ready."],
  ])(
    "says a test with one attempt can't be retaken, for %i skills",
    (count, lead) => {
      const skills = ["whole-cents", "fair-split", "record-split"].slice(
        0,
        count,
      );
      const [view] = views([
        badge({ skills, retakes: undefined, oneAttempt: true }),
      ]);
      expect(view?.rows[1]).toEqual({
        label: "Retakes",
        text: "One attempt only",
        strong: true,
      });
      expect(view?.warning).toEqual({
        lead,
        text: "You can't retake this test after you submit it.",
      });
    },
  );

  it("keeps the one attempt warning once the entry is ready, without the wait", () => {
    const [view] = views(
      [
        badge({
          skills: ["whole-cents"],
          retakes: undefined,
          oneAttempt: true,
        }),
      ],
      { "whole-cents": "independent" },
    );
    expect(view?.ready).toBe(true);
    expect(view?.warning).toEqual({
      lead: null,
      text: "You can't retake this test after you submit it.",
    });
  });

  it("hides an entry from 6 months after it was checked", () => {
    const entries = [
      badge({ id: "fresh" }),
      badge({ id: "expired", checkedOn: "2026-06-24" }),
      badge({ id: "last-day", checkedOn: "2026-06-25" }),
    ];
    expect(views(entries).map((view) => view.id)).toEqual([
      "fresh",
      "last-day",
    ]);
    expect(views(entries, {}, "2027-06-23").map((view) => view.id)).toEqual([]);
    expect(views(entries, {}, "2027-06-22").map((view) => view.id)).toEqual([
      "fresh",
    ]);
  });

  it("links straight to the provider's page, as written", () => {
    const [view] = views([badge()]);
    expect(view?.link).toEqual({
      text: "See the Example Ledger School badge page",
      href: "https://www.example.com/badges/ledger-basics",
    });
  });

  it.each([
    "http://www.example.com/badges",
    "https://www.example.com/badges?ref=meritory",
    "https://www.example.com/badges#ref",
    "https://example.com@evil.example/badges",
    ...URL_ATTACKS.filter((attack) => !attack.startsWith("https://")),
    ...MISLEADING_URLS,
    "https://WWW.Example.com/badges",
    `https://www.example.com/${"a".repeat(2048 - 23)}`,
  ])("leaves out an entry that links to %j", (url) => {
    const link = { url, text: "See the page" };
    expect(views([badge({ link }), badge({ id: "kept" })])).toMatchObject([
      { id: "kept" },
    ]);
  });

  it.each([
    "https://example.com",
    "https://example.com/",
    "https://www.example.com/badges/ledger-basics/",
    "https://training.example-school.org/training/intro-to-ledgers-101/",
    "https://www.example.com/skills-verification/problem_solving_basic",
    "https://learn.example.com/learn/94T2BEN85A/Cloud-Essentials/8D79F3AVR7",
  ])("keeps an entry that links to %s, as written", (url) => {
    const [view] = views([badge({ link: { url, text: "See the page" } })]);
    expect(view?.link.href).toBe(url);
  });
});

describe("Take it further copy", () => {
  it.each([FURTHER_INTRO, FURTHER_EMPTY, FURTHER_HIDDEN, FURTHER_FOOTNOTE])(
    "promises no job and claims no tie to a provider: %s",
    (text) => {
      expect(text).not.toMatch(
        /\bjobs?\b|hired|hire|career|employ|guarantee|endorse|partner|official|recommended by|approved by/i,
      );
    },
  );

  it("says Meritory isn't connected to the providers", () => {
    expect(FURTHER_FOOTNOTE).toContain("isn't connected to any of them");
  });
});
