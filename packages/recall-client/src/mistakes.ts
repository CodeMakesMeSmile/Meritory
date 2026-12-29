import type {
  ContentResponse,
  Mistake,
  MistakeRecallBody,
  MistakeRecallResponse,
  MistakeStep,
  PracticeCause,
} from "@meritory/contracts";
import {
  type Chapter,
  findChapter,
  type Track,
  trackLabel,
} from "./content.ts";
import { plural } from "./home.ts";

/** "A", "A and B", or "A, B, and C" */
export function listed(names: readonly string[]): string {
  if (names.length < 3) return names.join(" and ");
  return `${names.slice(0, -1).join(", ")}, and ${names.at(-1)}`;
}

/** A day such as 2026-12-01 as "December 1", with the year when it isn't this one */
export function dayText(day: string, thisYear: string): string {
  const [year = "", month = "1", date = "1"] = day.split("-");
  const time = new Date(
    Date.UTC(Number(year), Number(month) - 1, Number(date)),
  );
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    ...(year === thisYear ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(time);
}

/** A day such as 2026-12-03 as "Thursday, December 3" */
export function checkDay(day: string) {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date(Date.UTC(year, month - 1, date)));
}

export const CAUSES: readonly { value: PracticeCause; label: string }[] = [
  { value: "unknown-approach", label: "Didn't know the approach" },
  { value: "wrong-invariant", label: "Wrong invariant" },
  { value: "code-bug", label: "Bug in the code" },
  { value: "missed-edge-case", label: "Missed an edge case" },
  { value: "unsure-language", label: "Unsure of the language" },
  { value: "cant-explain", label: "Couldn't explain it" },
  { value: "out-of-time", label: "Ran out of time" },
  { value: "froze", label: "Knew it but froze" },
];

/** Where each app opens an exercise, a chapter, and Recall */
export interface MistakePaths {
  exercise(trackId: string, chapterId: string, exerciseId: string): string;
  chapter(trackId: string, chapterId: string): string;
  recall: string;
}

/** Days from finishing the step before, the same numbers the API schedules with */
export const DAYS_AFTER = { "recall-2": 2, check: 4 } as const;

const STEPS: readonly MistakeStep[] = ["recall-1", "recall-2", "check"];

const STEP_NAMES: Record<MistakeStep, string> = {
  "recall-1": "Recall 1",
  "recall-2": "Recall 2",
  check: "Transfer check",
};

/** The columns after the mistake's name, in order */
export const STEP_COLUMNS = STEPS.map((step) => STEP_NAMES[step]);

/** "5 open, 3 due today" */
export function openLine(mistakes: readonly Mistake[]): string {
  const due = mistakes.filter((mistake) => mistake.due).length;
  return `${mistakes.length} open, ${due === 0 ? "nothing" : due} due today`;
}

/** The button that starts a sitting, such as "Recall 2 mistakes" */
export const recallButton = (count: number) =>
  `Recall ${plural(count, "mistake")}`;

/** Whether Recall asks it, which it does for a card until a missed check gives it a line */
const inRecall = (mistake: Mistake) => mistake.lineFor === null;

/** The mistakes a recall sitting asks about today */
export function recallsDue(mistakes: readonly Mistake[]): Mistake[] {
  return mistakes.filter(
    (mistake) => mistake.due && mistake.step !== "check" && !inRecall(mistake),
  );
}

/** Titles Home names before it counts the rest */
const NAMED = 3;

/** "Share the bill and A split trip", or 3 titles and how many more */
export function mistakeNames(mistakes: readonly Mistake[]): string {
  const titles = mistakes.map(({ title }) => title);
  const more = titles.length - NAMED;
  return listed(
    more > 0 ? [...titles.slice(0, NAMED), `${more} more`] : titles,
  );
}

/** "Missed December 1. Main cause: Bug in the code" */
function missedLine(
  { missedOn, cause }: Mistake,
  thisYear: string,
  what = "Missed",
): string {
  const label = CAUSES.find(({ value }) => value === cause)?.label;
  const missed = `${what} ${dayText(missedOn, thisYear)}`;
  return label ? `${missed}. Main cause: ${label}` : missed;
}

export interface StepView {
  name: string;
  state: "done" | "due" | "dated" | "later";
  text: string;
  /** The same thing in full, for a screen reader that reads one cell at a time */
  spoken: string;
  /** Where the step is done, when it's done somewhere else */
  link?: { text: string; href: string };
}

const same = (text: string) => ({ text, spoken: text });

function stepView(
  mistake: Mistake,
  step: MistakeStep,
  thisYear: string,
  recallPath: string,
): StepView {
  const name = STEP_NAMES[step];
  const card = inRecall(mistake) && step !== "check";
  if (step === mistake.step) {
    if (!mistake.due) {
      return {
        name,
        state: "dated",
        ...same(dayText(mistake.dueOn, thisYear)),
      };
    }
    const due = {
      name,
      state: "due",
      text: "DUE",
      spoken: "Due today",
    } as const;
    return card
      ? { ...due, link: { text: "Open Recall", href: recallPath } }
      : due;
  }
  const doneOn =
    step === "recall-1"
      ? mistake.recall1On
      : step === "recall-2"
        ? mistake.recall2On
        : null;
  if (doneOn) {
    const text = `Done ${dayText(doneOn, thisYear)}`;
    return { name, state: "done", ...same(text) };
  }
  // A card's next recall is whenever Recall next asks it, on a later day
  if (card) {
    return {
      name,
      state: "later",
      text: "Its next day in Recall",
      spoken: "Its next day in Recall after Recall 1",
    };
  }
  // Dated from the day the step before is done, so there's no date to show yet
  const days = DAYS_AFTER[step === "check" ? "check" : "recall-2"];
  const before = STEP_NAMES[step === "check" ? "recall-2" : "recall-1"];
  return {
    name,
    state: "later",
    text: `${days} days later`,
    spoken: `${days} days after ${before}`,
  };
}

export interface MistakeRow {
  id: string;
  title: string;
  track: string;
  missed: string;
  steps: StepView[];
  /** The exercise to start, once the transfer check is due */
  check: { title: string; href: string } | null;
}

/** A row for each mistake, in the API's order */
export function mistakeRows(
  mistakes: readonly Mistake[],
  tracks: readonly Pick<Track, "id" | "title">[],
  thisYear: string,
  paths: Pick<MistakePaths, "exercise" | "recall">,
): MistakeRow[] {
  return mistakes.flatMap((mistake) => {
    const track = tracks.find(({ id }) => id === mistake.trackId);
    if (!track) return [];
    const { check, lineFor } = mistake;
    // A missed check brings its own cause and line, from another exercise
    const fromCheck =
      lineFor !== null && lineFor.exerciseId !== mistake.exerciseId;
    return [
      {
        id: mistake.id,
        title: mistake.title,
        track: trackLabel(track),
        missed: inRecall(mistake)
          ? "Card missed on 3 different days"
          : missedLine(
              mistake,
              thisYear,
              fromCheck ? "Transfer check missed" : "Missed",
            ),
        steps: STEPS.map((step) =>
          stepView(mistake, step, thisYear, paths.recall),
        ),
        check: check && {
          title: check.title,
          href: paths.exercise(
            check.trackId,
            check.chapterId,
            check.exerciseId,
          ),
        },
      },
    ];
  });
}

type Lesson = Chapter["cards"][number]["lesson"];
type Exercise = Chapter["exercises"][number];

/** The lesson behind a miss: why the exercise's main skill works, or another of its cards */
export function matchingLesson(
  chapter: Chapter,
  exercise: Pick<Exercise, "skills">,
): Lesson | null {
  const [main] = exercise.skills;
  const card =
    chapter.cards.find(({ skill, asks }) => skill === main && asks === "why") ??
    chapter.cards.find(({ skill }) => exercise.skills.includes(skill));
  return card?.lesson ?? null;
}

type RecallStep = MistakeRecallBody["step"];
export type MistakeRating = MistakeRecallBody["rating"];
type NextStep = MistakeRecallResponse["next"];

/** One mistake to recall, with only what its card shows */
export interface RecallItem {
  id: string;
  step: RecallStep;
  /** The exercise the line was written for */
  title: string;
  missed: string;
  problem: string;
  line: string | null;
  lesson: Pick<Lesson, "title" | "explanation"> | null;
  chapter: { title: string; href: string };
}

/** Today's recalls, leaving out any whose exercise the bundle no longer has */
export function recallItems(
  content: ContentResponse,
  mistakes: readonly Mistake[],
  thisYear: string,
  chapterPath: MistakePaths["chapter"],
): RecallItem[] {
  return recallsDue(mistakes).flatMap((mistake) => {
    const { id, step, line, lineFor } = mistake;
    if (!lineFor) return [];
    const found = findChapter(content, lineFor.trackId, lineFor.chapterId);
    const exercise = found?.chapter.exercises.find(
      ({ id }) => id === lineFor.exerciseId,
    );
    if (!found || !exercise || step === "check") return [];
    const { chapter, track } = found;
    const lesson = matchingLesson(chapter, exercise);
    return [
      {
        id,
        step,
        title: exercise.title,
        missed: missedLine(mistake, thisYear),
        problem: exercise.statement,
        line,
        lesson: lesson && {
          title: lesson.title,
          explanation: lesson.explanation,
        },
        chapter: {
          title: chapter.title,
          href: chapterPath(track.id, chapter.id),
        },
      },
    ];
  });
}

export const MISTAKE_RATINGS: readonly MistakeRating[] = ["missed", "got-it"];

export const MISTAKE_RATING_LABELS: Record<MistakeRating, string> = {
  missed: "Missed",
  "got-it": "Got it",
};

/** When a mistake comes back after each rating, such as "today" or "4 d" */
export function ratingWait(step: RecallStep, rating: MistakeRating): string {
  if (rating === "missed") return "today";
  return `${DAYS_AFTER[step === "recall-1" ? "recall-2" : "check"]} d`;
}

export interface Turn {
  item: RecallItem;
  /** Times it was missed in this sitting */
  misses: number;
}

export interface RecalledMistake {
  id: string;
  title: string;
  next: NextStep;
}

/** What's still to recall, the current one first, and what's been recalled */
export interface MistakeSitting {
  turns: readonly Turn[];
  done: readonly RecalledMistake[];
}

export function startSitting(items: readonly RecallItem[]): MistakeSitting {
  return { turns: items.map((item) => ({ item, misses: 0 })), done: [] };
}

/** A miss goes to the back until it's right, so the total never grows */
export function afterRating(
  { turns, done }: MistakeSitting,
  rating: MistakeRating,
  next: NextStep,
): MistakeSitting {
  const [turn, ...rest] = turns;
  if (!turn) return { turns, done };
  if (rating === "missed") {
    return { turns: [...rest, { ...turn, misses: turn.misses + 1 }], done };
  }
  const { id, title } = turn.item;
  return { turns: rest, done: [...done, { id, title, next }] };
}

/** Leaves out the current one, when its answer can't be saved */
export function withoutCurrent({ turns, done }: MistakeSitting) {
  return { turns: turns.slice(1), done };
}

// Copied so the apps don't bundle the schema library. A test keeps them equal.
export const MISTAKE_NOT_DUE = "mistake_not_due";
export const MISTAKE_GONE = "mistake_gone";

/** Why an answer was turned down for good, once the sitting has moved past it */
export function refusedText(title: string, code: string | undefined): string {
  if (code === MISTAKE_GONE) {
    return `"${title}" was cleared since you opened this page, so this answer wasn't saved.`;
  }
  return code === MISTAKE_NOT_DUE
    ? `"${title}" was already recalled in another tab or on another device, so this answer wasn't needed.`
    : `Your answer for "${title}" couldn't be saved, so it's still on your Mistakes page.`;
}

/** The end screen's heading */
export function doneHeading(count: number): string {
  return count === 0
    ? "Nothing left to recall"
    : `That's ${plural(count, "mistake")} recalled`;
}

/** What's next for a recalled mistake, and the day it's on */
export function nextLine(next: NextStep): string {
  return next
    ? `${STEP_NAMES[next.step]} is on ${checkDay(next.dueOn)}.`
    : "Finished. You've solved every exercise that could check it.";
}
