"use client";

import type { FinishPracticeBody, Stamp } from "@meritory/contracts";
import {
  marksEarnedText,
  stampDate,
  stampKey,
  stampName,
  stampReason,
  stampRings,
} from "@meritory/recall-client";
import Link from "next/link";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Alert } from "@/components/alert";
import { Button, buttonClass } from "@/components/button";
import { CountSquares } from "@/components/count-squares";
import { Dialog } from "@/components/dialog";
import { Markdown } from "@/components/markdown";
import { type ChapterLink, ReadChapter } from "@/components/read-chapter";
import { useStampNames } from "@/components/stamp-names";
import { StampSeal } from "@/components/stamp-seal";
import type { Approach } from "@/lib/code-rehearsal";
import {
  becomesMistake,
  CAUSES,
  checkAnswers,
  type DebriefAnswers,
  type DebriefErrors,
  type DebriefField,
  type DebriefTransfer,
  errorsLeft,
  FIELD_ORDER,
  finishBody,
  MAX_LESSON,
  readTransfer,
  saveDebrief,
  saveProblem,
} from "@/lib/debrief";
import { type Gains, gainsBetween, NO_GAINS, readStanding } from "@/lib/gains";
import { listed } from "@/lib/listed";
import { whatHappensNext } from "@/lib/mistakes";
import {
  type Rubric,
  type Scores,
  scoreResult,
  selfCriteria,
  testScores,
} from "@/lib/practice";
import { ScoreCriteria } from "./score-criteria";

/** What mixed practice kept hidden, said once the answer is in */
export interface MixedReveal {
  pattern: ChapterLink;
  /** The title of the joined chapter it's easy to mix up with */
  lookAlike: string;
  /** Why the pattern fits, when the exercise says */
  why?: string;
}

export interface DebriefRun {
  status: "pass" | "fail" | "error";
  passed: number;
  total: number;
  tests: {
    name: string;
    status: "pass" | "fail" | "error";
    message?: string;
  }[];
  /** The runner's message when the code didn't run, only for a run in this visit */
  message?: string;
  ranAt: Date;
}

type Kind = "coding" | "design" | "rehearsal";

/** "4:12 pm" */
function clockTime(date: Date) {
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
  })
    .formatToParts(date)
    .map((part) =>
      part.type === "dayPeriod" ? part.value.toLowerCase() : part.value,
    )
    .join("");
}

/** The pass rule in words, naming the criteria the exercise requires */
export function passRule(rubric: Rubric, requires: readonly string[]) {
  const required = rubric.criteria
    .filter((c) => requires.includes(c.id))
    .map((c) => c.name);
  const also =
    required.length > 0 ? ` and ${listed(required)} at 3 or more` : "";
  return `It passes at ${rubric.pass.total}, with no criterion below ${rubric.pass.lowest}${also}.`;
}

/** A short error under a question, read first by screen readers as an error */
function FieldError({ id, text }: { id: string; text?: string }) {
  if (!text) return null;
  return (
    <p id={id} className="text-small text-danger">
      <span className="sr-only">Error: </span>
      {text}
    </p>
  );
}

function YesNo({
  id,
  legend,
  value,
  error,
  onPick,
  fieldRef,
}: {
  id: string;
  legend: string;
  value: boolean | null;
  error?: string;
  onPick: (value: boolean) => void;
  fieldRef: (el: HTMLFieldSetElement | null) => void;
}) {
  return (
    <fieldset
      ref={fieldRef}
      aria-describedby={error ? `${id}-error` : undefined}
      className="flex flex-col gap-2"
    >
      <legend className="mb-2 text-body font-semibold">{legend}</legend>
      <FieldError id={`${id}-error`} text={error} />
      <div className="flex flex-wrap gap-3">
        {[true, false].map((option) => (
          <label
            key={String(option)}
            className={`flex h-control cursor-pointer items-center gap-3 border px-4 has-focus-visible:shadow-(--focus-ring) ${
              value === option ? "border-accent bg-sunken" : "border-border"
            }`}
          >
            <input
              type="radio"
              name={id}
              checked={value === option}
              onChange={() => onPick(option)}
              className="size-4 shrink-0 accent-(--color-accent-default)"
            />
            <span className="text-body">{option ? "Yes" : "No"}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Section({
  id,
  heading,
  children,
}: {
  id: string;
  heading: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h3 id={id} className="text-h3">
        {heading}
      </h3>
      {children}
    </section>
  );
}

/** The test results the Debrief leads with, since objective review works best */
function RunResults({ run, note }: { run: DebriefRun; note?: string }) {
  const id = useId();
  const failed = run.tests.filter((t) => t.status !== "pass");
  const heading =
    run.total === 0
      ? "Your code didn't run"
      : `${run.passed} of ${run.total} cases passed`;
  return (
    <Section id={id} heading={heading}>
      {run.total > 0 && <CountSquares filled={run.passed} total={run.total} />}
      {run.message && (
        <pre className="overflow-x-auto border border-danger bg-card p-3 font-mono text-small whitespace-pre-wrap">
          {run.message}
        </pre>
      )}
      {failed.length > 0 && (
        <ol className="flex flex-col">
          {failed.map((test) => (
            <li
              key={test.name}
              className="grid grid-cols-[4rem_1fr] items-baseline gap-x-3 gap-y-1 border-b border-border py-3"
            >
              <span className="text-small font-semibold text-danger">
                {test.status === "error" ? "Error" : "Failed"}
              </span>
              <span className="text-body">{test.name}</span>
              {test.message && (
                <pre className="col-start-2 overflow-x-auto font-mono text-small whitespace-pre-wrap text-secondary">
                  {test.message}
                </pre>
              )}
            </li>
          ))}
        </ol>
      )}
      <p className="text-small text-secondary">
        {note ?? `From your last run, at ${clockTime(run.ranAt)}.`}
      </p>
    </Section>
  );
}

/** What a coding rehearsal's learner planned, shown beside how the code did */
function ApproachGiven({ approach }: { approach: Approach | null }) {
  const id = useId();
  return (
    <Section id={id} heading="Your approach">
      {approach ? (
        <>
          <p className="text-body whitespace-pre-wrap">{approach.plan}</p>
          <p className="text-body">{approach.cost}</p>
          <p className="text-small text-secondary">
            Written before the editor opened.
          </p>
        </>
      ) : (
        <p className="text-small text-secondary">
          The clock ran out before the editor opened, so there's no approach to
          show.
        </p>
      )}
    </Section>
  );
}

/** The levels scored before the Debrief, which it shows but doesn't change */
function ScoresSummary({
  rubric,
  scores,
  note,
}: {
  rubric: Rubric;
  scores: Scores;
  note: string;
}) {
  const id = useId();
  return (
    <Section id={id} heading="Your scores">
      <p className="text-small text-secondary">{note}</p>
      <dl className="flex flex-col border-t border-border">
        {selfCriteria(rubric).map((criterion) => (
          <div
            key={criterion.id}
            className="flex min-h-control items-center justify-between gap-3 border-b border-border py-2"
          >
            <dt className="text-body">{criterion.name}</dt>
            <dd className="shrink-0 font-mono text-small">
              Level {scores[criterion.id]}
            </dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

export type DebriefStatus = "open" | "saving" | "failed" | "saved";

export interface DebriefProps {
  kind: Kind;
  rubric: Rubric;
  requires: string[];
  sessionId: string;
  /** The levels the learner picked, which coding picks here */
  scores: Scores;
  onScore?: (criterionId: string, level: number) => void;
  /** The last run, for coding */
  run?: DebriefRun;
  /** Where the run came from, when it isn't the last of several */
  runNote?: string;
  /** A coding rehearsal's approach, empty when the editor never opened */
  approach?: Approach | null;
  /** On the clock, so the cause list explains its two rehearsal picks */
  timed?: boolean;
  /** Said under the result */
  resultNote?: string;
  answers: DebriefAnswers;
  onAnswers: (answers: DebriefAnswers) => void;
  /** When the scores shown were given, for design and rehearsal */
  scoresNote?: string;
  /** How long it took, said plainly, with a note on how it was counted */
  time: { heading: string; note: string };
  /** The parts of the finish request the page knows */
  extra: Pick<
    FinishPracticeBody,
    "answer" | "activeSeconds" | "firstPassSeconds"
  >;
  /** Time in use when the save is pressed, which is later than when this rendered */
  activeNow?: () => number;
  chapter: ChapterLink;
  onBack: () => void;
  onSaved: () => void;
  /** The session was finished somewhere else, so it can't take this Debrief */
  onEnded?: (problem: string) => void;
  onPracticeAgain: () => void;
  /** What going again is called, when it isn't "Practice again" */
  againLabel?: string;
  /** Set for mixed practice, which names the pattern here */
  mixed?: MixedReveal;
  /** The state to start in, so tests can show each one */
  initial?: {
    status?: DebriefStatus;
    errors?: DebriefErrors;
    transfer?: DebriefTransfer;
    /** What the save earned, for the saved view */
    gains?: Gains;
  };
}

const COUNT_WORDS = ["", "One", "Two", "Three", "Four", "Five", "Six"];

/** Each earned stamp with the name and date it's shown with */
function useNamedStamps(stamps: Stamp[]) {
  const { tracks, timeZone } = useStampNames();
  return stamps.map((stamp) => {
    const date = stampDate(stamp.earnedAt, timeZone);
    return {
      stamp,
      key: stampKey(stamp),
      name: stampName(stamp, tracks),
      rings: stampRings(stamp, tracks),
      reason: stampReason(stamp, tracks, date),
      date,
    };
  });
}

/** The marks and any stamp the save earned, with the seal pressed beside them */
function Earned({ gains }: { gains: Gains }) {
  const stamps = useNamedStamps(gains.stamps);
  const marks = gains.marks ?? 0;
  if (marks === 0 && stamps.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-end gap-x-6 gap-y-2 border border-border bg-card p-5">
      {/* Pressed across the card's edges, clear of every line of text */}
      {stamps.map(({ key, stamp, rings, date }) => (
        <div key={key} className="-my-8">
          <StampSeal
            stamp={stamp}
            rings={rings}
            date={date}
            size={112}
            pressed
          />
        </div>
      ))}
      <div className="flex flex-col items-end gap-0.5 text-right">
        {marks > 0 && (
          <>
            <p className="text-h2">{marksEarnedText(marks)}</p>
            <p className="text-small text-secondary">
              Honest debriefs count as evidence, pass or not.
            </p>
          </>
        )}
        {stamps.map(({ key, name, date }) => (
          <p key={key} className="text-small font-semibold">
            {name} stamp, {date}
          </p>
        ))}
      </div>
    </div>
  );
}

/** Time between seals pressing in one dialog */
const STAMP_PRESS_GAP_MS = 240;

/** Opens once when the save earned a stamp, with the seal at full size */
export function StampsEarned({
  stamps,
  open,
  onClose,
}: {
  stamps: Stamp[];
  open: boolean;
  onClose: () => void;
}) {
  const named = useNamedStamps(stamps);
  const first = named[0];
  if (!first) return null;
  const one = named.length === 1;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      centered
      widthClass={one ? "max-w-120" : "max-w-132"}
      title={
        one
          ? `${first.name} stamp`
          : `${COUNT_WORDS[named.length] ?? named.length} stamps earned`
      }
      lead={
        <div className="flex flex-wrap justify-center gap-6">
          {named.map(({ key, stamp, rings, date, name }, index) => (
            // Each seal presses once, one after another
            <span
              key={key}
              className="stamp-press"
              style={{ animationDelay: `${index * STAMP_PRESS_GAP_MS}ms` }}
            >
              <StampSeal
                stamp={stamp}
                rings={rings}
                date={date}
                size={one ? 176 : 144}
                label={`${name} stamp, ${date}`}
              />
            </span>
          ))}
        </div>
      }
    >
      <p className="text-small text-secondary">
        {one
          ? `${first.reason} It stays on Progress with the rest of your stamps.`
          : "From this Debrief. They stay on Progress with the rest of your stamps."}
      </p>
      {!one && (
        // Each stamp has its own date, which can be earlier than today
        <ul className="flex flex-col gap-1 text-small">
          {named.map(({ key, name, date }) => (
            <li key={key}>
              <span className="font-semibold">{name}</span>, {date}
            </li>
          ))}
        </ul>
      )}
      <div className="grid w-full gap-3 sm:grid-cols-2">
        <Link href="/progress" className={buttonClass("secondary")}>
          See your stamps
        </Link>
        <Button type="button" onClick={onClose}>
          Back to debrief
        </Button>
      </div>
    </Dialog>
  );
}

/** What happened, how it went, and one line to keep, saved when the session finishes */
export function Debrief(props: DebriefProps) {
  const { kind, rubric, requires, scores, run, answers } = props;
  const id = useId();
  const [status, setStatus] = useState<DebriefStatus>(
    props.initial?.status ?? "open",
  );
  const [flagged, setFlagged] = useState<DebriefErrors>(
    props.initial?.errors ?? {},
  );
  const [problem, setProblem] = useState<string | null>(
    props.initial?.status === "failed"
      ? saveProblem({ ok: false, reason: "failed" })
      : null,
  );
  const [scoresMissing, setScoresMissing] = useState(false);
  const [transfer, setTransfer] = useState<DebriefTransfer | null>(
    props.initial?.transfer ?? null,
  );
  const [gains, setGains] = useState<Gains>(props.initial?.gains ?? NO_GAINS);
  const [stampsOpen, setStampsOpen] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const savedRef = useRef<HTMLHeadingElement>(null);
  const scoringRef = useRef<HTMLHeadingElement>(null);
  const fields = useRef<Partial<Record<DebriefField, HTMLElement | null>>>({});

  const criteria = selfCriteria(rubric);
  const allScored = criteria.every((c) => scores[c.id] !== undefined);
  const levels =
    kind === "coding" ? { ...scores, ...testScores(rubric, run) } : scores;
  const result = allScored ? scoreResult(rubric, requires, levels) : null;
  const miss = result !== null && !result.passed;
  // Read again on each render, since a changed score can clear one too
  const errors = errorsLeft(flagged, checkAnswers(answers, miss));
  const lineNeeded = becomesMistake(miss, answers.cause);
  // Not said on a miss until its cause is picked, since that decides it
  const lineOptional = !miss || (answers.cause !== null && !lineNeeded);
  const comingUp =
    result && transfer
      ? whatHappensNext(
          transfer,
          result.passed,
          answers.cause,
          props.mixed !== undefined,
        )
      : null;
  const tested = rubric.criteria.filter((c) => c.scoredBy === "tests");

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  // The server knows the learner's day, so it says when the check falls
  const given = props.initial?.transfer !== undefined;
  const { sessionId } = props;
  useEffect(() => {
    if (given) return;
    let live = true;
    void readTransfer(sessionId).then((read) => {
      if (live && read) setTransfer(read);
    });
    return () => {
      live = false;
    };
  }, [given, sessionId]);

  // After the saved view renders, so the heading is there to take focus
  useEffect(() => {
    if (status === "saved") savedRef.current?.focus();
  }, [status]);

  function answer(next: Partial<DebriefAnswers>) {
    const merged = { ...answers, ...next };
    props.onAnswers(merged);
    setFlagged((shown) => errorsLeft(shown, checkAnswers(merged, miss)));
  }

  async function save() {
    if (status === "saving" || status === "saved") return;
    if (!allScored) {
      setScoresMissing(true);
      scoringRef.current?.focus();
      return;
    }
    const found = checkAnswers(answers, miss);
    setFlagged(found);
    const first = FIELD_ORDER.find((field) => found[field]);
    if (first) {
      const el = fields.current[first];
      (el?.querySelector("input") ?? el)?.focus();
      return;
    }
    const body = finishBody(answers, miss, {
      scores: Object.fromEntries(
        criteria.map((c) => [c.id, scores[c.id] ?? 1]),
      ),
      ...props.extra,
      ...(props.activeNow ? { activeSeconds: props.activeNow() } : {}),
    });
    setStatus("saving");
    setProblem(null);
    // Read first, so what this save earned is what changes
    const before = await readStanding();
    const outcome = await saveDebrief(props.sessionId, body);
    if (outcome.saved) {
      setStatus("saved");
      props.onSaved();
      const earned = gainsBetween(before, await readStanding());
      setGains(earned);
      setStampsOpen(earned.stamps.length > 0);
      return;
    }
    setStatus("failed");
    setProblem(outcome.problem);
    if (outcome.ended) props.onEnded?.(outcome.problem);
  }

  if (status === "saved") {
    const lesson = answers.lesson.trim();
    return (
      <section aria-labelledby={`${id}-saved`} className="flex flex-col gap-4">
        <h2
          id={`${id}-saved`}
          ref={savedRef}
          tabIndex={-1}
          className="text-h2 focus:outline-none"
        >
          Debrief saved
        </h2>
        <Earned gains={gains} />
        <StampsEarned
          stamps={gains.stamps}
          open={stampsOpen}
          onClose={() => setStampsOpen(false)}
        />
        {lesson ? (
          <div className="flex flex-col gap-1">
            <p className="text-small text-secondary">Your line to remember</p>
            <p className="text-body">{lesson}</p>
          </div>
        ) : (
          <p>It's saved to your account with this session.</p>
        )}
        <div className="flex flex-wrap justify-end gap-3">
          <Link
            href={props.mixed ? "/" : props.chapter.href}
            className={`${buttonClass("secondary")} w-full sm:w-60`}
          >
            {props.mixed ? "Back to Home" : "Back to the chapter"}
          </Link>
          <Button
            type="button"
            onClick={props.onPracticeAgain}
            className="w-full sm:w-60"
          >
            {props.mixed
              ? "Next exercise"
              : (props.againLabel ?? "Practice again")}
          </Button>
        </div>
      </section>
    );
  }

  const saving = status === "saving";
  const thing = kind === "coding" ? "line" : "choice";

  return (
    <div className="flex flex-col gap-8">
      <h2
        id={`${id}-heading`}
        ref={headingRef}
        tabIndex={-1}
        className="text-h2 focus:outline-none"
      >
        Debrief
      </h2>
      {transfer?.checkFor && (
        <p className="-mt-6 text-small text-secondary">
          Transfer check for {transfer.checkFor.title}
        </p>
      )}

      {kind === "coding" && run && (
        <RunResults run={run} note={props.runNote} />
      )}
      {props.approach !== undefined && (
        <ApproachGiven approach={props.approach} />
      )}

      {props.mixed && (
        <Section
          id={`${id}-pattern`}
          heading={`The pattern was ${props.mixed.pattern.title}`}
        >
          <p className="text-body">
            It's easy to mix up with {props.mixed.lookAlike}.
            {props.mixed.why ? ` ${props.mixed.why}` : ""}
          </p>
          <ReadChapter chapter={props.mixed.pattern} />
        </Section>
      )}

      {kind === "coding" ? (
        <section
          aria-labelledby={`${id}-score`}
          className="flex flex-col gap-6"
        >
          <div className="flex flex-col gap-2">
            <h3
              id={`${id}-score`}
              ref={scoringRef}
              tabIndex={-1}
              className="text-h3 focus:outline-none"
            >
              Score yourself
            </h3>
            <p className="text-small text-secondary">
              Correctness comes from the tests. For the rest, pick the level
              that matches what you did, not what you meant.
            </p>
            {scoresMissing && !allScored && (
              <p role="alert" className="text-small text-danger">
                <span className="sr-only">Error: </span>
                Pick a level for each of the {criteria.length} criteria to save
                your Debrief.
              </p>
            )}
          </div>
          {tested.map((criterion) => {
            const level = levels[criterion.id] ?? 1;
            return (
              <div key={criterion.id} className="flex flex-col gap-1">
                <p className="text-body font-semibold">{criterion.name}</p>
                <p className="text-small font-semibold">
                  Level {level}, set by the tests
                </p>
                <Markdown text={criterion.levels[level - 1] ?? ""} inline />
              </div>
            );
          })}
          <ScoreCriteria
            idPrefix={id}
            criteria={criteria}
            requires={[]}
            scores={scores}
            onPick={(criterion, level) => props.onScore?.(criterion, level)}
          />
        </section>
      ) : (
        <ScoresSummary
          rubric={rubric}
          scores={scores}
          note={
            props.scoresNote ?? "From scoring yourself before the model answer."
          }
        />
      )}

      {result && (
        <section
          aria-labelledby={`${id}-result`}
          className="flex flex-col gap-2 border-t border-border pt-4"
        >
          <h3 id={`${id}-result`} className="text-h2">
            {result.passed ? "Passed" : "Not a pass yet"}
          </h3>
          <p>
            You scored {result.total} of {result.max}.{" "}
            {passRule(rubric, requires)}
          </p>
          {result.short.length > 0 && (
            <ul className="flex list-disc flex-col gap-1 pl-5 marker:text-secondary">
              {result.short.map((c) => (
                <li key={c.id}>
                  {c.name} needs level {c.needs} or more.
                </li>
              ))}
            </ul>
          )}
          {props.resultNote && (
            <p className="text-small text-secondary">{props.resultNote}</p>
          )}
        </section>
      )}

      <section aria-labelledby={`${id}-how`} className="flex flex-col gap-6">
        <h3 id={`${id}-how`} className="text-h3">
          How you got there
        </h3>
        <div className="flex flex-col gap-1">
          <p className="text-body font-semibold">{props.time.heading}</p>
          <p className="text-small text-secondary">{props.time.note}</p>
        </div>
        <YesNo
          id={`${id}-looked`}
          legend="Did you look anything up?"
          value={answers.lookedUp}
          error={errors.lookedUp}
          onPick={(value) => answer({ lookedUp: value })}
          fieldRef={(el) => {
            fields.current.lookedUp = el;
          }}
        />
        <YesNo
          id={`${id}-explained`}
          legend={`Could you explain every ${thing}?`}
          value={answers.explained}
          error={errors.explained}
          onPick={(value) => answer({ explained: value })}
          fieldRef={(el) => {
            fields.current.explained = el;
          }}
        />
      </section>

      {miss && (
        <fieldset
          ref={(el) => {
            fields.current.cause = el;
          }}
          aria-describedby={`${id}-cause-hint${errors.cause ? ` ${id}-cause-error` : ""}`}
          className="flex flex-col gap-2"
        >
          <legend className="mb-1 text-h3">What mostly caused the miss?</legend>
          <p id={`${id}-cause-hint`} className="text-small text-secondary">
            {kind === "rehearsal" || props.timed
              ? "Pick the one that mattered most. Didn't know the approach means it's one to study in the chapter. Knew it but froze means it's one to rehearse again."
              : "Pick the one that mattered most."}
          </p>
          <FieldError id={`${id}-cause-error`} text={errors.cause} />
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            {CAUSES.map((cause) => {
              const picked = answers.cause === cause.value;
              return (
                <label
                  key={cause.value}
                  className={`flex min-h-control cursor-pointer items-center gap-3 border px-3 py-2 has-focus-visible:shadow-(--focus-ring) ${
                    picked ? "border-accent bg-sunken" : "border-border"
                  }`}
                >
                  <input
                    type="radio"
                    name={`${id}-cause`}
                    value={cause.value}
                    checked={picked}
                    onChange={() => answer({ cause: cause.value })}
                    className="size-4 shrink-0 accent-(--color-accent-default)"
                  />
                  <span className="text-body">{cause.label}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
      )}

      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-lesson`} className="text-small font-semibold">
          One line to remember{lineOptional && " (optional)"}
        </label>
        <FieldError id={`${id}-lesson-error`} text={errors.lesson} />
        <input
          id={`${id}-lesson`}
          ref={(el) => {
            fields.current.lesson = el;
          }}
          type="text"
          value={answers.lesson}
          aria-describedby={`${id}-lesson-hint${errors.lesson ? ` ${id}-lesson-error` : ""}`}
          aria-required={lineNeeded || undefined}
          aria-invalid={errors.lesson ? true : undefined}
          onChange={(event) => answer({ lesson: event.target.value })}
          className={`focus-ring h-control border bg-card px-3 text-body ${
            errors.lesson ? "border-danger" : "border-border"
          }`}
        />
        <p id={`${id}-lesson-hint`} className="text-small text-secondary">
          {lineNeeded
            ? `You'll recall it tomorrow, so say what you'd do next time. Up to ${MAX_LESSON} characters.`
            : `In your own words, up to ${MAX_LESSON} characters.`}
        </p>
        {lineNeeded && <ReadChapter chapter={props.chapter} />}
      </div>

      {comingUp && (
        <Section id={`${id}-next`} heading="What happens next">
          <p className="text-body">{comingUp}</p>
        </Section>
      )}

      <p role="status" className="sr-only">
        {saving ? "Saving your Debrief." : ""}
      </p>
      {problem && <Alert tone="danger">{problem}</Alert>}
      <div className="flex flex-wrap justify-end gap-3">
        <Button
          type="button"
          variant="secondary"
          disabled={saving}
          onClick={props.onBack}
          className="w-full sm:w-60"
        >
          Back to my answer
        </Button>
        {/* First on a phone, where the buttons stack */}
        <Button
          type="button"
          waiting={saving}
          onClick={() => void save()}
          className="-order-1 w-full sm:order-none sm:w-60"
        >
          {saving
            ? "Saving"
            : status === "failed"
              ? "Try again"
              : "Save debrief"}
        </Button>
      </div>
    </div>
  );
}
