"use client";

import type { MistakeRecallResponse } from "@meritory/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Button, linkClass } from "@/components/button";
import { Markdown } from "@/components/markdown";
import { shortcutsOn } from "@/lib/device-storage";
import {
  MISTAKE_RATING_LABELS,
  MISTAKE_RATINGS,
  type RecallItem,
  type RecallRating,
  ratingWait,
  type Turn,
} from "@/lib/mistakes";
import { saveMistakeRecall } from "@/lib/recall-api";
import {
  CardActions,
  CardBox,
  FeedbackHeading,
  hasFinePointer,
  keyIsTaken,
  useFocusOn,
} from "../../recall/parts";

/** How an answer ended: saved, or turned down so trying again can't help */
export type Outcome =
  | {
      kind: "saved";
      rating: RecallRating;
      next: MistakeRecallResponse["next"];
    }
  | { kind: "refused"; code: string | undefined };

type Phase = "question" | "answer" | "dont-know";

interface Answer {
  /** Made once per answer, so Save again can't count it twice */
  id: string;
  rating: RecallRating;
}

type Saving =
  | { state: "idle" }
  | { state: "saving"; answer: Answer }
  | { state: "failed"; answer: Answer }
  | { state: "settled"; outcome: Outcome };

/** What a key does on each side of the card, or nothing */
export function keyAction(
  phase: Phase,
  key: string,
): "show" | RecallRating | null {
  if (phase === "question") return key === " " ? "show" : null;
  if (phase === "answer") return MISTAKE_RATINGS[Number(key) - 1] ?? null;
  return null;
}

type HeadingRef = RefObject<HTMLHeadingElement | null>;

export function Question({
  item,
  answered = false,
  focusRef,
}: {
  item: RecallItem;
  answered?: boolean;
  focusRef?: HeadingRef;
}) {
  return (
    <h2
      ref={focusRef}
      tabIndex={-1}
      className={`${answered ? "text-body font-semibold" : "text-prompt"} text-balance wrap-break-word focus:outline-none`}
    >
      What did you want to remember from "{item.title}"?
    </h2>
  );
}

/** The learner's own line, then why it works and where to read more */
export function LineAndLesson({
  item: { line, lesson, chapter },
  focusRef,
}: {
  item: RecallItem;
  focusRef?: HeadingRef;
}) {
  return (
    <>
      <div className="flex flex-col gap-2">
        <h3 ref={focusRef} tabIndex={-1} className="text-h3 focus:outline-none">
          Your line to remember
        </h3>
        <p className="wrap-break-word">
          {line ?? "You didn't write one for this problem."}
        </p>
      </div>
      <div className="flex flex-col gap-2">
        {lesson && (
          <>
            <h3 className="text-h3">{lesson.title}</h3>
            <Markdown text={lesson.explanation} />
          </>
        )}
        <Link
          href={chapter.href}
          target="_blank"
          rel="noopener"
          className={`${linkClass} flex min-h-control items-center self-start`}
        >
          Read {chapter.title} in a new tab
        </Link>
      </div>
    </>
  );
}

export function TypedAnswer({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-1 bg-sunken p-3">
      <h3 className="text-small font-semibold text-secondary">Your answer</h3>
      <p className="whitespace-pre-wrap wrap-break-word text-small">
        {text.trim() ||
          "Nothing typed. Compare what you thought with your line."}
      </p>
    </div>
  );
}

export function Ratings({
  step,
  picked,
  busy,
  onRate,
}: {
  step: RecallItem["step"];
  /** The rating that didn't save, which stays filled until it does */
  picked: RecallRating | null;
  busy: boolean;
  onRate: (rating: RecallRating) => void;
}) {
  const legendId = useId();
  return (
    <fieldset aria-labelledby={legendId} aria-busy={busy || undefined}>
      <legend id={legendId} className="mb-5 text-small text-secondary">
        How did that go? Partly right counts as Missed.
      </legend>
      <div className="grid grid-cols-2 gap-2">
        {MISTAKE_RATINGS.map((rating) => {
          const filled = rating === picked;
          return (
            // Not disabled while saving, which would drop keyboard focus
            <button
              key={rating}
              type="button"
              aria-disabled={busy || picked !== null || undefined}
              onClick={() => onRate(rating)}
              className={`focus-ring flex min-h-16 flex-col items-center justify-center gap-1 border border-accent py-2 aria-disabled:cursor-default ${
                filled ? "bg-accent text-on-accent" : "bg-card"
              }`}
            >
              <span className="text-body font-semibold">
                {MISTAKE_RATING_LABELS[rating]}
              </span>
              <span
                className={`font-mono text-small ${filled ? "" : "text-secondary"}`}
              >
                {ratingWait(step, rating)}
              </span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

export function NotSaved({
  rating,
  onSaveAgain,
}: {
  rating: RecallRating;
  onSaveAgain: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  // It can open below the fold, so it scrolls in with Save again.
  // Newer browsers answer with a promise, which an effect must not return.
  useEffect(() => {
    box.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <div ref={box} className="flex flex-col gap-5">
      <div
        role="alert"
        className="flex flex-col gap-1 border border-danger bg-card p-3 text-small"
      >
        <h2 className="font-semibold text-danger">That answer didn't save</h2>
        <p>
          The connection dropped before {MISTAKE_RATING_LABELS[rating]} reached
          us. Your answer is still here.
        </p>
      </div>
      <Button type="button" onClick={onSaveAgain} className="self-start">
        Save again
      </Button>
    </div>
  );
}

/** One mistake: recall the line, compare it, then rate yourself */
export function MistakeCard({
  turn: { item, misses },
  last,
  encourage,
  focusOnOpen,
  onDone,
}: {
  turn: Turn;
  /** Nothing else is left, so a miss comes straight back */
  last: boolean;
  /** The first miss of the sitting, which gets the reminder that trying helps */
  encourage: boolean;
  focusOnOpen: boolean;
  onDone: (outcome: Outcome) => void;
}) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("question");
  const [typed, setTyped] = useState("");
  const [problemOpen, setProblemOpen] = useState(false);
  const [saving, setSaving] = useState<Saving>({ state: "idle" });
  // Set before the first await, so a second press in the same frame waits too
  const inFlight = useRef(false);
  const focusRef = useRef<HTMLHeadingElement>(null);
  const answerId = useId();
  const problemId = useId();

  useFocusOn(focusRef, phase, focusOnOpen);

  const save = useCallback(
    async (answer: Answer, stay: boolean) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setSaving({ state: "saving", answer });
      const { id, rating } = answer;
      const body = { id, step: item.step, rating };
      const result = await saveMistakeRecall(item.id, body).finally(() => {
        inFlight.current = false;
      });
      if (!result.ok && result.reason === "signed_out") {
        const next = encodeURIComponent("/mistakes/recall");
        router.replace(`/sign-in?next=${next}`);
        return;
      }
      if (!result.ok && !result.refused) {
        setSaving({ state: "failed", answer });
        return;
      }
      const outcome: Outcome = result.ok
        ? { kind: "saved", rating, next: result.data.next }
        : { kind: "refused", code: result.code };
      if (stay) setSaving({ state: "settled", outcome });
      else onDone(outcome);
    },
    [item, router, onDone],
  );

  const rate = useCallback(
    (rating: RecallRating) => {
      if (saving.state !== "idle") return;
      save({ id: crypto.randomUUID(), rating }, false);
    },
    [save, saving.state],
  );

  // Saves Missed, then waits on this card so there's time to read it
  function dontKnow() {
    if (saving.state !== "idle") return;
    setPhase("dont-know");
    save({ id: crypto.randomUUID(), rating: "missed" }, true);
  }

  useEffect(() => {
    if (!hasFinePointer()) return;
    function onKey(event: KeyboardEvent) {
      if (keyIsTaken(event) || !shortcutsOn()) return;
      const action = keyAction(phase, event.key);
      if (!action) return;
      event.preventDefault();
      if (action === "show") setPhase("answer");
      else rate(action);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, rate]);

  const failed = saving.state === "failed" ? saving.answer : null;
  const notSaved: ReactNode = failed && (
    <NotSaved
      rating={failed.rating}
      onSaveAgain={() => save(failed, phase === "dont-know")}
    />
  );

  if (phase === "dont-know") {
    return (
      <>
        <CardBox>
          <div className="flex flex-col gap-1">
            <FeedbackHeading
              right={false}
              dontKnow
              encourage={encourage}
              wait={null}
              focusRef={focusRef}
            />
            {!last && (
              <p className="text-small text-secondary">
                You'll get another go at the end.
              </p>
            )}
          </div>
          <Question item={item} answered />
          <LineAndLesson item={item} />
        </CardBox>
        {notSaved ?? (
          <div className="flex justify-end">
            <Button
              type="button"
              waiting={saving.state !== "settled"}
              onClick={() =>
                saving.state === "settled" && onDone(saving.outcome)
              }
              className="w-full sm:w-50"
            >
              {last ? "Have another go" : "Next mistake"}
            </Button>
          </div>
        )}
      </>
    );
  }

  if (phase === "answer") {
    return (
      <>
        <CardBox>
          <Question item={item} answered />
          <TypedAnswer text={typed} />
          <LineAndLesson item={item} focusRef={focusRef} />
        </CardBox>
        <Ratings
          step={item.step}
          picked={failed?.rating ?? null}
          busy={saving.state === "saving"}
          onRate={rate}
        />
        {notSaved}
      </>
    );
  }

  return (
    <>
      <CardBox>
        <Question item={item} focusRef={focusRef} />
        <div className="flex flex-col">
          {misses > 0 && (
            <p className="text-small">
              You missed this one earlier. Here's another go.
            </p>
          )}
          <p className="text-small text-secondary">{item.missed}</p>
          <button
            type="button"
            aria-expanded={problemOpen}
            aria-controls={problemId}
            onClick={() => setProblemOpen(!problemOpen)}
            className={`${linkClass} h-control self-start`}
          >
            {problemOpen ? "Hide the problem" : "Show the problem"}
          </button>
          <div
            id={problemId}
            hidden={!problemOpen}
            className="mt-1 border-y border-border-subtle py-4 text-small [&_h2]:mt-5 [&_h2]:text-body"
          >
            <Markdown text={item.problem} />
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor={answerId} className="text-small text-secondary">
            Answer in your own words, out loud or typed. A guess still helps.
          </label>
          <textarea
            id={answerId}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            rows={4}
            maxLength={4000}
            className="focus-ring min-h-24 resize-y border border-border bg-card p-3 text-body"
          />
        </div>
      </CardBox>
      <CardActions onDontKnow={dontKnow} busy={saving.state !== "idle"}>
        <Button
          type="button"
          onClick={() => setPhase("answer")}
          className="w-full sm:w-50"
        >
          Show my line
        </Button>
      </CardActions>
    </>
  );
}
