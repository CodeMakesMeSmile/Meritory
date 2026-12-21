"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { buttonClass, linkClass } from "@/components/button";
import { CountSquares } from "@/components/count-squares";
import {
  afterRating,
  doneHeading,
  MISTAKE_RATING_LABELS,
  nextLine,
  type RecalledMistake,
  type RecallItem,
  refusedText,
  startSitting,
  withoutCurrent,
} from "@/lib/mistakes";
import { MistakeCard, type Outcome } from "./mistake-card";

function Notice({ text }: { text: string }) {
  return (
    <p className="border border-border bg-card p-3 text-small wrap-break-word">
      {text}
    </p>
  );
}

export function Done({
  done,
  notice,
}: {
  done: readonly RecalledMistake[];
  notice: string | null;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  return (
    <>
      {done.length > 0 && (
        <CountSquares
          filled={done.length}
          total={done.length}
          className="pt-2"
        />
      )}
      {notice && <Notice text={notice} />}
      <div className="flex flex-col gap-4 border border-accent bg-card p-5 md:p-8">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="text-display focus:outline-none"
        >
          {doneHeading(done.length)}
        </h1>
        {done.length > 0 && (
          <ul className="flex flex-col gap-3">
            {done.map(({ id, title, next }) => (
              <li key={id} className="flex flex-col gap-1">
                <span className="font-semibold wrap-break-word">{title}</span>
                <span className="text-small text-secondary">
                  {nextLine(next)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex justify-end">
        <Link href="/mistakes" className={`${buttonClass()} w-full sm:w-50`}>
          Back to Mistakes
        </Link>
      </div>
    </>
  );
}

/** Today's mistakes, each asked until it's right */
export function MistakeSitting({ items }: { items: RecallItem[] }) {
  const [sitting, setSitting] = useState(() => startSitting(items));
  const [notice, setNotice] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [started, setStarted] = useState(false);
  const [missedOnce, setMissedOnce] = useState(false);

  const { turns, done } = sitting;
  const [turn] = turns;

  const settle = useCallback(
    (outcome: Outcome) => {
      if (!turn) return;
      setStarted(true);
      if (outcome.kind === "refused") {
        const text = refusedText(turn.item.title, outcome.code);
        setNotice(text);
        setAnnouncement(text);
        setSitting(withoutCurrent);
        return;
      }
      const { rating, next } = outcome;
      if (rating === "missed") setMissedOnce(true);
      setNotice(null);
      setAnnouncement(`Last answer saved as ${MISTAKE_RATING_LABELS[rating]}.`);
      setSitting((now) => afterRating(now, rating, next));
    },
    [turn],
  );

  const liveRegion = (
    <p aria-live="polite" className="sr-only">
      {announcement}
    </p>
  );

  if (!turn) {
    return (
      <>
        <Done done={done} notice={notice} />
        {liveRegion}
      </>
    );
  }

  const at = done.length + 1;
  const total = done.length + turns.length;

  return (
    <>
      <h1 className="sr-only">Recall mistakes</h1>
      <div className="flex flex-col gap-4">
        <div className="flex h-control items-center justify-between">
          <Link
            href="/mistakes"
            className={`${linkClass} flex h-control items-center`}
          >
            Stop for now
          </Link>
          <p className="font-mono text-small text-secondary">
            {at} of {total}
          </p>
        </div>
        <CountSquares filled={at} total={total} />
      </div>
      {notice && <Notice text={notice} />}
      <MistakeCard
        key={`${turn.item.id}/${turn.misses}`}
        turn={turn}
        last={turns.length === 1}
        encourage={!missedOnce}
        focusOnOpen={started}
        onDone={settle}
      />
      {liveRegion}
    </>
  );
}
