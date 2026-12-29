import type { ProgressCounts } from "@meritory/contracts";
import {
  RESET_CAP_HINT,
  RESET_FAILED,
  resetDone,
} from "@meritory/recall-client";
import { ATTACKS, escapeHtml } from "@meritory/security-testing";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { resetOptions } from "@/lib/reset-progress";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => {}, refresh: () => {} }),
}));

const { ResetForm, ResetProgressCard, ResetQuestion } = await import(
  "./reset-progress-card.tsx"
);

const NONE: ProgressCounts = { cards: 0, attempts: 0, mistakes: 0, marks: 0 };
const DSA: ProgressCounts = { cards: 84, attempts: 12, mistakes: 5, marks: 46 };
const ALL: ProgressCounts = {
  cards: 210,
  attempts: 31,
  mistakes: 0,
  marks: 118,
};
const NAME = "Data structures and algorithms";
const TRACKS = [{ id: "dsa", name: NAME }];
const COUNTS = { tracks: [{ trackId: "dsa", counts: DSA }], everything: ALL };

const [dsa, everything] = resetOptions(COUNTS, TRACKS);
if (!dsa || !everything) throw new Error("Both options should be there");

const html = (node: React.ReactNode) =>
  renderToStaticMarkup(node).replaceAll("<!-- -->", "");

const text = (value: string) => escapeHtml(value);

const card = (over: Partial<ComponentProps<typeof ResetProgressCard>> = {}) =>
  html(
    <ResetProgressCard
      account={{ id: "1", owner: false, signInWith: null }}
      tracks={TRACKS}
      initial={COUNTS}
      confirmed={false}
      {...over}
    />,
  );

const form = (over: Partial<ComponentProps<typeof ResetForm>> = {}) =>
  html(
    <ResetForm
      failed={false}
      options={[dsa, everything]}
      pick=""
      notPicked={false}
      notice={null}
      pending={false}
      online
      onPick={() => {}}
      onSubmit={() => {}}
      {...over}
    />,
  );

const question = (over: Partial<ComponentProps<typeof ResetQuestion>> = {}) =>
  html(
    <ResetQuestion
      textId="what-goes"
      option={dsa}
      owner={false}
      online
      onKeep={() => {}}
      onReset={() => {}}
      {...over}
    />,
  );

const BUTTON = /<button[^>]*type="submit"[^>]*>/;

describe("The Reset progress card", () => {
  it("offers the placeholder, each started track, then Everything", () => {
    const page = card();
    expect(page).toContain(
      "Start again in one track, or in all of them. This clears your recall history, exercise answers, mistakes, and marks for good.",
    );
    expect(page).toContain(">What to reset</label>");
    const labels = [...page.matchAll(/<option[^>]*>([^<]*)</g)].map(
      ([, label]) => label,
    );
    expect(labels).toEqual(["Choose a track", NAME, "Everything"]);
    expect(page).toContain(text(RESET_CAP_HINT));
    // The question renders only once it's asked
    expect(page).not.toContain("Reset this track");
  });

  it("has no field and no button with nothing to reset", () => {
    const page = card({ initial: { tracks: [], everything: NONE } });
    expect(page).toContain(">Start again in one track, or in all of them.</p>");
    expect(page).toContain(
      text("You haven't started a track yet, so there's nothing to reset."),
    );
    expect(page).not.toMatch(/<select|<button/);
  });

  it("says so when the counts didn't load, with no reset possible", () => {
    const page = card({ initial: null });
    expect(page).toContain(
      text(
        "Your progress didn't load, so nothing can be reset right now. Reload to try again.",
      ),
    );
    expect(page).not.toContain("started a track yet");
    expect(page).not.toMatch(/<select|<button/);
  });

  it("puts a press with nothing picked on the field, tied to it", () => {
    const page = form({ notPicked: true });
    const [, id] = /<p id="([^"]+-error)" role="alert"/.exec(page) ?? [];
    expect(id).toBeTruthy();
    expect(page).toMatch(/<select[^>]*aria-invalid="true"/);
    expect(page).toContain(`aria-describedby="${id} `);
    expect(page).toContain(">Pick a track, or Everything.</p>");
    expect(page).toContain('data-invalid=""');
    expect(form()).not.toContain("aria-invalid");
  });

  it("says a reset is done, also when nothing is left to pick", () => {
    const notice = { tone: "success", text: resetDone(dsa.target) } as const;
    const line = `${NAME} is reset. Start a chapter whenever you're ready.`;
    expect(form({ notice })).toContain(`${text(line)}</p>`);
    const empty = form({ notice, options: [] });
    expect(empty).toContain(`role="status"`);
    expect(empty).toContain(text(line));
    expect(empty).not.toContain("started a track yet");
  });

  it("keeps the pick after a failure, and announces it", () => {
    const page = form({
      pick: "dsa",
      notice: { tone: "danger", text: RESET_FAILED },
    });
    expect(page).toContain(`<option value="dsa" selected="">${NAME}</option>`);
    expect(page).toMatch(
      /<p role="alert" class="text-small text-danger">Nothing was reset/,
    );
  });

  it("keeps the field usable offline, with the button off", () => {
    const page = form({ online: false, pick: "dsa" });
    expect(page).toContain(text("You're offline. A reset needs a connection."));
    expect(page).toMatch(/<select(?![^>]*disabled)[^>]*>/);
    expect(BUTTON.exec(page)?.[0]).toContain(' disabled=""');
    expect(BUTTON.exec(form())?.[0]).not.toContain(' disabled=""');
  });

  it("escapes a track's title everywhere it shows", () => {
    for (const attack of ATTACKS) {
      const [option] = resetOptions(COUNTS, [{ id: "dsa", name: attack }]);
      if (!option) throw new Error("The track should be there");
      expect(card({ tracks: [{ id: "dsa", name: attack }] })).toContain(
        `<option value="dsa">${escapeHtml(attack)}</option>`,
      );
      const notice = {
        tone: "success",
        text: resetDone(option.target),
      } as const;
      expect(form({ notice })).toContain(`${escapeHtml(attack)} is reset.`);
    }
  });
});

describe("The question before a reset", () => {
  it("counts what goes, and says what stays", () => {
    const page = question();
    expect(page).toContain("This clears for good:");
    const rows = [
      ...page.matchAll(/<dt>([^<]*)<\/dt><dd[^>]*>(\d+)<\/dd>/g),
    ].map(([, label, count]) => [label, Number(count)]);
    expect(rows).toEqual([
      ["Recall cards, with their reviews", 84],
      ["Exercise attempts, with your answers", 12],
      ["Mistakes", 5],
      ["Marks", 46],
    ]);
    expect(page).toContain(
      "Days on record that came only from this track go too. Your stamps, rank, settings, saved jobs, and other tracks stay.",
    );
    expect(page).toContain(text("This can't be undone."));
    expect(page).toContain(">Download your data first</button>");
    expect(page).toContain(">Keep my progress</button>");
    expect(page).toContain(">Reset this track</button>");
    expect(page).toContain(text('Type "reset" to confirm'));
  });

  it("asks for a longer word for everything, and leaves out a kind with none", () => {
    const page = question({ option: everything });
    expect(page).toContain("This clears for good, in every track:");
    expect(page).toContain(text('Type "reset everything" to confirm'));
    expect(page).toContain(">Reset everything</button>");
    expect(page).not.toContain("<dt>Mistakes</dt>");
  });

  it("starts with an empty field and a button that can be pressed", () => {
    const page = question();
    expect(page).toMatch(/<input[^>]*id="reset-word"[^>]*value=""/);
    expect(BUTTON.exec(page)?.[0]).not.toMatch(/disabled=/);
  });

  it("asks the owner once, with the same list and nothing to type", () => {
    const page = question({ owner: true });
    expect(page).toContain("<dt>Mistakes</dt>");
    expect(page).toContain(">Reset this track</button>");
    expect(page).not.toContain("<input");
    expect(page).not.toContain("to confirm");
  });

  it("waits for a connection", () => {
    const page = question({ online: false });
    expect(page).toContain(text("You're offline. A reset needs a connection."));
    expect(BUTTON.exec(page)?.[0]).toContain('aria-disabled="true"');
  });
});
