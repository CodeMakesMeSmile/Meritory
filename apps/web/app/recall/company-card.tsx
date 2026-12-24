"use client";

import type { CompanyCardText, RecallRating } from "@meritory/contracts";
import {
  RATING_LABELS,
  RATINGS,
  type SittingCard,
  shortWait,
} from "@meritory/recall-client";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Button, linkClass } from "@/components/button";
import { foundOnLine, sourceLabel } from "@/lib/jobs";
import {
  CardActions,
  CardBox,
  FeedbackHeading,
  hasFinePointer,
  keyIsTaken,
  useFocusOn,
  waitLine,
} from "./parts";
import type { Checked } from "./sitting-types";

/** The answer and where it came from, all as plain text */
function Answer({
  text,
  headingRef,
}: {
  text: CompanyCardText;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  return (
    <div className="flex flex-col gap-3">
      <h3
        ref={headingRef}
        tabIndex={headingRef ? -1 : undefined}
        className="text-h3 focus:outline-none"
      >
        Answer
      </h3>
      <p className="whitespace-pre-wrap wrap-break-word">{text.answer}</p>
      <div className="flex flex-col gap-1">
        <h4 className="text-small font-semibold">Source</h4>
        {text.url ? (
          <p className="text-small">
            <a
              href={text.url}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className={`${linkClass} wrap-break-word`}
            >
              {sourceLabel(text.url)}
            </a>
            {text.foundOn &&
              `, ${foundOnLine(text.foundOn).replace("Found", "found")}`}
          </p>
        ) : (
          <p className="text-small text-secondary">Your note</p>
        )}
      </div>
    </div>
  );
}

function Question({
  text,
  focusRef,
  answered = false,
}: {
  text: CompanyCardText;
  focusRef?: RefObject<HTMLDivElement | null>;
  answered?: boolean;
}) {
  return (
    <div
      ref={focusRef}
      tabIndex={-1}
      className="flex flex-col gap-2 focus:outline-none"
    >
      <p className="text-small font-semibold text-gold">{text.company}</p>
      <p
        className={`${answered ? "font-semibold" : "text-prompt"} whitespace-pre-wrap wrap-break-word`}
      >
        {text.question}
      </p>
    </div>
  );
}

/** A company fact as a free-answer card, its words shown exactly as saved */
export function CompanyCard({
  item,
  text,
  now,
  checked,
  focusOnOpen,
  shortcuts,
  saving,
  onRate,
  onDontKnow,
  after,
}: {
  item: SittingCard;
  text: CompanyCardText;
  now: Date;
  checked: Checked | null;
  focusOnOpen: boolean;
  shortcuts: boolean;
  saving: boolean;
  onRate: (rating: RecallRating) => void;
  onDontKnow: () => void;
  after: ReactNode;
}) {
  const [answer, setAnswer] = useState("");
  const [revealed, setRevealed] = useState(false);
  const questionRef = useRef<HTMLDivElement>(null);
  const answerRef = useRef<HTMLHeadingElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const answerId = useId();
  const legendId = useId();

  useFocusOn(questionRef, item.key, focusOnOpen);
  useFocusOn(answerRef, revealed, false);
  useFocusOn(headingRef, checked !== null, false);

  useEffect(() => {
    if (!shortcuts || !hasFinePointer()) return;
    function onKey(event: KeyboardEvent) {
      if (keyIsTaken(event)) return;
      if (!revealed && !checked && event.key === " ") {
        event.preventDefault();
        setRevealed(true);
        return;
      }
      const rating = RATINGS[Number(event.key) - 1];
      if (revealed && rating && !saving && !checked) {
        event.preventDefault();
        onRate(rating);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcuts, revealed, saving, checked, onRate]);

  const typed = answer.trim();

  if (checked) {
    return (
      <>
        <CardBox>
          <FeedbackHeading
            {...checked}
            focusRef={headingRef}
            showWait={false}
          />
          <Question text={text} answered />
          <Answer text={text} />
          {checked.wait !== null && (
            <p className="text-small text-secondary">
              {waitLine(false, checked.wait)}
            </p>
          )}
        </CardBox>
        {after}
      </>
    );
  }

  return (
    <>
      <CardBox>
        <Question text={text} focusRef={questionRef} answered={revealed} />
        {revealed ? (
          <>
            <div className="flex flex-col gap-1 bg-sunken p-3">
              <h3 className="text-small font-semibold text-secondary">
                Your answer
              </h3>
              <p className="whitespace-pre-wrap wrap-break-word text-small">
                {typed ||
                  "Nothing typed or recorded. Compare the answer with what you thought."}
              </p>
            </div>
            <Answer text={text} headingRef={answerRef} />
          </>
        ) : (
          <div className="flex flex-col gap-2">
            <label htmlFor={answerId} className="text-small text-secondary">
              Answer in your own words, out loud or typed. A guess still helps.
            </label>
            <textarea
              id={answerId}
              value={answer}
              onChange={(event) => setAnswer(event.target.value)}
              rows={4}
              maxLength={4000}
              className="focus-ring min-h-24 resize-y border border-border bg-card p-3 text-body"
            />
          </div>
        )}
      </CardBox>
      {revealed ? (
        <fieldset
          aria-labelledby={legendId}
          aria-busy={saving || undefined}
          className="flex flex-col gap-4"
        >
          <legend id={legendId} className="mb-4 text-small text-secondary">
            How did that go? Partly right counts as Missed.
          </legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {RATINGS.map((rating) => (
              <button
                key={rating}
                type="button"
                disabled={saving}
                onClick={() => onRate(rating)}
                className="focus-ring flex min-h-16 flex-col items-center justify-center gap-1 border border-accent bg-card py-2 disabled:cursor-progress"
              >
                <span className="text-body font-semibold">
                  {RATING_LABELS[rating]}
                </span>
                <span className="font-mono text-small text-secondary">
                  {shortWait(now, new Date(item.session.next[rating]))}
                </span>
              </button>
            ))}
          </div>
        </fieldset>
      ) : (
        <CardActions onDontKnow={onDontKnow} busy={saving}>
          <Button
            type="button"
            onClick={() => setRevealed(true)}
            className="w-full sm:w-50"
          >
            Show answer
          </Button>
        </CardActions>
      )}
      {after}
    </>
  );
}
