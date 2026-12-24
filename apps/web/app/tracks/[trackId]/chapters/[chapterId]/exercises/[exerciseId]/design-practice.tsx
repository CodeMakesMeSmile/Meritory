"use client";

import {
  type DecisionRecord,
  gapText,
  recordIsEmpty,
  recordText,
} from "@meritory/contracts";
import { useRouter } from "next/navigation";
import {
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Alert } from "@/components/alert";
import { Button } from "@/components/button";
import { Markdown } from "@/components/markdown";
import type { ChapterLink } from "@/components/read-chapter";
import { useActiveTime } from "@/lib/active-time";
import {
  type DebriefAnswers,
  durationText,
  NO_ANSWERS,
  readOpenDebrief,
  saveProblem,
  writeOpenDebrief,
} from "@/lib/debrief";
import { readRecord, reviewChecks, scoringGaps } from "@/lib/decision-record";
import {
  clock,
  type Draft,
  EMPTY_DRAFT,
  MAX_ANSWER,
  type Rubric,
  readDraft,
  scoreResult,
  selfCriteria,
  wordCount,
  writeDraft,
} from "@/lib/practice";
import { startPractice } from "@/lib/practice-api";
import { Debrief, type MixedReveal, passRule } from "./debrief";
import {
  type Brief,
  RecordEditor,
  RecordReview,
  ReviewChecksList,
} from "./decision-record";
import { ScoreCriteria } from "./score-criteria";

type Stage = "writing" | "scoring" | "done";

/** Write an answer, score it against the rubric, then compare with ours */
export function DesignPractice({
  trackId,
  chapterId,
  exerciseId,
  version,
  rubric,
  requires,
  answer,
  chapter,
  intro,
  mixed,
  patterns,
}: {
  trackId: string;
  chapterId: string;
  exerciseId: string;
  version: number;
  rubric: Rubric;
  requires: string[];
  answer: string;
  chapter: ChapterLink;
  /** The statement and mode tabs, which the Debrief replaces */
  intro: ReactNode;
  /** Set for mixed practice, which keeps its sessions and drafts apart */
  mixed?: MixedReveal;
  /** A brief's access patterns, which make the answer a decision record */
  patterns?: Brief["patterns"];
}) {
  const router = useRouter();
  const local = mixed ? "mixed" : "practice";
  // Kept apart from the chapter page's, so a draft there doesn't give the pattern away
  const draftTrack = mixed ? `mixed.${trackId}` : trackId;
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  // One try each visit, since the server hands back the open session anyway
  const sessionTried = useRef(false);
  const [loaded, setLoaded] = useState(false);
  const [stage, setStage] = useState<Stage>("writing");
  const [running, setRunning] = useState(false);
  const [clearing, setClearing] = useState(false);
  const scoringRef = useRef<HTMLHeadingElement>(null);
  const resultRef = useRef<HTMLHeadingElement>(null);
  // The server's session, which the Debrief finishes
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [debriefing, setDebriefing] = useState(false);
  const [answers, setAnswers] = useState<DebriefAnswers>(NO_ANSWERS);
  const [opening, setOpening] = useState(false);
  const [openProblem, setOpenProblem] = useState<string | null>(null);
  const active = useActiveTime(trackId, exerciseId, local);
  const answerId = useId();
  const hintId = useId();
  const criteria = selfCriteria(rubric);
  // A record kept from the last attempt starts a session only once it's changed
  const [touched, setTouched] = useState(false);
  const record = useMemo(
    () => (patterns ? readRecord(draft.answer) : null),
    [patterns, draft.answer],
  );
  const gaps = record && patterns ? scoringGaps(record, patterns) : [];
  const setRecord = (next: DecisionRecord) => {
    setTouched(true);
    setDraft((d) => ({ ...d, answer: recordText(next) }));
  };
  // Parsed once, since the timer renders this page every second
  const modelAnswer = useMemo(() => <Markdown text={answer} />, [answer]);

  useEffect(() => {
    const saved = readDraft(draftTrack, exerciseId, version);
    setDraft(saved);
    setStage(saved.scored ? "done" : "writing");
    const open = readOpenDebrief(trackId, exerciseId, local);
    if (open && saved.scored) {
      setSessionId(open.sessionId);
      setAnswers(open.answers);
      setDebriefing(true);
    } else if (open) {
      writeOpenDebrief(trackId, exerciseId, local, null);
    }
    setLoaded(true);
  }, [draftTrack, trackId, exerciseId, version, local]);

  // Time in use goes to the session as soon as there is one
  useEffect(() => {
    if (sessionId) active.attach(sessionId);
  }, [active, sessionId]);

  // Kept while it's open, so a reload or a failed save loses nothing
  useEffect(() => {
    if (!debriefing || !sessionId) return;
    writeOpenDebrief(trackId, exerciseId, local, {
      sessionId,
      answers,
      scores: {},
    });
  }, [debriefing, sessionId, answers, trackId, exerciseId, local]);

  useEffect(() => {
    if (loaded) writeDraft(draftTrack, exerciseId, version, draft);
  }, [loaded, draftTrack, exerciseId, version, draft]);

  const started = record
    ? touched && !recordIsEmpty(record)
    : draft.answer.trim().length > 0;
  useEffect(() => {
    if (!started || sessionTried.current) return;
    sessionTried.current = true;
    void startPractice({
      id: crypto.randomUUID(),
      trackId,
      chapterId,
      exerciseId,
      mode: "practice",
      ...(mixed ? { mixed: true } : {}),
    }).then((outcome) => {
      if (outcome.ok) setSessionId(outcome.value.id);
    });
  }, [started, trackId, chapterId, exerciseId, mixed]);

  useEffect(() => {
    if (!running) return;
    // Counted from the clock, since a hidden tab slows its timers
    const startedAt = Date.now();
    let counted = 0;
    const timer = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      const more = elapsed - counted;
      if (more <= 0) return;
      counted = elapsed;
      setDraft((d) => ({ ...d, seconds: d.seconds + more }));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  function moveTo(next: Stage) {
    setStage(next);
    // After the new section renders
    window.setTimeout(() => {
      (next === "done" ? resultRef : scoringRef).current?.focus();
    }, 0);
  }

  const written = record ? gaps.length === 0 : draft.answer.trim().length > 0;
  const allScored = criteria.every((c) => draft.scores[c.id] !== undefined);
  const result = scoreResult(rubric, requires, draft.scores);

  // The open session, started again if the first try didn't reach the server
  async function openDebrief() {
    if (opening) return;
    setOpenProblem(null);
    let id = sessionId;
    if (!id) {
      setOpening(true);
      const outcome = await startPractice({
        id: crypto.randomUUID(),
        trackId,
        chapterId,
        exerciseId,
        mode: "practice",
        ...(mixed ? { mixed: true } : {}),
      });
      setOpening(false);
      if (!outcome.ok) {
        setOpenProblem(saveProblem(outcome));
        return;
      }
      id = outcome.value.id;
      setSessionId(id);
    }
    setRunning(false);
    setDebriefing(true);
  }

  if (debriefing && sessionId) {
    const used = active.now();
    return (
      <Debrief
        kind="design"
        rubric={rubric}
        requires={requires}
        sessionId={sessionId}
        scores={draft.scores}
        answers={answers}
        onAnswers={setAnswers}
        time={{
          heading: `Finished in ${durationText(used)}`,
          note: "Counted only while this page was open and you were typing or clicking.",
        }}
        extra={{ answer: draft.answer, activeSeconds: used }}
        activeNow={() => active.now()}
        chapter={chapter}
        onBack={() => {
          setDebriefing(false);
          writeOpenDebrief(trackId, exerciseId, local, null);
        }}
        onEnded={(problem) => {
          // Finish and debrief starts a new session, with these answers kept
          writeOpenDebrief(trackId, exerciseId, local, null);
          setSessionId(null);
          setDebriefing(false);
          setOpenProblem(
            `${problem} Finish and debrief again to save it as a new session.`,
          );
        }}
        onSaved={() => {
          writeOpenDebrief(trackId, exerciseId, local, null);
          active.reset();
          // The next answer starts a new session
          sessionTried.current = false;
          // A record stays, so a revision starts from it as a new attempt
          setTouched(false);
          setDraft(
            record ? { ...EMPTY_DRAFT, answer: draft.answer } : EMPTY_DRAFT,
          );
          setStage("writing");
        }}
        mixed={mixed}
        againLabel={record ? "Revise record" : undefined}
        onPracticeAgain={() => {
          // Mixed practice serves its next pick instead
          if (mixed) {
            router.refresh();
            return;
          }
          setSessionId(null);
          setAnswers(NO_ANSWERS);
          setDebriefing(false);
        }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-8">
      {intro}
      <section
        aria-labelledby={`${answerId}-heading`}
        className="flex flex-col gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id={`${answerId}-heading`} className="text-h2">
            {record ? "Your record" : "Your answer"}
          </h2>
          <div className="flex items-center gap-3">
            <span
              className="font-mono text-body"
              role="timer"
              aria-label={`Time spent ${clock(draft.seconds)}`}
            >
              {clock(draft.seconds)}
            </span>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setRunning((on) => !on)}
              className="min-w-32 whitespace-nowrap"
            >
              {running ? "Pause" : draft.seconds > 0 ? "Resume" : "Start timer"}
            </Button>
          </div>
        </div>
        {record && patterns ? (
          <>
            <RecordEditor
              idPrefix={answerId}
              patterns={patterns}
              record={record}
              onChange={setRecord}
            />
            {stage === "writing" && (
              <ReviewChecksList names={criteria.map((c) => c.name)} />
            )}
          </>
        ) : (
          <>
            <label htmlFor={answerId} className="text-small text-secondary">
              Write it the way you'd talk it through: what you'd ask, the
              numbers, the design, and what you'd trade off. It's saved in this
              browser only.
            </label>
            <textarea
              id={answerId}
              aria-describedby={hintId}
              value={draft.answer}
              maxLength={MAX_ANSWER}
              onChange={(event) => {
                const value = event.target.value;
                setDraft((d) => ({ ...d, answer: value }));
              }}
              rows={14}
              className="focus-ring min-h-60 resize-y border border-border bg-card p-3 text-body"
            />
            <p id={hintId} className="text-small text-secondary">
              {wordCount(draft.answer)} words
            </p>
          </>
        )}
        {stage === "writing" && (
          <div className="flex justify-end">
            <Button
              type="button"
              waiting={!written}
              onClick={() => written && moveTo("scoring")}
              className="w-full sm:w-60"
            >
              {record ? "Score my record" : "Score my answer"}
            </Button>
          </div>
        )}
        {stage === "writing" && !written && !record && (
          <p className="text-small text-secondary sm:text-right">
            Write something first. A rough outline is enough.
          </p>
        )}
        {stage === "writing" && record && gaps.length > 0 && (
          <ul className="flex flex-col gap-1 text-small text-secondary sm:items-end">
            {gaps.map((gap) => (
              <li
                key={`${gap.kind}-${"option" in gap ? gap.option : ""}-${"part" in gap ? gap.part : ""}`}
              >
                {gap.kind === "long"
                  ? "The record is too long to save. Shorten a few cells."
                  : gapText(gap)}
              </li>
            ))}
          </ul>
        )}
      </section>

      {stage !== "writing" && (
        <section
          aria-labelledby={`${answerId}-score`}
          className="flex flex-col gap-6"
        >
          <div className="flex flex-col gap-2">
            <h2
              id={`${answerId}-score`}
              ref={scoringRef}
              tabIndex={-1}
              className="text-h2 focus:outline-none"
            >
              Score yourself
            </h2>
            <p className="text-small text-secondary">
              Pick the level that matches what you wrote, not what you meant.{" "}
              {record
                ? "Notes on this brief show after this."
                : "The model answer shows after this."}
            </p>
          </div>
          <ScoreCriteria
            idPrefix={answerId}
            criteria={criteria}
            requires={requires}
            scores={draft.scores}
            onPick={(id, value) =>
              setDraft((d) => ({ ...d, scores: { ...d.scores, [id]: value } }))
            }
          />
          {stage === "scoring" && (
            <div className="flex flex-col items-end gap-2">
              <Button
                type="button"
                waiting={!allScored}
                onClick={() => {
                  if (!allScored) return;
                  setRunning(false);
                  setDraft((d) => ({ ...d, scored: true }));
                  moveTo("done");
                }}
                className="w-full sm:w-60"
              >
                Show my result
              </Button>
              {!allScored && (
                <p className="text-small text-secondary">
                  Pick a level for each of the {criteria.length} criteria.
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {stage === "done" && (
        <section
          aria-labelledby={`${answerId}-result`}
          className="flex flex-col gap-6"
        >
          {record && (
            <RecordReview
              checks={reviewChecks(criteria, draft.scores)}
              headingId={`${answerId}-review`}
              headingRef={resultRef}
            />
          )}
          <div className="flex flex-col gap-2 border-t border-border pt-6">
            <h2
              id={`${answerId}-result`}
              ref={record ? undefined : resultRef}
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
            {!result.passed && (
              <p className="text-small text-secondary">
                {record
                  ? "Compare with the notes below, then revise your record."
                  : "Compare with the model answer below."}
              </p>
            )}
          </div>
          <div className="flex flex-col gap-3">
            <h2 className="text-h2">
              {record ? "Notes on this brief" : "Model answer"}
            </h2>
            <div className="border border-border bg-card p-5 md:p-8">
              {modelAnswer}
            </div>
          </div>
          <div className="flex flex-wrap justify-end gap-3">
            {clearing ? (
              <>
                <p className="w-full text-right text-small">
                  Clear your {record ? "record" : "answer"}, scores, and time?
                  This can't be undone.
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setClearing(false)}
                  className="w-full sm:w-40"
                >
                  Keep it
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  onClick={() => {
                    setClearing(false);
                    setRunning(false);
                    setDraft(EMPTY_DRAFT);
                    setStage("writing");
                  }}
                  className="w-full sm:w-40"
                >
                  Clear it
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setDraft((d) => ({ ...d, scored: false }));
                    moveTo("scoring");
                  }}
                  className="w-full sm:w-50"
                >
                  Change my scores
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setClearing(true)}
                  className="w-full sm:w-50"
                >
                  Start again
                </Button>
                <Button
                  type="button"
                  waiting={opening}
                  onClick={() => void openDebrief()}
                  className="w-full sm:w-50"
                >
                  Finish and debrief
                </Button>
              </>
            )}
          </div>
          {openProblem && <Alert tone="danger">{openProblem}</Alert>}
        </section>
      )}
    </div>
  );
}
