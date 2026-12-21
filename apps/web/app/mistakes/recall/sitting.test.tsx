import { ATTACKS, escapeHtml } from "@meritory/security-testing";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { type RecallItem, startSitting } from "@/lib/mistakes";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => {} }),
}));

const { Done, MistakeSitting } = await import("./sitting.tsx");
const {
  keyAction,
  LineAndLesson,
  MistakeCard,
  NotSaved,
  Question,
  Ratings,
  TypedAnswer,
} = await import("./mistake-card.tsx");

function item(change: Partial<RecallItem> = {}): RecallItem {
  return {
    id: "m1",
    step: "recall-2",
    title: "Share the bill",
    missed: "Missed December 1. Main cause: Bug in the code",
    problem: "Split **one** bill.",
    line: "Hand out the spare cents at the end.",
    lesson: {
      title: "Whole cents come first",
      explanation: "Everyone gets whole cents, then the rest is shared.",
    },
    chapter: {
      title: "Arrays and hashing",
      href: "/tracks/dsa/chapters/arrays",
    },
    ...change,
  };
}

const card = (misses: number, last = false) => {
  const [turn] = startSitting([item()]).turns;
  if (!turn) throw new Error("no turn");
  return renderToStaticMarkup(
    <MistakeCard
      turn={{ ...turn, misses }}
      last={last}
      encourage
      focusOnOpen={false}
      onDone={() => {}}
    />,
  );
};

describe("a mistake recall", () => {
  it("asks for the line without giving any of it away", () => {
    const html = renderToStaticMarkup(
      <MistakeSitting items={[item(), item({ id: "m2" })]} />,
    );
    expect(html).toContain("1 of 2");
    expect(html).toContain("What did you want to remember from");
    expect(html).toContain("Missed December 1. Main cause: Bug in the code");
    expect(html).toContain("I don&#x27;t know");
    expect(html).toContain("Show my line");
    expect(html).not.toContain("Hand out the spare cents");
    expect(html).not.toContain("Whole cents");
  });

  it("keeps the shortcuts off the card, since Settings explains them", () => {
    const html = card(0);
    expect(html).not.toContain("You can also press");
    expect(html).not.toContain("shortcuts");
  });

  it("keeps the problem closed until it's asked for", () => {
    const html = card(0);
    const id = /aria-expanded="false" aria-controls="([^"]+)"/.exec(html)?.[1];
    expect(html).toMatch(new RegExp(`<div id="${id}" hidden=""`, "u"));
    expect(html).toContain("Show the problem");
  });

  it("says when a mistake is back after a miss", () => {
    const back = "You missed this one earlier. Here&#x27;s another go.";
    expect(card(0)).not.toContain(back);
    expect(card(1)).toContain(back);
  });

  it("shows the line with its lesson, and says the chapter opens in a new tab", () => {
    const html = renderToStaticMarkup(<LineAndLesson item={item()} />);
    expect(html).toContain("Your line to remember");
    expect(html).toContain("Hand out the spare cents at the end.");
    expect(html).toContain("Whole cents come first");
    expect(html).toMatch(
      /<a (?=[^>]*target="_blank")(?=[^>]*rel="noopener")[^>]*href="\/tracks\/dsa\/chapters\/arrays"[^>]*>Read Arrays and hashing in a new tab<\/a>/,
    );
  });

  it("still works without a line or a lesson", () => {
    const html = renderToStaticMarkup(
      <LineAndLesson item={item({ line: null, lesson: null })} />,
    );
    expect(html).toContain("You didn&#x27;t write one for this problem.");
    expect(html).toContain("Read Arrays and hashing in a new tab");
  });

  it("offers two ratings with when each brings it back", () => {
    const html = renderToStaticMarkup(
      <Ratings step="recall-2" picked={null} busy={false} onRate={() => {}} />,
    );
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(html).toMatch(/Missed<\/span><span[^>]*>today/);
    expect(html).toMatch(/Got it<\/span><span[^>]*>4 d/);
    expect(html).not.toContain('aria-disabled="');
  });

  it("locks the ratings without dropping focus while one saves or didn't save", () => {
    for (const props of [
      { busy: true, picked: null },
      { busy: false, picked: "got-it" },
    ] as const) {
      const html = renderToStaticMarkup(
        <Ratings step="recall-1" {...props} onRate={() => {}} />,
      );
      expect(html.match(/aria-disabled="true"/g)).toHaveLength(2);
      expect(html).not.toMatch(/ disabled/);
    }
  });

  it("says which answer didn't save and offers another try", () => {
    const html = renderToStaticMarkup(
      <NotSaved rating="got-it" onSaveAgain={() => {}} />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain("The connection dropped before Got it reached us.");
    expect(html).toContain("Save again");
  });
});

describe("the keys on a mistake recall", () => {
  it("shows the line with Space, then rates with 1 and 2", () => {
    expect(keyAction("question", " ")).toBe("show");
    expect(keyAction("answer", "1")).toBe("missed");
    expect(keyAction("answer", "2")).toBe("got-it");
  });

  it("does nothing with any other key, or on the wrong side", () => {
    expect(keyAction("question", "1")).toBeNull();
    for (const key of [" ", "0", "3", "a", "Enter"]) {
      expect(keyAction("answer", key), key).toBeNull();
    }
    for (const key of [" ", "1", "2"]) {
      expect(keyAction("dont-know", key), key).toBeNull();
    }
  });
});

describe("the end of a sitting", () => {
  it("lists what's next for each mistake", () => {
    const html = renderToStaticMarkup(
      <Done
        done={[
          {
            id: "m1",
            title: "Share the bill",
            next: { step: "check", dueOn: "2026-12-08" },
          },
          { id: "m2", title: "A split trip", next: null },
        ]}
        notice={null}
      />,
    );
    expect(html).toContain("That&#x27;s 2 mistakes recalled");
    expect(html).toContain("Transfer check is on Tuesday, December 8.");
    expect(html).toContain("Finished.");
    expect(html).toMatch(/href="\/mistakes"[^>]*>Back to Mistakes/);
  });

  it("explains itself when every answer was already given elsewhere", () => {
    const html = renderToStaticMarkup(<Done done={[]} notice="Already done" />);
    expect(html).toContain("Nothing left to recall");
    expect(html).toContain("Already done");
  });
});

describe("text the learner wrote", () => {
  const plain = (html: string, attack: string) => {
    expect(html).toContain(escapeHtml(attack));
    expect(html).not.toMatch(/<(script|img|svg|style|iframe)/i);
    expect(html).not.toMatch(/href="(javascript|data):/i);
  };

  it.each(ATTACKS)("the line %j shows as plain text", (attack) => {
    plain(
      renderToStaticMarkup(<LineAndLesson item={item({ line: attack })} />),
      attack,
    );
  });

  it("shows Markdown in the line as it was typed", () => {
    const html = renderToStaticMarkup(
      <LineAndLesson item={item({ line: "**Bold** [x](https://a.test)" })} />,
    );
    expect(html).toContain("**Bold** [x](https://a.test)");
  });

  it.each(ATTACKS)("the typed answer %j shows as plain text", (attack) => {
    plain(renderToStaticMarkup(<TypedAnswer text={attack} />), attack);
  });

  it.each(ATTACKS)("a problem titled %j shows as plain text", (attack) => {
    plain(
      renderToStaticMarkup(<Question item={item({ title: attack })} />),
      attack,
    );
  });
});
