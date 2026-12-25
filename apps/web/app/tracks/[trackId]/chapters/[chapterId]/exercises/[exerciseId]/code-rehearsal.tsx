"use client";

import type {
  CodeLanguage,
  PracticeSession,
  RehearsalBlock,
} from "@meritory/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Alert } from "@/components/alert";
import { Button, buttonClass } from "@/components/button";
import type { CodeEditorHandle } from "@/components/code-editor";
import { CountSquares } from "@/components/count-squares";
import type { ChapterLink } from "@/components/read-chapter";
import { useActiveTime } from "@/lib/active-time";
import { type CodingExercise, starterCode } from "@/lib/code";
import {
  type Approach,
  type ApproachErrors,
  BLOCKED_TEXT,
  type CodeRun,
  type Codes,
  checkApproach,
  clockEnded,
  codeRun,
  codeStage,
  DRAFT_TOO_LONG,
  draftRefusal,
  hiddenRun,
  MAX_REHEARSAL_CODE,
  readKeptCode,
  sentApproach,
  writeKeptCode,
} from "@/lib/code-rehearsal";
import {
  type DebriefAnswers,
  durationText,
  NO_ANSWERS,
  readOpenDebrief,
  writeOpenDebrief,
} from "@/lib/debrief";
import { clock, type Rubric, type Scores } from "@/lib/practice";
import {
  draftCode,
  getPractice,
  listPractice,
  type PracticeOutcome,
  saveApproach,
  startPractice,
  submitRehearsal,
} from "@/lib/practice-api";
import {
  minutesText,
  type PastRun,
  secondsLeft,
  secondsUsed,
  timedOut,
  timeMark,
} from "@/lib/rehearsal";
import { CodeBox, offeredLanguages } from "./code-box";
import { Debrief } from "./debrief";
import { loadPast, PastRehearsals, pastRuns, savingProblem } from "./rehearsal";

/** How often changed code is sent while the clock runs */
const DRAFT_EVERY_MS = 10_000;

const DEADLINE_PASSED = "practice_deadline_passed";
const APPROACH_LOCKED = "practice_approach_locked";
const NOT_OPEN = "practice_rehearsal_not_open";
const RUNNER_OFFLINE = "runner_offline";
const FINISHED = "practice_finished";
const TOO_LARGE = "code_too_large";
const GONE = "not_found";

const NO_APPROACH: Approach = { plan: "", cost: "" };

const ENDED =
  "This rehearsal was finished in another tab or on another device, so it can't change here.";

function submitProblem(
  outcome: Exclude<PracticeOutcome<unknown>, { ok: true }>,
) {
  if (outcome.code === TOO_LARGE) {
    return "Your code and approach together are too long to save. Shorten the code, then submit it again.";
  }
  if (outcome.reason === "signed_out") {
    return "You've been signed out. Sign in again, then submit it again. Your code stays in this browser.";
  }
  if (outcome.reason === "offline") {
    return "Your answer hasn't reached Meritory yet. Check your connection, then submit it again.";
  }
  return "Your answer couldn't be saved just now. Submit it again in a moment.";
}

/** What the hidden tests are doing once an answer locks */
export type TestsState = "running" | "not-run" | "unsent" | "done";

/** A timed go at a coding exercise: approach first, then code, with the tests hidden until it locks */
export function CodeRehearsal({
  trackId,
  chapterId,
  exerciseId,
  signature,
  languages,
  preferred,
  nonce,
  minutes,
  blocked,
  rubric,
  requires,
  chapter,
  intro,
}: {
  trackId: string;
  chapterId: string;
  exerciseId: string;
  signature: CodingExercise["signature"];
  /** The languages the exercise names, when it doesn't ship every one */
  languages?: readonly string[];
  /** The language from Settings, which every exercise starts in */
  preferred: CodeLanguage;
  /** This request's CSP nonce, for the editor's style sheets */
  nonce?: string;
  minutes: number;
  /** Why the server won't start one here, or nothing when it will */
  blocked?: RehearsalBlock | null;
  rubric: Rubric;
  requires: string[];
  chapter: ChapterLink;
  /** The statement and mode tabs, which the Debrief replaces */
  intro: ReactNode;
}) {
  const router = useRouter();
  const offered = useMemo(() => offeredLanguages(languages), [languages]);
  const [run, setRun] = useState<CodeRun | null>(null);
  const [past, setPast] = useState<PastRun[]>([]);
  const [now, setNow] = useState(0);
  // How far this device's clock is ahead of the server's, which sets the deadline
  const ahead = useRef(0);
  const clock = () => Date.now() - ahead.current;
  const heard = (reply: { clockAhead?: number }) => {
    if (reply.clockAhead !== undefined) ahead.current = reply.clockAhead;
  };
  const [language, setLanguage] = useState<CodeLanguage>(
    offered.includes(preferred) ? preferred : (offered[0] ?? "typescript"),
  );
  const [codes, setCodes] = useState<Codes>({});
  const [draft, setDraft] = useState<Approach>(NO_APPROACH);
  const [flagged, setFlagged] = useState<ApproachErrors>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // When Submit was pressed, which locks the page while the request is out
  const [submittedAt, setSubmittedAt] = useState<number | null>(null);
  const [testing, setTesting] = useState(false);
  const [held, setHeld] = useState<"not-run" | "unsent" | null>(null);
  const [full, setFull] = useState(false);
  // The last draft didn't fit, so the server still has the one before it
  const [unkept, setUnkept] = useState(false);
  // The editor opened in this visit, so the cursor goes straight into it
  const [opened, setOpened] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [debriefing, setDebriefing] = useState(false);
  const [debriefSaved, setDebriefSaved] = useState(false);
  const [answers, setAnswers] = useState<DebriefAnswers>(NO_ANSWERS);
  const [scores, setScores] = useState<Scores>({});
  const active = useActiveTime(trackId, exerciseId, "rehearsal");
  // Seconds left at the last tick, null until a clock runs on this page
  const lastLeft = useRef<number | null>(null);
  // The session whose lock this page has already asked for
  const asked = useRef<string | null>(null);
  const draftSent = useRef<string | null>(null);
  // What takes focus next, once the stage that shows it has rendered
  const focusNext = useRef<RefObject<HTMLElement | null> | null>(null);
  const startRef = useRef<HTMLHeadingElement>(null);
  const planRef = useRef<HTMLTextAreaElement>(null);
  const costRef = useRef<HTMLInputElement>(null);
  const answerRef = useRef<HTMLHeadingElement>(null);
  const lockedRef = useRef<HTMLHeadingElement>(null);
  const resultRef = useRef<HTMLHeadingElement>(null);
  const editorRef = useRef<CodeEditorHandle>(null);
  const plainRef = useRef<HTMLTextAreaElement>(null);

  const code = codes[language] ?? starterCode(signature, language);
  const stage = codeStage(run, now);
  const sessionId = run?.sessionId ?? null;

  /** Takes up a session from the server, with the code this browser kept for it */
  function resume(session: PracticeSession) {
    const next = codeRun(session);
    if (!next) return null;
    setRun(next);
    active.attach(next.sessionId);
    const kept = readKeptCode(trackId, exerciseId);
    const saved = session.code;
    // A lock fixes the code, and until then this browser's copy is the newest
    if (saved && (session.lockedAt || kept?.sessionId !== session.id)) {
      setLanguage(saved.language);
      setCodes({ [saved.language]: saved.text });
    } else if (kept?.sessionId === session.id) {
      setLanguage(kept.language);
      setCodes(kept.codes);
    } else {
      setCodes({});
    }
    draftSent.current = saved ? `${saved.language}\n${saved.text}` : null;
    return next;
  }

  useEffect(() => {
    let live = true;
    setNow(clock());
    void listPractice(trackId, exerciseId).then((listed) => {
      if (!live || !listed.ok) return;
      heard(listed);
      setNow(clock());
      const open = listed.value.open.find((s) => s.mode === "rehearsal");
      const next = open ? resume(open) : null;
      const debrief = readOpenDebrief(trackId, exerciseId, "rehearsal");
      if (next?.run && debrief?.sessionId === next.sessionId) {
        setAnswers(debrief.answers);
        setScores(debrief.scores);
        setDebriefing(true);
      } else if (debrief) {
        writeOpenDebrief(trackId, exerciseId, "rehearsal", null);
      }
      if (!next) writeKeptCode(trackId, exerciseId, null);
      setPast(pastRuns(listed.value.finished));
    });
    return () => {
      live = false;
    };
  }, [trackId, exerciseId]);

  // Kept while it's being written, so a reload loses nothing
  const writingId = stage === "running" ? sessionId : null;
  useEffect(() => {
    if (!writingId) return;
    writeKeptCode(trackId, exerciseId, {
      sessionId: writingId,
      language,
      codes,
    });
  }, [writingId, trackId, exerciseId, language, codes]);

  // Kept while it's open, so a reload or a failed save loses nothing
  useEffect(() => {
    if (!debriefing || debriefSaved || !sessionId) return;
    writeOpenDebrief(trackId, exerciseId, "rehearsal", {
      sessionId,
      answers,
      scores,
    });
  }, [
    debriefing,
    debriefSaved,
    sessionId,
    answers,
    scores,
    trackId,
    exerciseId,
  ]);

  const ticking = stage === "approach" || stage === "running";
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(clock()), 500);
    return () => window.clearInterval(timer);
  }, [ticking]);

  useEffect(() => {
    if (!run || !ticking) return;
    const left = secondsLeft(run, now);
    const before = lastLeft.current;
    lastLeft.current = left;
    const mark = before === null ? null : timeMark(before, left, minutes * 60);
    if (mark) setAnnouncement(`${minutesText(mark)} left.`);
  }, [run, now, ticking, minutes]);

  // Drafts reach the server while the clock runs, because a hidden tab's
  // timers slow down and the lock can then come too late to count
  const writing = useRef({ language, code });
  writing.current = { language, code };
  const drafting = stage === "running" && submittedAt === null;
  useEffect(() => {
    if (!drafting || !sessionId) return;
    const save = () => {
      const sent = writing.current;
      const key = `${sent.language}\n${sent.code}`;
      if (key === draftSent.current) return;
      draftSent.current = key;
      void draftCode(sessionId, sent).then((saved) => {
        if (saved.ok) {
          setUnkept(false);
          return;
        }
        if (draftSent.current === key) draftSent.current = null;
        const refused = draftRefusal(saved.code);
        if (refused === "too-long") setUnkept(true);
        // Once this page has asked for the lock, the lock's answer decides
        if (refused === "time-up" && asked.current !== sessionId) {
          endClock(sessionId);
        }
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
  }, [drafting, sessionId]);

  /** Sends the code to lock, and the server runs the hidden tests on what it keeps */
  async function submit() {
    const current = run;
    if (!current || testing) return;
    asked.current = current.sessionId;
    const sent = { language, code };
    setTesting(true);
    setHeld(null);
    setProblem(null);
    const outcome = await submitRehearsal(current.sessionId, sent);
    setTesting(false);
    if (!outcome.ok) {
      setSubmittedAt(null);
      if (outcome.code === FINISHED || outcome.code === GONE) {
        setRun(null);
        setProblem(ENDED);
        return;
      }
      setProblem(submitProblem(outcome));
      // With time left the editor opens again, and the clock's end asks once more
      if (clock() < current.endsAt) asked.current = null;
      else setHeld("unsent");
      return;
    }
    const {
      lockedAt,
      code: locked,
      run: saved,
      result,
      notRun,
    } = outcome.value;
    setRun((now) =>
      now?.sessionId === current.sessionId
        ? {
            ...now,
            lockedAt: Date.parse(lockedAt),
            run: saved ? hiddenRun(saved, result) : now.run,
          }
        : now,
    );
    setSubmittedAt(null);
    setLanguage(locked.language);
    setCodes({ [locked.language]: locked.text });
    writeKeptCode(trackId, exerciseId, null);
    if (locked.text !== sent.code) {
      // The lock came late, or the editor never opened, so the server kept what it had in time
      setNotice(
        !current.approach
          ? "The clock ran out before the editor opened, so the tests had no code to run."
          : locked.text
            ? "The clock ran out before your last changes reached Meritory, so the tests ran on your code from a few seconds earlier."
            : "The clock ran out before your code reached Meritory, so the tests had no code to run.",
      );
    }
    setHeld(saved || !notRun ? null : "not-run");
    if (saved) focusNext.current = resultRef;
  }

  // After every render, since the heading or field only exists once its stage shows
  useEffect(() => {
    const target = focusNext.current?.current;
    if (!target) return;
    focusNext.current = null;
    target.focus();
  });

  // Locked with no result yet, which is how the clock running out shows, here or on a later visit
  const untested = stage === "locked" && run !== null && run.run === null;
  useEffect(() => {
    if (!untested || !sessionId || asked.current === sessionId) return;
    // Only when the clock ran out here, not on a later visit
    if (lastLeft.current !== null) {
      setAnnouncement("Time's up. Your answer is locked.");
      focusNext.current = lockedRef;
    }
    lastLeft.current = null;
    void submit();
  }, [untested, sessionId]);

  /** The server's clock ran out first, so this page's follows it */
  function endClock(id: string) {
    const at = clock();
    setNow(at);
    setRun((now) => (now?.sessionId === id ? clockEnded(now, at) : now));
  }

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
    });
    setBusy(false);
    if (!started.ok) {
      // The page asks again, so the reason shows in place of the button
      const blocked =
        started.code === NOT_OPEN || started.code === RUNNER_OFFLINE;
      if (blocked) router.refresh();
      setProblem(
        started.code === NOT_OPEN
          ? "A rehearsal can't start on this problem right now. It's for a problem you haven't solved, in a chapter you've practised."
          : started.code === RUNNER_OFFLINE
            ? BLOCKED_TEXT["runner-offline"]
            : savingProblem(started),
      );
      return;
    }
    setDraft(NO_APPROACH);
    setFlagged({});
    setOpened(false);
    setUnkept(false);
    setHeld(null);
    setSubmittedAt(null);
    heard(started);
    setNow(clock());
    const next = resume(started.value);
    if (!next) return;
    // An open rehearsal from another visit keeps its own clock
    lastLeft.current = secondsLeft(next, clock());
    setAnnouncement(
      `Rehearsal started. ${minutesText(Math.ceil(lastLeft.current / 60))} left.`,
    );
    focusNext.current = next.approach ? answerRef : planRef;
  }

  async function openEditor() {
    if (!run || busy) return;
    const found = checkApproach(draft);
    setFlagged(found);
    if (found.plan || found.cost) {
      (found.plan ? planRef : costRef).current?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    const saved = await saveApproach(run.sessionId, sentApproach(draft));
    setBusy(false);
    if (saved.ok) {
      heard(saved);
      resume(saved.value);
      setOpened(true);
      return;
    }
    if (saved.code === DEADLINE_PASSED) {
      endClock(run.sessionId);
      return;
    }
    if (saved.code === APPROACH_LOCKED) {
      // Another tab opened the editor, so this one shows what it kept
      const session = await getPractice(run.sessionId);
      if (session.ok) resume(session.value);
      return;
    }
    setProblem(savingProblem(saved));
  }

  function pickLanguage(next: CodeLanguage) {
    setLanguage(next);
    setFull(false);
  }

  function edit(next: string) {
    setCodes((now) => ({ ...now, [language]: next }));
    if (next.length < MAX_REHEARSAL_CODE) setFull(false);
  }

  function reloadPast() {
    void loadPast(trackId, exerciseId).then((loaded) => {
      if (loaded) setPast(loaded);
    });
  }

  function closeDebrief() {
    setDebriefing(false);
    writeOpenDebrief(trackId, exerciseId, "rehearsal", null);
  }

  if (debriefing && run?.run) {
    const out = timedOut(run);
    return (
      <Debrief
        kind="coding"
        timed
        rubric={rubric}
        requires={requires}
        sessionId={run.sessionId}
        scores={scores}
        onScore={(id, level) => setScores((now) => ({ ...now, [id]: level }))}
        run={run.run}
        runNote={
          out
            ? "From the hidden tests, which ran once when the clock reached 0:00."
            : "From the hidden tests, which ran once when you submitted."
        }
        approach={run.approach}
        resultNote="This result shows under Past rehearsals on this page. It doesn't change your skill levels."
        answers={answers}
        onAnswers={setAnswers}
        time={
          out
            ? {
                heading: `Used all ${minutesText(minutes)}`,
                note: "The rehearsal timer ran out before you finished.",
              }
            : {
                heading: `Finished in ${durationText(secondsUsed(run, now))}`,
                note: "You finished before the rehearsal timer ran out.",
              }
        }
        extra={{ activeSeconds: active.now() }}
        activeNow={() => active.now()}
        chapter={chapter}
        onBack={() => {
          closeDebrief();
          focusNext.current = resultRef;
        }}
        onEnded={(ended) => {
          // It's finished on the server, so it leaves this page's open rehearsal
          closeDebrief();
          setRun(null);
          reloadPast();
          setProblem(ended);
          focusNext.current = startRef;
        }}
        onSaved={() => {
          setDebriefSaved(true);
          writeOpenDebrief(trackId, exerciseId, "rehearsal", null);
          active.reset();
          reloadPast();
        }}
        onPracticeAgain={() => {
          setDebriefing(false);
          setDebriefSaved(false);
          setRun(null);
          setAnswers(NO_ANSWERS);
          setScores({});
          setCodes({});
          setAnnouncement("");
          setNotice(null);
          setProblem(null);
          // A pass here means the next one is for another problem
          router.refresh();
          focusNext.current = startRef;
        }}
      />
    );
  }

  // A pressed Submit shows as locked while the request is out
  const shown = stage === "running" && submittedAt !== null ? "locked" : stage;
  const tests: TestsState = run?.run
    ? "done"
    : testing || held === null
      ? "running"
      : held;

  return (
    <div className="flex flex-col gap-8">
      {intro}
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <CodeRehearsalStage
        stage={shown}
        run={run}
        lockedAt={run?.lockedAt ?? submittedAt}
        now={now}
        minutes={minutes}
        blocked={blocked}
        chapter={chapter}
        past={past}
        draft={draft}
        errors={flagged}
        offered={offered}
        language={language}
        code={code}
        nonce={nonce}
        full={full}
        unkept={unkept}
        opened={opened}
        tests={tests}
        busy={busy}
        problem={problem}
        notice={notice}
        refs={{
          startRef,
          planRef,
          costRef,
          answerRef,
          lockedRef,
          resultRef,
          editorRef,
          plainRef,
        }}
        onStart={() => void start()}
        onDraft={(next) => {
          const merged = { ...draft, ...next };
          setDraft(merged);
          // An error clears once its field is filled, and none is added before the next try
          const found = checkApproach(merged);
          setFlagged((now) => ({
            ...(now.plan && found.plan ? { plan: found.plan } : {}),
            ...(now.cost && found.cost ? { cost: found.cost } : {}),
          }));
        }}
        onOpen={() => void openEditor()}
        onLanguage={pickLanguage}
        onCode={edit}
        onFull={() => setFull(true)}
        onSubmit={() => {
          if (stage === "running") setSubmittedAt(clock());
          void submit();
        }}
        onDebrief={() => {
          if (run?.run) {
            setDebriefSaved(false);
            setDebriefing(true);
          }
        }}
      />
    </div>
  );
}

interface StageProps {
  stage: ReturnType<typeof codeStage>;
  run: CodeRun | null;
  /** When the answer locked, or when Submit was pressed while that's on its way */
  lockedAt: number | null;
  now: number;
  minutes: number;
  blocked?: RehearsalBlock | null;
  chapter: ChapterLink;
  past: PastRun[];
  draft: Approach;
  errors: ApproachErrors;
  offered: CodeLanguage[];
  language: CodeLanguage;
  code: string;
  nonce?: string;
  full?: boolean;
  /** The last draft was too long for the server to keep */
  unkept?: boolean;
  /** The editor opened in this visit, so it takes the cursor */
  opened?: boolean;
  tests: TestsState;
  /** Waiting on the server to start or to open the editor */
  busy?: boolean;
  problem?: string | null;
  notice?: string | null;
  refs?: {
    startRef: RefObject<HTMLHeadingElement | null>;
    planRef: RefObject<HTMLTextAreaElement | null>;
    costRef: RefObject<HTMLInputElement | null>;
    answerRef: RefObject<HTMLHeadingElement | null>;
    lockedRef: RefObject<HTMLHeadingElement | null>;
    resultRef: RefObject<HTMLHeadingElement | null>;
    editorRef: RefObject<CodeEditorHandle | null>;
    plainRef: RefObject<HTMLTextAreaElement | null>;
  };
  onStart: () => void;
  onDraft: (next: Partial<Approach>) => void;
  onOpen: () => void;
  onLanguage: (language: CodeLanguage) => void;
  onCode: (code: string) => void;
  onFull: () => void;
  onSubmit: () => void;
  onDebrief: () => void;
}

function Timer({ left, running }: { left: number; running: boolean }) {
  return (
    <p role="timer">
      <span className="font-mono text-body">{clock(left)}</span>
      {running && <span className="text-small text-secondary"> left</span>}
    </p>
  );
}

/** A short error under a label, read first by screen readers as an error */
function FieldError({ id, text }: { id: string; text?: string }) {
  if (!text) return null;
  return (
    <p id={id} className="text-small text-danger">
      <span className="sr-only">Error: </span>
      {text}
    </p>
  );
}

/** The approach once the editor has opened, which stays above the code */
function ApproachLocked({ approach }: { approach: Approach | null }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="text-h3">
        Your approach
      </h3>
      {approach ? (
        <>
          <p className="text-body whitespace-pre-wrap">{approach.plan}</p>
          <p className="text-body">{approach.cost}</p>
          <p className="text-small text-secondary">
            Locked when you opened the editor.
          </p>
        </>
      ) : (
        <p className="text-small text-secondary">
          The clock ran out before the editor opened.
        </p>
      )}
    </section>
  );
}

/** What each stage shows, kept apart from the clock so it can be tested */
export function CodeRehearsalStage(props: StageProps) {
  const { stage, run, now, minutes, refs, errors } = props;
  const id = useId();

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
            One go at a problem you haven't solved, from a chapter you've
            practised. The clock keeps running like it would in the room.
          </p>
          <p>What's different from practice:</p>
          <ul className="flex list-disc flex-col gap-2 pl-5 marker:text-secondary">
            <li>
              Your approach comes first. You type your plan and its time and
              space cost, and then the editor opens.
            </li>
            <li>There are no hints, and the editor doesn't autocomplete.</li>
            <li>
              The tests stay hidden. They run once, when you submit or when
              time's up.
            </li>
          </ul>
          <p className="text-small text-secondary">
            Your answer and result are saved to your account. Results show under
            Past rehearsals below, and they don't change your skill levels.
          </p>
          {props.blocked ? (
            <>
              <Alert tone="info">{BLOCKED_TEXT[props.blocked]}</Alert>
              {props.blocked === "solved" && (
                <div className="flex justify-end">
                  <Link
                    href={props.chapter.href}
                    className={`${buttonClass("secondary")} w-full sm:w-60`}
                  >
                    Back to the chapter
                  </Link>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="flex justify-end">
                <Button
                  type="button"
                  waiting={props.busy}
                  onClick={() => !props.busy && props.onStart()}
                  className="w-full sm:w-60"
                >
                  Start rehearsal
                </Button>
              </div>
              {props.problem && <Alert tone="danger">{props.problem}</Alert>}
            </>
          )}
        </section>
        <PastRehearsals
          rehearsals={{ current: null, past: props.past }}
          now={now}
        />
      </div>
    );
  }

  const left = secondsLeft({ ...run, lockedAt: props.lockedAt }, now);

  if (stage === "approach") {
    return (
      <section
        aria-labelledby={`${id}-approach`}
        className="flex flex-col gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id={`${id}-approach`} className="text-h2">
            Your approach
          </h2>
          <Timer left={left} running />
        </div>
        <p className="text-small text-secondary">
          Say how you'd solve it before you write any code, like you would out
          loud in the room. A rough plan is fine.
        </p>
        <div className="flex flex-col gap-2">
          <label htmlFor={`${id}-plan`} className="text-small font-semibold">
            Plan
          </label>
          <FieldError id={`${id}-plan-error`} text={errors.plan} />
          <textarea
            id={`${id}-plan`}
            ref={refs?.planRef}
            value={props.draft.plan}
            rows={4}
            aria-required="true"
            aria-invalid={errors.plan ? true : undefined}
            aria-describedby={errors.plan ? `${id}-plan-error` : undefined}
            onChange={(event) => props.onDraft({ plan: event.target.value })}
            className={`focus-ring min-h-30 resize-y border bg-card p-3 text-body ${
              errors.plan ? "border-danger" : "border-border"
            }`}
          />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor={`${id}-cost`} className="text-small font-semibold">
            Time and space cost
          </label>
          <FieldError id={`${id}-cost-error`} text={errors.cost} />
          <input
            id={`${id}-cost`}
            ref={refs?.costRef}
            type="text"
            value={props.draft.cost}
            autoComplete="off"
            aria-required="true"
            aria-invalid={errors.cost ? true : undefined}
            aria-describedby={errors.cost ? `${id}-cost-error` : undefined}
            onChange={(event) => props.onDraft({ cost: event.target.value })}
            className={`focus-ring h-control border bg-card px-3 text-body ${
              errors.cost ? "border-danger" : "border-border"
            }`}
          />
        </div>
        <p className="text-small text-secondary">
          Your approach locks when the editor opens, and it stays above your
          code.
        </p>
        <div className="flex justify-end">
          <Button
            type="button"
            waiting={props.busy}
            onClick={() => !props.busy && props.onOpen()}
            className="w-full sm:w-60"
          >
            Open the editor
          </Button>
        </div>
        {props.problem && <Alert tone="danger">{props.problem}</Alert>}
      </section>
    );
  }

  if (stage === "running") {
    return (
      <div className="flex flex-col gap-6">
        <ApproachLocked approach={run.approach} />
        <section
          aria-labelledby={`${id}-answer`}
          className="flex flex-col gap-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2
              id={`${id}-answer`}
              ref={refs?.answerRef}
              tabIndex={-1}
              className="text-h2 focus:outline-none"
            >
              Your answer
            </h2>
            <Timer left={left} running />
          </div>
          <p className="text-small text-secondary">
            Your answer locks when the clock reaches 0:00. The tests stay hidden
            until you submit.
          </p>
          <CodeBox
            id={id}
            offered={props.offered}
            language={props.language}
            onLanguage={props.onLanguage}
            labelledBy={`${id}-answer`}
            code={props.code}
            onChange={props.onCode}
            nonce={props.nonce}
            max={MAX_REHEARSAL_CODE}
            full={
              props.unkept
                ? DRAFT_TOO_LONG
                : props.full
                  ? "Your code has reached a rehearsal's limit of 12,000 characters, so the rest wasn't added."
                  : null
            }
            onFull={props.onFull}
            editorRef={refs?.editorRef}
            plainRef={refs?.plainRef}
            focusWhenReady={props.opened}
          />
          <div className="flex justify-end">
            <Button
              type="button"
              onClick={props.onSubmit}
              className="w-full sm:w-60"
            >
              Submit and run tests
            </Button>
          </div>
          {props.problem && <Alert tone="danger">{props.problem}</Alert>}
        </section>
      </div>
    );
  }

  const { tests } = props;
  const outOfTime = props.lockedAt === null || props.lockedAt >= run.endsAt;
  const result = run.run;
  const done = tests === "done" && result !== null;
  const missed = done && result.passed < result.total;
  const when = outOfTime ? "when the clock reached 0:00" : "when you submitted";

  return (
    <div className="flex flex-col gap-6">
      <ApproachLocked approach={run.approach} />
      <section aria-labelledby={`${id}-locked`} className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2
            id={`${id}-locked`}
            ref={refs?.lockedRef}
            tabIndex={-1}
            className="text-h2 focus:outline-none"
          >
            {outOfTime ? "Time's up" : `Finished with ${clock(left)} to spare`}
          </h2>
          {outOfTime && <Timer left={0} running={false} />}
        </div>
        <p id={`${id}-locked-note`} className="text-small text-secondary">
          {done
            ? "Your answer is locked, so the tests ran on what's on the page, not what you meant to add."
            : "Your answer is locked. The tests run once on what's on the page."}
        </p>
        <textarea
          aria-labelledby={`${id}-locked`}
          aria-describedby={`${id}-locked-note`}
          value={props.code}
          readOnly
          spellCheck={false}
          rows={16}
          className="focus-ring min-h-80 resize-y border border-border bg-sunken p-3 font-mono text-code"
        />
      </section>

      {props.notice && <Alert tone="info">{props.notice}</Alert>}

      {done ? (
        <section
          aria-labelledby={`${id}-result`}
          className="flex flex-col gap-3"
        >
          <h3
            id={`${id}-result`}
            ref={refs?.resultRef}
            tabIndex={-1}
            className="text-h3 focus:outline-none"
          >
            {result.total === 0
              ? "Your code didn't run"
              : `${result.passed} of ${result.total} cases passed`}
          </h3>
          {result.total > 0 && (
            <CountSquares filled={result.passed} total={result.total} />
          )}
          {result.message && (
            <pre className="overflow-x-auto border border-danger bg-card p-3 font-mono text-small whitespace-pre-wrap">
              {result.message}
            </pre>
          )}
          <p className="text-small text-secondary">
            The hidden tests ran once, {when}.
            {missed && " The Debrief shows the cases that didn't pass."}
          </p>
        </section>
      ) : tests === "running" ? (
        <section
          aria-labelledby={`${id}-testing`}
          className="flex flex-col gap-3"
        >
          <h3 id={`${id}-testing`} className="text-h3">
            Running the hidden tests
          </h3>
          <p role="status" className="text-small text-secondary">
            This takes a few seconds. Your answer is locked.
          </p>
        </section>
      ) : tests === "not-run" ? (
        <Alert tone="danger">
          The hidden tests couldn't run just now. Your answer is locked and
          saved. Try them again in a moment.
        </Alert>
      ) : (
        props.problem && <Alert tone="danger">{props.problem}</Alert>
      )}

      <div className="flex justify-end">
        {tests === "not-run" || tests === "unsent" ? (
          <Button
            type="button"
            onClick={props.onSubmit}
            className="w-full sm:w-60"
          >
            {tests === "unsent" ? "Submit it again" : "Run the tests again"}
          </Button>
        ) : (
          <Button
            type="button"
            waiting={!done}
            onClick={() => done && props.onDebrief()}
            className="w-full sm:w-60"
          >
            Finish and debrief
          </Button>
        )}
      </div>
    </div>
  );
}
