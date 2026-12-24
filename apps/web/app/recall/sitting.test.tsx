import { dontKnowResult, type SittingCard } from "@meritory/recall-client";
import { ATTACKS, escapeHtml } from "@meritory/security-testing";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Card } from "@/lib/content";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => {}, push: () => {}, refresh: () => {} }),
}));

const { ratingsWait, Sitting, UndoBar } = await import("./sitting.tsx");
const { PromptCard } = await import("./prompt-card.tsx");
const { answerRule, Explanation, FeedbackHeading, Lesson } = await import(
  "./parts.tsx"
);
const { PickOneAnswers, PickOneCard } = await import("./pick-one-card.tsx");
const { OrderingCard, StepOrder } = await import("./ordering-card.tsx");
const { CheckedMatches, MatchingCard } = await import("./matching-card.tsx");
const companyCardModule = await import("./company-card.tsx");

const count = (html: string, text: string) => html.split(text).length - 1;

const NOW = "2026-11-19T15:00:00.000Z";

const lesson = {
  title: "Round down first",
  explanation: "Rounding up can add a cent.",
};
const common = {
  id: "c",
  skill: "s",
  asks: "why",
  prompt: "When do you round down?",
  reworded: "What does rounding down fix?",
  lesson,
};

function item(card: Record<string, unknown>, retry = false): SittingCard {
  return {
    key: "dsa/arrays/c",
    chapterTitle: "Array basics",
    card: { ...common, ...card } as unknown as Card,
    session: {
      trackId: "dsa",
      chapterId: "arrays",
      cardId: "c",
      version: 1,
      isNew: false,
      retry,
      dueAt: NOW,
      next: {
        again: "2026-11-19T15:01:00.000Z",
        hard: "2026-11-19T15:06:00.000Z",
        good: "2026-11-19T15:10:00.000Z",
        easy: "2027-01-12T15:00:00.000Z",
      },
    },
  };
}

const render = (items: SittingCard[]) =>
  renderToStaticMarkup(<Sitting items={items} now={NOW} />);

function companyItem(question: string, answer: string): SittingCard {
  const base = item({ type: "prompt", points: [answer] });
  return {
    ...base,
    key: "job-company/j1/f1",
    chapterTitle: "Larkspur Payments",
    company: {
      company: "Larkspur Payments",
      question,
      answer,
      url: "https://larkspur.example/about",
      foundOn: "2026-12-23",
    },
  };
}

describe("a company card", () => {
  it("asks the question under the company's name", () => {
    const html = render([
      companyItem("When was it founded?", "In 2014, in Toronto."),
    ]);
    expect(html).toContain("Larkspur Payments");
    expect(html).toContain("When was it founded?");
    expect(html).toContain("Show answer");
    expect(html).toContain("I don&#x27;t know");
    expect(html).not.toContain("In 2014, in Toronto.");
  });

  it("keeps HTML in its words as plain text", () => {
    for (const attack of ATTACKS) {
      const html = render([companyItem(attack, "x")]);
      expect(html).toContain(escapeHtml(attack));
    }
  });

  it("shows the answer with its source and day found after I don't know", () => {
    const { CompanyCard } = companyCardModule;
    const entry = companyItem("When was it founded?", "In 2014, in Toronto.");
    const html = renderToStaticMarkup(
      <CompanyCard
        item={entry}
        text={entry.company ?? ({} as never)}
        now={new Date(NOW)}
        checked={dontKnowResult(entry, new Date(NOW), false).checked}
        focusOnOpen={false}
        shortcuts={false}
        saving={false}
        onRate={() => {}}
        onDontKnow={() => {}}
        after={null}
      />,
    );
    expect(html).toContain("In 2014, in Toronto.");
    expect(html).toContain(">larkspur.example/about<");
    expect(html).toContain(", found December 23");
  });
});

describe("a recall sitting", () => {
  it("opens a prompt card with no line about shortcuts", () => {
    const html = render([item({ type: "prompt", points: ["Leftover cents"] })]);
    expect(html).toContain("When do you round down?");
    expect(html).toContain(
      "Answer in your own words, out loud or typed. A guess still helps.",
    );
    expect(html).toContain("Show key points");
    // Settings explains the keys, so the card doesn't
    expect(html).not.toContain("You can also press");
    expect(html).not.toContain("shortcuts");
    expect(html).toContain("Stop for now");
  });

  it("asks a missed card in other words", () => {
    const html = render([
      item({ type: "prompt", points: ["Leftover cents"] }, true),
    ]);
    expect(html).toContain("What does rounding down fix?");
    expect(html).not.toContain("When do you round down?");
  });

  it("offers pick one as native radios", () => {
    const html = render([
      item({
        type: "pick-one",
        options: [
          { text: "Cents go missing", correct: true, reason: "Right" },
          { text: "Rounding is free", reason: "No" },
        ],
      }),
    ]);
    expect(html).toContain("Pick one</legend>");
    expect(html.match(/type="radio"/g)).toHaveLength(2);
    expect(html).toContain('aria-disabled="true"');
  });

  it("lays out steps to place for ordering", () => {
    const html = render([
      item({ type: "ordering", steps: ["Weigh", "Subtract", "Hand out"] }),
    ]);
    expect(html).toContain("Tap the steps from first to last.");
    expect(html).not.toContain("underlined word");
    expect(html).toContain("Still to place");
    expect(html).toContain("Check order");
  });

  it("lays out boxes and choices for matching", () => {
    const html = render([
      item({
        type: "matching",
        matchHeading: "Cost",
        matchName: "a cost",
        pairs: [
          { item: "Add to a total", match: "O(1)" },
          { item: "Find the largest", match: "O(n)" },
        ],
        extraMatches: ["O(log n)"],
      }),
    ]);
    expect(html).toContain("Tap a box, then the cost that goes in it.");
    expect(html).toContain("Now pick a cost");
    expect(html).toContain("Tap to fill");
    expect(html).toContain("O(log n)");
    expect(html).toContain("Check matches");
  });

  // Every match name in the bundle, so the hints read as English for each
  it.each([
    ["Cost", "a cost", "cost"],
    ["Approach", "an approach", "approach"],
    ["Key", "a key", "key"],
  ])("words the %s hints with its own article", (heading, name, bare) => {
    const html = render([
      item({
        type: "matching",
        matchHeading: heading,
        matchName: name,
        pairs: [
          { item: "One", match: "First" },
          { item: "Two", match: "Second" },
        ],
      }),
    ]);
    expect(html).toContain(`Tap a box, then the ${bare} that goes in it.`);
    expect(html).toContain(`Now pick ${name}`);
  });

  it("shows a free-answer card's lesson and fix after Missed", () => {
    const card = {
      ...common,
      type: "prompt",
      points: ["Leftover cents"],
      misconception: "Rounding cancels out.",
      lesson: { ...lesson, fix: "Round every share down." },
    } as unknown as Card & { type: "prompt" };
    const html = renderToStaticMarkup(
      <PromptCard
        item={item(card)}
        card={card}
        now={new Date(NOW)}
        checked={{
          right: false,
          dontKnow: false,
          encourage: false,
          wait: "1 minute",
        }}
        focusOnOpen={false}
        shortcuts
        saving={false}
        onRate={() => {}}
        onDontKnow={() => {}}
        after={<button type="button">Next card</button>}
      />,
    );
    expect(html).toContain("Round down first");
    expect(html).toContain("You&#x27;ll get another go in 1 minute.");
    expect(html).toContain("Rounding up can add a cent.");
    expect(html).toContain("Next time");
    expect(html).toContain("Round every share down.");
    expect(html).toContain("Next card");
    expect(html).not.toContain("Common mix-up");
    expect(html).not.toContain("Missed</span>");
  });

  it("puts the fix after the explanation and before the mix-up on a miss", () => {
    const card = {
      ...common,
      type: "pick-one",
      misconception: "Rounding cancels out.",
      lesson: { ...lesson, fix: "Round every share down." },
    } as unknown as Card;
    const missed = renderToStaticMarkup(
      <Lesson card={card} missed wait="1 minute" />,
    );
    expect(missed.indexOf("Rounding up can add a cent.")).toBeLessThan(
      missed.indexOf("Next time"),
    );
    expect(missed.indexOf("Next time")).toBeLessThan(
      missed.indexOf("Common mix-up"),
    );
    const right = renderToStaticMarkup(
      <Lesson card={card} missed={false} wait="10 minutes" />,
    );
    expect(right).toContain("You&#x27;ll see this again in 10 minutes.");
    expect(right).not.toContain("Next time");
    // A rating the API turned down scheduled nothing, so there's no time to give
    const refused = renderToStaticMarkup(
      <Lesson card={card} missed wait={null} />,
    );
    expect(refused).toContain("Rounding up can add a cent.");
    expect(refused).not.toContain("another go");
    expect(refused).not.toContain("see this again");
  });

  it("rules a checked answer red when wrong and green when right", () => {
    expect(answerRule(true)).toBe("border border-danger");
    expect(answerRule(false)).toBe("border border-success");
  });

  it("colours Got it green and leaves Not quite in ink", () => {
    const ref = { current: null };
    const right = renderToStaticMarkup(
      <FeedbackHeading right encourage={false} wait={null} focusRef={ref} />,
    );
    expect(right).toMatch(/<h2[^>]*text-success[^>]*>Got it<\/h2>/);
    const missed = renderToStaticMarkup(
      <FeedbackHeading
        right={false}
        encourage={false}
        wait={null}
        focusRef={ref}
      />,
    );
    expect(missed).toContain(">Not quite</h2>");
    expect(missed).not.toContain("text-success");
  });

  it("rules a right pick green and a missed pick red beside a green answer", () => {
    const pick = { text: "Whole cents", reason: "No rounding", correct: true };
    const wrong = { text: "Decimals", reason: "Not exact", correct: false };
    const right = renderToStaticMarkup(
      <PickOneAnswers pick={pick} answer={pick} right />,
    );
    expect(count(right, "border-success")).toBe(1);
    expect(right).not.toContain("border-danger");
    expect(right).toMatch(/text-success[^>]*>Your pick</);
    expect(right).not.toContain("Here's the answer");

    const missed = renderToStaticMarkup(
      <PickOneAnswers pick={wrong} answer={pick} right={false} />,
    );
    expect(count(missed, "border-danger")).toBe(1);
    expect(count(missed, "border-success")).toBe(1);
    expect(missed).toMatch(/text-danger[^>]*>Your pick</);
    expect(missed).toMatch(/text-success[^>]*>Here&#x27;s the answer</);
  });

  it("rules each checked step green in place and red out of place", () => {
    const steps = ["Read", "Plan", "Write"];
    const order = (placed: number[], checked = true) =>
      renderToStaticMarkup(
        <StepOrder
          steps={steps}
          placed={placed}
          checked={checked}
          terms={[]}
          onTerm={() => {}}
        />,
      );
    const right = order([0, 1, 2]);
    expect(count(right, "border-success")).toBe(3);
    expect(right).not.toContain("border-danger");

    const missed = order([0, 2, 1]);
    expect(count(missed, "border-success")).toBe(1);
    expect(count(missed, "border-danger")).toBe(2);
    expect(missed).toContain("Goes 3rd");
    expect(missed).toContain("Goes 2nd");

    const building = order([2, 0], false);
    expect(building).not.toMatch(/border-(success|danger)/);
  });

  it("rules each checked match green when right and red with the answer when not", () => {
    const pairs = [
      { item: "Halve a sorted list", match: "O(log n)" },
      { item: "One pass", match: "O(n)" },
    ];
    const right = renderToStaticMarkup(
      <CheckedMatches pairs={pairs} filled={["O(log n)", "O(n)"]} />,
    );
    expect(count(right, "border-success")).toBe(2);
    expect(right).not.toContain("border-danger");

    const missed = renderToStaticMarkup(
      <CheckedMatches pairs={pairs} filled={["O(n)", "O(n)"]} />,
    );
    expect(count(missed, "border-success")).toBe(1);
    expect(count(missed, "border-danger")).toBe(1);
    expect(missed).toMatch(/text-danger[^>]*>It&#x27;s /);
  });

  it("offers I don't know on every card type before it's answered", () => {
    const cards = [
      { type: "prompt", points: ["Leftover cents"] },
      {
        type: "pick-one",
        options: [{ text: "Cents go missing", correct: true, reason: "Right" }],
      },
      { type: "ordering", steps: ["Weigh", "Subtract"] },
      {
        type: "matching",
        matchHeading: "Cost",
        matchName: "a cost",
        pairs: [{ item: "Add to a total", match: "O(1)" }],
      },
    ];
    for (const card of cards) {
      const html = render([item(card)]);
      expect(html).toMatch(
        /<button type="button"[^>]*>I don&#x27;t know<\/button>/,
      );
    }
  });

  it("saves I don't know as Missed, with the reminder on the first miss only", () => {
    const card = item({ type: "prompt", points: ["Leftover cents"] });
    const first = dontKnowResult(card, new Date(NOW), false);
    expect(first.rating).toBe("again");
    expect(first.checked).toEqual({
      right: false,
      dontKnow: true,
      encourage: true,
      wait: "1 minute",
    });
    expect(dontKnowResult(card, new Date(NOW), true).checked.encourage).toBe(
      false,
    );
  });

  it("heads an I don't know result Here's the answer, in ink", () => {
    const html = renderToStaticMarkup(
      <FeedbackHeading
        right={false}
        dontKnow
        encourage
        wait="1 minute"
        focusRef={{ current: null }}
      />,
    );
    expect(html).toContain(">Here&#x27;s the answer</h2>");
    expect(html).not.toContain("text-success");
    expect(html).toContain("Trying first, then checking the answer");
    expect(html).toContain("You&#x27;ll get another go in 1 minute.");
  });

  const dontKnow = {
    right: false,
    dontKnow: true,
    encourage: false,
    wait: "1 minute",
  };
  const cardProps = {
    focusOnOpen: false,
    checked: dontKnow,
    onCheck: () => {},
    onDontKnow: () => {},
    busy: false,
    after: null,
  };

  it("shows the answer alone in green after I don't know on pick one", () => {
    const card = {
      ...common,
      type: "pick-one",
      options: [
        { text: "Cents go missing", correct: true, reason: "Each one rounds" },
        { text: "Rounding is free", reason: "No" },
      ],
    } as unknown as Card & { type: "pick-one" };
    const html = renderToStaticMarkup(
      <PickOneCard {...cardProps} item={item(card)} card={card} />,
    );
    expect(html).toContain(">Here&#x27;s the answer</h2>");
    expect(count(html, "border-success")).toBe(1);
    expect(html).not.toContain("border-danger");
    expect(html).not.toContain("Your pick");
    expect(html).toContain("Cents go missing");
    expect(html).not.toContain("Rounding is free");
    expect(html).toContain("Round down first");
  });

  it("shows the right order in green after I don't know", () => {
    const card = {
      ...common,
      type: "ordering",
      steps: ["Weigh", "Subtract", "Hand out"],
    } as unknown as Card & { type: "ordering" };
    const html = renderToStaticMarkup(
      <OrderingCard {...cardProps} item={item(card)} card={card} />,
    );
    expect(html).toContain("The right order");
    expect(html).not.toContain("Your order");
    expect(count(html, "border-success")).toBe(3);
    expect(html).not.toContain("border-danger");
    expect(html.indexOf("Weigh")).toBeLessThan(html.indexOf("Subtract"));
    expect(html.indexOf("Subtract")).toBeLessThan(html.indexOf("Hand out"));
    expect(html).toContain("Rounding up can add a cent.");
  });

  it("shows the right matches in green after I don't know", () => {
    const card = {
      ...common,
      type: "matching",
      matchHeading: "Cost",
      matchName: "a cost",
      pairs: [
        { item: "Add to a total", match: "O(1)" },
        { item: "Find the largest", match: "O(n)" },
      ],
    } as unknown as Card & { type: "matching" };
    const html = renderToStaticMarkup(
      <MatchingCard {...cardProps} item={item(card)} card={card} />,
    );
    expect(count(html, "border-success")).toBe(2);
    expect(html).not.toContain("border-danger");
    expect(html).not.toContain("It&#x27;s");
    expect(html).toContain("Rounding up can add a cent.");
  });

  it("shows the key points, mix-up, and lesson after I don't know on a free answer", () => {
    const card = {
      ...common,
      type: "prompt",
      points: ["Each share loses a fraction"],
      misconception: "Rounding cancels out.",
      lesson: { ...lesson, fix: "Round every share down." },
    } as unknown as Card & { type: "prompt" };
    const html = renderToStaticMarkup(
      <PromptCard
        item={item(card)}
        card={card}
        now={new Date(NOW)}
        checked={dontKnow}
        focusOnOpen={false}
        shortcuts
        saving={false}
        onRate={() => {}}
        onDontKnow={() => {}}
        after={null}
      />,
    );
    const order = [
      "Here&#x27;s the answer",
      "Key points",
      "Each share loses a fraction",
      "Common mix-up",
      "Round down first",
      "You&#x27;ll get another go in 1 minute.",
      "Next time",
    ].map((text) => html.indexOf(text));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(count(html, "1 minute")).toBe(1);
    expect(html).not.toContain("How did that go?");
  });

  it("offers Undo after I don't know, which saved Missed", () => {
    const html = renderToStaticMarkup(
      <UndoBar
        line={{
          kind: "offer",
          id: "r1",
          rating: "again",
          at: 0,
          busy: false,
          offline: false,
        }}
        onUndo={() => {}}
      />,
    );
    expect(html).toContain("Last card saved as Missed.");
    expect(html).toContain('aria-label="Undo the Missed rating"');
  });

  it("shows only the explanation under a missed order or match", () => {
    const card = { ...common, type: "ordering" } as unknown as Card;
    const html = renderToStaticMarkup(<Explanation card={card} />);
    expect(html).toContain("Rounding up can add a cent.");
    expect(html).not.toContain("Round down first");
  });

  it("offers Undo with the rating it would undo", () => {
    const html = renderToStaticMarkup(
      <UndoBar
        line={{
          kind: "offer",
          id: "r1",
          rating: "good",
          at: 0,
          busy: false,
          offline: false,
        }}
        onUndo={() => {}}
      />,
    );
    expect(html).toContain("Last card saved as Good.");
    expect(html).toContain('aria-label="Undo the Good rating"');
    expect(html).toContain(">Undo</button>");
    expect(html).toContain('aria-disabled="false"');
  });

  it("keeps Undo to try again when it didn't arrive, and marks it busy while sending", () => {
    const html = renderToStaticMarkup(
      <UndoBar
        line={{
          kind: "offer",
          id: "r1",
          rating: "again",
          at: 0,
          busy: true,
          offline: true,
        }}
        onUndo={() => {}}
      />,
    );
    expect(html).toContain(
      "Undo didn&#x27;t reach us. Check your connection, then try again.",
    );
    expect(html).toContain("text-danger");
    expect(html).toContain('aria-label="Undo the Missed rating"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('aria-disabled="true"');
  });

  it("holds Undo while a rating saves or after it failed to", () => {
    const html = renderToStaticMarkup(
      <UndoBar
        line={{
          kind: "offer",
          id: "r1",
          rating: "good",
          at: 0,
          busy: false,
          offline: false,
        }}
        locked
        onUndo={() => {}}
      />,
    );
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('aria-busy="true"');
  });

  const offer = (busy: boolean) =>
    ({
      kind: "offer",
      id: "r1",
      rating: "good",
      at: 0,
      busy,
      offline: false,
    }) as const;
  const review = {
    id: "r2",
    card: item({ type: "prompt", points: ["Leftover cents"] }).session,
    rating: "good",
    answeredAt: new Date(NOW),
    durationMs: 1000,
  } as const;

  it.each([
    ["nothing is out", { state: "idle" }, offer(false), false],
    ["a rating saves", { state: "saving" }, null, true],
    [
      "a rating failed to save",
      { state: "failed", review, refused: false },
      null,
      true,
    ],
    [
      "a rating was refused",
      { state: "failed", review, refused: true },
      null,
      true,
    ],
    ["an Undo is out", { state: "idle" }, offer(true), true],
  ] as const)("holds ratings when %s", (_, saving, line, held) => {
    expect(ratingsWait(saving, line)).toBe(held);
  });

  it("drops Undo once the rating is kept", () => {
    const html = renderToStaticMarkup(
      <UndoBar
        line={{ kind: "kept", text: "Undo has run out.", at: 0 }}
        onUndo={() => {}}
      />,
    );
    expect(html).toContain("Undo has run out.");
    expect(html).not.toContain("<button");
  });

  it("shows no Undo line on the first card", () => {
    const html = render([item({ type: "prompt", points: ["Leftover cents"] })]);
    expect(html).not.toContain("Last card saved as");
  });

  it.each(ATTACKS)("card text of %j renders as text", (attack) => {
    const html = render([
      item({
        type: "matching",
        prompt: attack,
        matchHeading: "Cost",
        matchName: "a cost",
        pairs: [
          { item: attack, match: "O(1)" },
          { item: "Other", match: attack },
        ],
      }),
    ]);
    expect(html).not.toMatch(/<(script|img|svg|iframe)\b/i);
    expect(html).not.toMatch(/\son\w+=/i);
    expect(html).not.toMatch(/href="(?!#|https:\/\/|\/)/);
    if (!/[<>&"']/.test(attack)) expect(html).toContain(escapeHtml(attack));
  });
});
