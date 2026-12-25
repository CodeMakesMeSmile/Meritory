"use client";

import type { PracticeListResponse } from "@meritory/contracts";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Alert } from "@/components/alert";
import { Button } from "@/components/button";
import { Markdown } from "@/components/markdown";
import type { ChapterLink } from "@/components/read-chapter";
import { useActiveTime } from "@/lib/active-time";
import { shortDate } from "@/lib/activity";
import {
  type DebriefAnswers,
  durationText,
  NO_ANSWERS,
  readOpenDebrief,
  writeOpenDebrief,
} from "@/lib/debrief";
import {
  clock,
  MAX_ANSWER,
  type Rubric,
  scoreResult,
  selfCriteria,
  wordCount,
} from "@/lib/practice";
import {
  draftPractice,
  listPractice,
  lockPractice,
  type PracticeOutcome,
  startPractice,
} from "@/lib/practice-api";
import {
  editAnswer,
  isLocked,
  lockRun,
  markScored,
  minutesText,
  NO_REHEARSALS,
  type PastRun,
  type Rehearsals,
  type Run,
  readRehearsals,
  type Stage,
  secondsLeft,
  secondsUsed,
  stageOf,
  startRun,
  timedOut,
  timeMark,
  writeRehearsals,
} from "@/lib/rehearsal";
import { serverNow } from "@/lib/server-clock";
import { Debrief, passRule } from "./debrief";
import { ScoreCriteria } from "./score-criteria";

const SHOWN_PAST = 5;

/** How often a changed answer is sent while the clock runs */
const DRAFT_EVERY_MS = 10_000;

const DEADLINE_PASSED = "practice_deadline_passed";
const FINISHED = "practice_finished";

export function savingProblem(
  outcome: Exclude<PracticeOutcome<unknown>, { ok: true }>,
) {
  if (outcome.reason === "signed_out") {
    return "You've been signed out. Sign in again, then try again. Your answer stays in this browser.";
  }
  if (outcome.reason === "offline") {
    return "Meritory isn't reachable. Check your connection, then try again.";
  }
  return "Your rehearsal couldn't be saved. Try again.";
}

/** The rehearsals among an exercise's finished sessions, in the order given */
export function pastRuns(
  finished: PracticeListResponse["finished"],
): PastRun[] {
  return finished.flatMap((s): PastRun[] =>
    s.mode === "rehearsal" && s.total !== null && s.max !== null
      ? [
          {
            startedAt: Date.parse(s.startedAt),
            total: s.total,
            max: s.max,
            passed: s.passed,
          },
        ]
      : [],
  );
}

/** Finished rehearsals from the server, newest first */
export async function loadPast(trackId: string, exerciseId: string) {
  const listed = await listPractice(trackId, exerciseId);
  return listed.ok ? pastRuns(listed.value.finished) : null;
}

export function focusSoon(ref: RefObject<HTMLElement | null>) {
  // After the next stage renders
  window.setTimeout(() => ref.current?.focus(), 0);
}

/** A timed run at the exercise, kept apart from everyday practice */
export function Rehearsal({
  trackId,
  chapterId,
  exerciseId,
  version,
  minutes,
  rubric,
  requires,
  answer,
  chapter,
  intro,
}: {
  trackId: string;
  chapterId: string;
  exerciseId: string;
  version: number;
  minutes: number;
  rubric: Rubric;
  requires: string[];
  answer: string;
  chapter: ChapterLink;
  /** The statement and mode tabs, which the Debrief replaces */
  intro: ReactNode;
}) {
  const [rehearsals, setRehearsals] = useState<Rehearsals>(NO_REHEARSALS);
  const [loaded, setLoaded] = useState(false);
  const [now, setNow] = useState(0);
  const [announcement, setAnnouncement] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The session whose answer the server has locked
  const lockSaved = useRef<string | null>(null);
  // Seconds left at the last tick, null until a run is on this page
  const lastLeft = useRef<number | null>(null);
  const startRef = useRef<HTMLHeadingElement>(null);
  const answerRef = useRef<HTMLTextAreaElement>(null);
  const lockedRef = useRef<HTMLHeadingElement>(null);
  const resultRef = useRef<HTMLHeadingElement>(null);
  // The run the Debrief is about, kept after it saves so the saved view can show
  const [debriefRun, setDebriefRun] = useState<Run | null>(null);
  const [answers, setAnswers] = useState<DebriefAnswers>(NO_ANSWERS);
  const active = useActiveTime(trackId, exerciseId, "rehearsal");

  useEffect(() => {
    let live = true;
    const stored = readRehearsals(trackId, exerciseId, version);
    setRehearsals(stored);
    const open = readOpenDebrief(trackId, exerciseId, "rehearsal");
    if (
      open &&
      stored.current?.scored &&
      open.sessionId === stored.current.sessionId
    ) {
      setDebriefRun(stored.current);
      setAnswers(open.answers);
    } else if (open) {
      writeOpenDebrief(trackId, exerciseId, "rehearsal", null);
    }
    setNow(serverNow());
    setLoaded(true);
    void loadPast(trackId, exerciseId).then((past) => {
      if (live && past) setRehearsals((s) => ({ ...s, past }));
    });
    return () => {
      live = false;
    };
  }, [trackId, exerciseId, version]);

  useEffect(() => {
    if (loaded) writeRehearsals(trackId, exerciseId, version, rehearsals);
  }, [loaded, trackId, exerciseId, version, rehearsals]);

  // Kept while it's open, so a reload or a failed save loses nothing
  const debriefId = debriefRun?.sessionId ?? null;
  const saved = debriefRun !== null && rehearsals.current === null;
  useEffect(() => {
    if (!debriefId || saved) return;
    writeOpenDebrief(trackId, exerciseId, "rehearsal", {
      sessionId: debriefId,
      answers,
      scores: {},
    });
  }, [debriefId, saved, answers, trackId, exerciseId]);

  const run = rehearsals.current;
  const stage = stageOf(rehearsals, now);

  // Time in use goes to the rehearsal being timed or debriefed
  const timedId = run?.sessionId ?? null;
  useEffect(() => {
    if (timedId) active.attach(timedId);
  }, [active, timedId]);
  const running = stage === "running";

  /** Sends the locked answer, which the server takes up to 30 seconds after the clock */
  async function saveLock(locked: { sessionId: string; answer: string }) {
    if (lockSaved.current === locked.sessionId) return true;
    const saved = await lockPractice(locked.sessionId, locked.answer);
    if (saved.ok && (saved.value.answer ?? "") !== locked.answer) {
      // The lock came late, so the server kept the last draft it had in time
      setNotice(
        saved.value.answer
          ? "The clock ran out before your last changes reached Meritory, so the answer saved is from a few seconds earlier. Your scores will still be saved."
          : "The clock ran out before your answer reached Meritory, so it wasn't saved. Your scores will still be saved.",
      );
    }
    if (saved.ok || saved.code === FINISHED) {
      lockSaved.current = locked.sessionId;
      return true;
    }
    if (saved.code === DEADLINE_PASSED) {
      lockSaved.current = locked.sessionId;
      setNotice(
        "The clock ran out before your answer reached Meritory, so it wasn't saved. Your scores will still be saved.",
      );
      return true;
    }
    return false;
  }

  // Sent as soon as the answer locks, since the server stops taking it 30 seconds after the clock
  const lockedId =
    run && run.lockedAt !== null && !run.scored ? run.sessionId : null;
  useEffect(() => {
    const current = rehearsals.current;
    if (lockedId && current) void saveLock(current);
  }, [lockedId]);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(serverNow()), 500);
    return () => window.clearInterval(timer);
  }, [running]);

  // Drafts reach the server while the clock runs, because a hidden tab's
  // timers slow down and the lock can then arrive too late to count
  const writing = useRef("");
  writing.current = run?.answer ?? "";
  const draftSent = useRef<string | null>(null);
  useEffect(() => {
    if (!running || !timedId) return;
    const save = () => {
      const answer = writing.current;
      if (answer === draftSent.current) return;
      draftSent.current = answer;
      void draftPractice(timedId, answer).then((saved) => {
        if (!saved.ok && draftSent.current === answer) draftSent.current = null;
      });
    };
    const timer = window.setInterval(save, DRAFT_EVERY_MS);
    const hidden = () => {
      if (document.visibilityState === "hidden") save();
    };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", save);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", save);
    };
  }, [running, timedId]);

  useEffect(() => {
    if (!loaded || !run || run.lockedAt !== null) return;
    if (isLocked(run, now)) {
      setRehearsals((s) =>
        s.current ? { ...s, current: lockRun(s.current, now) } : s,
      );
      // Only when the clock ran out here, not on a later visit
      if (lastLeft.current !== null) focusSoon(lockedRef);
      lastLeft.current = null;
      return;
    }
    const left = secondsLeft(run, now);
    const before = lastLeft.current;
    lastLeft.current = left;
    const mark = before === null ? null : timeMark(before, left, minutes * 60);
    if (mark) setAnnouncement(`${minutesText(mark)} left.`);
  }, [loaded, run, now, minutes]);

  async function start() {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    setNotice(null);
    const started = await startPractice({
      id: crypto.randomUUID(),
      trackId,
      chapterId,
      exerciseId,
      mode: "rehearsal",
      minutes,
    });
    setBusy(false);
    if (!started.ok) {
      setProblem(savingProblem(started));
      return;
    }
    const session = started.value;
    setNow(serverNow());
    lastLeft.current = minutes * 60;
    // An open rehearsal from another visit keeps its own clock
    const fresh = startRun({
      id: session.id,
      startedAt: Date.parse(session.startedAt),
      endsAt: Date.parse(session.endsAt ?? session.startedAt),
    });
    // An open rehearsal comes back with the draft the server kept
    const kept = { ...fresh, answer: session.answer ?? "" };
    const current = session.lockedAt
      ? { ...kept, lockedAt: Date.parse(session.lockedAt) }
      : kept;
    if (session.lockedAt) lockSaved.current = session.id;
    // The server already has this answer, so only a change is sent
    draftSent.current = kept.answer;
    setRehearsals((s) => ({ ...s, current }));
    setAnnouncement(`Rehearsal started. ${minutesText(minutes)} left.`);
    focusSoon(answerRef);
  }

  // The answer is locked first, and the Debrief saves the scores with it
  async function showResult() {
    const current = rehearsals.current;
    if (!current || busy) return;
    setBusy(true);
    setProblem(null);
    const locked = await saveLock(current);
    setBusy(false);
    if (!locked) {
      setProblem(savingProblem({ ok: false, reason: "failed" }));
      return;
    }
    setRehearsals(markScored);
    focusSoon(resultRef);
  }

  function finish() {
    const at = serverNow();
    setNow(at);
    lastLeft.current = null;
    setRehearsals((s) =>
      s.current ? { ...s, current: lockRun(s.current, at) } : s,
    );
    focusSoon(lockedRef);
  }

  if (debriefRun) {
    const out = timedOut(debriefRun);
    return (
      <Debrief
        kind="rehearsal"
        rubric={rubric}
        requires={requires}
        sessionId={debriefRun.sessionId}
        scores={debriefRun.scores}
        answers={answers}
        onAnswers={setAnswers}
        scoresNote={
          out
            ? "From scoring yourself when the timer ran out."
            : "From scoring yourself after you finished."
        }
        time={
          out
            ? {
                heading: `Used all ${minutesText(minutes)}`,
                note: "The rehearsal timer ran out before you finished.",
              }
            : {
                heading: `Finished in ${durationText(secondsUsed(debriefRun, now))}`,
                note: "You finished before the rehearsal timer ran out.",
              }
        }
        extra={{ activeSeconds: active.now() }}
        activeNow={() => active.now()}
        chapter={chapter}
        onEnded={(problem) => {
          // It's finished on the server, so it leaves this page's open rehearsal
          writeOpenDebrief(trackId, exerciseId, "rehearsal", null);
          setDebriefRun(null);
          setRehearsals((s) => ({ ...s, current: null }));
          void loadPast(trackId, exerciseId).then((past) => {
            if (past) setRehearsals((s) => ({ ...s, past }));
          });
          // The start view shows problems, not notices
          setProblem(problem);
          focusSoon(startRef);
        }}
        onBack={() => {
          setDebriefRun(null);
          writeOpenDebrief(trackId, exerciseId, "rehearsal", null);
          focusSoon(resultRef);
        }}
        onSaved={() => {
          writeOpenDebrief(trackId, exerciseId, "rehearsal", null);
          active.reset();
          setRehearsals((s) => ({ ...s, current: null }));
          void loadPast(trackId, exerciseId).then((past) => {
            if (past) setRehearsals((s) => ({ ...s, past }));
          });
        }}
        onPracticeAgain={() => {
          setDebriefRun(null);
          setAnswers(NO_ANSWERS);
          setAnnouncement("");
          setNotice(null);
          setProblem(null);
          focusSoon(startRef);
        }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-8">
      {intro}
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <RehearsalStage
        stage={stage}
        rehearsals={rehearsals}
        now={now}
        minutes={minutes}
        rubric={rubric}
        requires={requires}
        answer={answer}
        refs={{ startRef, answerRef, lockedRef, resultRef }}
        busy={busy}
        problem={problem}
        notice={notice}
        onStart={() => void start()}
        onEdit={(text) => {
          const at = serverNow();
          setRehearsals((s) =>
            s.current ? { ...s, current: editAnswer(s.current, text, at) } : s,
          );
        }}
        onFinish={finish}
        onPick={(id, level) =>
          setRehearsals((s) =>
            s.current && !s.current.scored
              ? {
                  ...s,
                  current: {
                    ...s.current,
                    scores: { ...s.current.scores, [id]: level },
                  },
                }
              : s,
          )
        }
        onShowResult={() => void showResult()}
        onDebrief={() => {
          if (run?.scored) setDebriefRun(run);
        }}
      />
    </div>
  );
}

interface StageProps {
  stage: Stage;
  rehearsals: Rehearsals;
  now: number;
  minutes: number;
  rubric: Rubric;
  requires: string[];
  answer: string;
  /** Waiting on the server to start or save */
  busy?: boolean;
  problem?: string | null;
  notice?: string | null;
  refs?: {
    startRef: RefObject<HTMLHeadingElement | null>;
    answerRef: RefObject<HTMLTextAreaElement | null>;
    lockedRef: RefObject<HTMLHeadingElement | null>;
    resultRef: RefObject<HTMLHeadingElement | null>;
  };
  onStart: () => void;
  onEdit: (text: string) => void;
  onFinish: () => void;
  onPick: (criterionId: string, level: number) => void;
  onShowResult: () => void;
  onDebrief: () => void;
}

/** What each stage shows, kept apart from the clock so it can be tested */
export function RehearsalStage(props: StageProps) {
  const { stage, rehearsals, now, minutes, rubric, requires, refs } = props;
  const id = useId();
  const run = rehearsals.current;

  if (stage === "start" || !run) {
    return (
      <div className="flex flex-col gap-8">
        <section
          aria-labelledby={`${id}-start`}
          className="flex flex-col gap-3"
        >
          <h2
            id={`${id}-start`}
            ref={refs?.startRef}
            tabIndex={-1}
            className="text-h2 focus:outline-none"
          >
            Rehearse in {minutesText(minutes)}
          </h2>
          <p>
            One go, with no hints, and the clock keeps running like it would in
            the room. When time's up, your answer locks. Then you score it
            against the rubric and see the model answer.
          </p>
          <p className="text-small text-secondary">
            Your answer and result are saved to your account.
          </p>
          <div className="flex justify-end">
            <Button
              type="button"
              waiting={props.busy}
              onClick={() => !props.busy && props.onStart()}
              className="w-full sm:w-50"
            >
              Start rehearsal
            </Button>
          </div>
          {props.problem && <Alert tone="danger">{props.problem}</Alert>}
        </section>
        <PastRehearsals rehearsals={rehearsals} now={now} />
      </div>
    );
  }

  const locked = stage !== "running";
  const left = secondsLeft(run, now);
  const outOfTime = locked && (timedOut(run) || run.lockedAt === null);
  const criteria = selfCriteria(rubric);
  const allScored = criteria.every((c) => run.scores[c.id] !== undefined);

  let heading = "Your answer";
  let hint =
    "Your answer locks when the clock reaches 0:00. You can finish early.";
  if (stage === "locked") {
    heading = outOfTime ? "Time's up" : `Finished with ${clock(left)} to spare`;
    hint =
      "Your answer is locked, so score what's on the page, not what you meant to add.";
  } else if (stage === "done") {
    const used = clock(secondsUsed(run, now));
    hint = outOfTime
      ? `Locked when time ran out, after ${used}.`
      : `Locked when you finished, after ${used}.`;
  }

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby={`${id}-answer`} className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2
            id={`${id}-answer`}
            ref={stage === "locked" ? refs?.lockedRef : undefined}
            tabIndex={-1}
            className="text-h2 focus:outline-none"
          >
            {heading}
          </h2>
          {(stage === "running" || (stage === "locked" && outOfTime)) && (
            <p role="timer">
              <span className="font-mono text-body">{clock(left)}</span>
              {stage === "running" && (
                <span className="text-small text-secondary"> left</span>
              )}
            </p>
          )}
        </div>
        <p id={`${id}-hint`} className="text-small text-secondary">
          {hint}
        </p>
        <textarea
          ref={refs?.answerRef}
          aria-labelledby={`${id}-answer`}
          aria-describedby={`${id}-hint ${id}-words`}
          value={run.answer}
          readOnly={locked}
          maxLength={MAX_ANSWER}
          onChange={(event) => {
            if (!locked) props.onEdit(event.target.value);
          }}
          rows={14}
          className={`focus-ring min-h-60 resize-y border border-border p-3 text-body ${
            locked ? "bg-sunken" : "bg-card"
          }`}
        />
        <p id={`${id}-words`} className="text-small text-secondary">
          {wordCount(run.answer)} words
        </p>
        {stage === "running" && (
          <div className="flex justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={props.onFinish}
              className="w-full sm:w-50"
            >
              Finish early
            </Button>
          </div>
        )}
      </section>

      {stage === "locked" && (
        <section
          aria-labelledby={`${id}-score`}
          className="flex flex-col gap-6"
        >
          <div className="flex flex-col gap-2">
            <h2 id={`${id}-score`} className="text-h2">
              Score yourself
            </h2>
            <p className="text-small text-secondary">
              Pick a level for each criterion. The model answer shows after
              this.
            </p>
          </div>
          <ScoreCriteria
            idPrefix={id}
            criteria={criteria}
            requires={requires}
            scores={run.scores}
            onPick={props.onPick}
          />
          <div className="flex flex-col items-end gap-2">
            <Button
              type="button"
              waiting={!allScored || props.busy}
              onClick={() => allScored && !props.busy && props.onShowResult()}
              className="w-full sm:w-50"
            >
              Show my result
            </Button>
            {!allScored && (
              <p className="text-small text-secondary">
                Pick a level for each of the {criteria.length} criteria.
              </p>
            )}
          </div>
          {props.problem && <Alert tone="danger">{props.problem}</Alert>}
        </section>
      )}

      {props.notice && stage !== "running" && (
        <Alert tone="info">{props.notice}</Alert>
      )}

      {stage === "done" && <Debriefing {...props} />}
    </div>
  );
}

function Debriefing(props: StageProps) {
  const { rehearsals, rubric, requires, answer, refs } = props;
  const id = useId();
  const run = rehearsals.current;
  if (!run) return null;
  const result = scoreResult(rubric, requires, run.scores);

  return (
    <>
      <section
        aria-labelledby={`${id}-result`}
        className="flex flex-col gap-2 border-t border-border pt-6"
      >
        <h2
          id={`${id}-result`}
          ref={refs?.resultRef}
          tabIndex={-1}
          className="text-h2 focus:outline-none"
        >
          {result.passed ? "That's a pass" : "Not a pass yet"}
        </h2>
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
      </section>

      <section aria-labelledby={`${id}-model`} className="flex flex-col gap-3">
        <h2 id={`${id}-model`} className="text-h2">
          Model answer
        </h2>
        <div className="border border-border bg-card p-5 md:p-8">
          <Markdown text={answer} />
        </div>
      </section>

      <div className="flex justify-end">
        <Button
          type="button"
          onClick={props.onDebrief}
          className="w-full sm:w-50"
        >
          Finish and debrief
        </Button>
      </div>
    </>
  );
}

export function PastRehearsals({
  rehearsals,
  now,
}: {
  rehearsals: Rehearsals;
  now: number;
}) {
  const id = useId();
  const shown = rehearsals.past.slice(0, SHOWN_PAST);
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="text-h3">
        Past rehearsals
      </h3>
      {shown.length === 0 ? (
        <p className="text-small text-secondary">
          None yet. Your score and result show here after each rehearsal.
        </p>
      ) : (
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-border text-small text-secondary">
              <th scope="col" className="h-control w-2/7 font-normal">
                Date
              </th>
              <th scope="col" className="h-control w-2/7 font-normal">
                Score
              </th>
              <th scope="col" className="h-control font-normal">
                Result
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((past) => (
              <tr key={past.startedAt} className="border-b border-border">
                <td className="h-control">
                  {shortDate(new Date(past.startedAt), new Date(now))}
                </td>
                <td className="h-control">
                  {past.total} of {past.max}
                </td>
                <td className="h-control">
                  {past.passed === null
                    ? "Rubric changed since"
                    : past.passed
                      ? "Pass"
                      : "Not a pass yet"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
