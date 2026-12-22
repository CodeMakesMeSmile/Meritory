"use client";

import type { CodeLanguage, CodeRunResponse } from "@meritory/contracts";
import { useRouter } from "next/navigation";
import {
  type ComponentProps,
  type ComponentType,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Alert } from "@/components/alert";
import { Button } from "@/components/button";
import type { CodeEditor, CodeEditorHandle } from "@/components/code-editor";
import { CountSquares } from "@/components/count-squares";
import type { ChapterLink } from "@/components/read-chapter";
import { useActiveTime } from "@/lib/active-time";
import {
  CODE_RUN_ERRORS,
  type CodingExercise,
  INDENT,
  LANGUAGE_NAMES,
  MAX_CODE,
  readCode,
  runCode,
  runCounter,
  runProblem,
  starterCode,
  summary,
  takeOldLanguage,
  writeCode,
} from "@/lib/code";
import {
  type DebriefAnswers,
  durationText,
  NO_ANSWERS,
  readOpenDebrief,
  writeOpenDebrief,
} from "@/lib/debrief";
import type { Rubric, Scores } from "@/lib/practice";
import { listPractice, startPractice } from "@/lib/practice-api";
import { saveSettings } from "@/lib/recall-api";
import { Debrief, type DebriefRun, type MixedReveal } from "./debrief";

const LANGUAGES = Object.keys(LANGUAGE_NAMES) as CodeLanguage[];

/** The runner's languages the exercise ships, or all of them when it lists none it can run */
export function offeredLanguages(
  listed: readonly string[] | undefined,
): CodeLanguage[] {
  if (!listed) return LANGUAGES;
  const offered = LANGUAGES.filter((language) => listed.includes(language));
  return offered.length > 0 ? offered : LANGUAGES;
}

const STATUS = {
  pass: { label: "Passed", className: "text-success" },
  fail: { label: "Failed", className: "text-danger" },
  error: { label: "Error", className: "text-danger" },
} as const;

/** Write an answer in the browser, then check it against the exercise's cases */
export function CodePractice({
  trackId,
  chapterId,
  exerciseId,
  signature,
  languages,
  preferred,
  nonce,
  rubric,
  requires,
  chapter,
  intro,
  mixed,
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
  rubric: Rubric;
  requires: string[];
  chapter: ChapterLink;
  /** The statement, which the Debrief replaces */
  intro: ReactNode;
  /** Set for mixed practice, which keeps its sessions and drafts apart */
  mixed?: MixedReveal;
}) {
  const router = useRouter();
  const local = mixed ? "mixed" : "practice";
  // Kept apart from the chapter page's, so a draft there doesn't give the pattern away
  const draftTrack = mixed ? `mixed.${trackId}` : trackId;
  const offered = useMemo(() => offeredLanguages(languages), [languages]);
  const [language, setLanguage] = useState<CodeLanguage>("typescript");
  const [code, setCode] = useState(() => starterCode(signature, "typescript"));
  const [loaded, setLoaded] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<CodeRunResponse | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [runs] = useState(runCounter);
  // The session runs are saved to, started by the first run
  const session = useRef<string | null>(null);
  const leaving = useRef(false);
  const resultRef = useRef<HTMLHeadingElement>(null);
  const [full, setFull] = useState(false);
  // The last saved run, which the Debrief leads with
  const [lastRun, setLastRun] = useState<DebriefRun | null>(null);
  const [debriefing, setDebriefing] = useState(false);
  const [answers, setAnswers] = useState<DebriefAnswers>(NO_ANSWERS);
  const [scores, setScores] = useState<Scores>({});
  const [needsRun, setNeedsRun] = useState(false);
  const active = useActiveTime(trackId, exerciseId, local);
  const editor = useEditor();
  const editorRef = useRef<CodeEditorHandle>(null);
  const plainRef = useRef<HTMLTextAreaElement>(null);
  const id = useId();

  useEffect(() => {
    // A run for the exercise before this one isn't about this code
    runs.cancel();
    session.current = null;
    setRunning(false);
    setResult(null);
    setProblem(null);
    // A pick kept in this browser before Settings moves there once
    const old = takeOldLanguage();
    if (old && old !== preferred) void saveSettings({ codeLanguage: old });
    const start = old ?? preferred;
    const saved = offered.includes(start)
      ? start
      : (offered[0] ?? "typescript");
    setLanguage(saved);
    setCode(
      readCode(draftTrack, exerciseId, saved) ?? starterCode(signature, saved),
    );
    setLoaded(true);
  }, [runs, trackId, draftTrack, exerciseId, signature, offered, preferred]);

  useEffect(() => {
    let live = true;
    setLastRun(null);
    setDebriefing(false);
    const open = readOpenDebrief(trackId, exerciseId, local);
    // The open session's last run, so Finish and debrief works after a reload
    void listPractice(trackId, exerciseId).then((listed) => {
      if (!live || !listed.ok) return;
      const resumed = listed.value.open.find(
        (s) => s.mode === "practice" && s.mixed === (local === "mixed"),
      );
      const last = resumed?.runs.at(-1);
      if (!resumed || !last) {
        if (open) writeOpenDebrief(trackId, exerciseId, local, null);
        return;
      }
      session.current = resumed.id;
      active.attach(resumed.id);
      // A run made while this loaded is newer
      setLastRun((now) => now ?? { ...last, ranAt: new Date(last.ranAt) });
      if (open?.sessionId === resumed.id) {
        setAnswers(open.answers);
        setScores(open.scores);
        setDebriefing(true);
      } else if (open) {
        writeOpenDebrief(trackId, exerciseId, local, null);
      }
    });
    return () => {
      live = false;
    };
  }, [active, trackId, exerciseId, local]);

  // Kept while it's open, so a reload or a failed save loses nothing
  useEffect(() => {
    if (!debriefing || !session.current) return;
    writeOpenDebrief(trackId, exerciseId, local, {
      sessionId: session.current,
      answers,
      scores,
    });
  }, [debriefing, answers, scores, trackId, exerciseId, local]);

  useEffect(() => {
    if (!loaded) return;
    // Untouched starter code isn't worth keeping
    const fresh = code === starterCode(signature, language);
    writeCode(draftTrack, exerciseId, language, fresh ? null : code);
  }, [loaded, draftTrack, exerciseId, language, signature, code]);

  function pickLanguage(next: CodeLanguage) {
    runs.cancel();
    setRunning(false);
    // Only this exercise switches, and Settings keeps the language every exercise starts in
    setLanguage(next);
    setCode(
      readCode(draftTrack, exerciseId, next) ?? starterCode(signature, next),
    );
    setResult(null);
    setProblem(null);
    setConfirmReset(false);
    setFull(false);
  }

  function edit(next: string) {
    setCode(next);
    if (next.length < MAX_CODE) setFull(false);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Escape") {
      leaving.current = true;
      return;
    }
    if (event.key !== "Tab" || leaving.current) {
      leaving.current = false;
      return;
    }
    if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey)
      return;
    event.preventDefault();
    const editor = event.currentTarget;
    const indent = INDENT[language];
    // insertText keeps the browser's undo history
    if (!document.execCommand("insertText", false, indent)) {
      const { selectionStart: start, selectionEnd: end, value } = editor;
      const next = value.slice(0, start) + indent + value.slice(end);
      setCode(next);
      requestAnimationFrame(() => {
        editor.selectionStart = editor.selectionEnd = start + indent.length;
      });
    }
  }

  async function run() {
    if (running) return;
    const current = runs.start();
    setRunning(true);
    setProblem(null);
    setResult(null);
    if (!session.current) {
      const started = await startPractice({
        id: crypto.randomUUID(),
        trackId,
        chapterId,
        exerciseId,
        mode: "practice",
        ...(mixed ? { mixed: true } : {}),
      });
      if (!runs.isLatest(current)) return;
      if (!started.ok) {
        setRunning(false);
        setProblem(runProblem(started));
        return;
      }
      session.current = started.value.id;
      active.attach(started.value.id);
    }
    const outcome = await runCode({
      sessionId: session.current,
      trackId,
      chapterId,
      exerciseId,
      language,
      code,
    });
    if (!runs.isLatest(current)) return;
    setRunning(false);
    if (outcome.ok) {
      setResult(outcome.result);
      const { run: saved, tests, message } = outcome.result;
      if (saved) {
        const messages = new Map(tests.map((t) => [t.name, t.message]));
        setLastRun({
          ...saved,
          tests: saved.tests.map((t) => ({
            ...t,
            message: messages.get(t.name),
          })),
          message,
          ranAt: new Date(saved.ranAt),
        });
        setNeedsRun(false);
      }
      if (tests.length > 0 && tests.every((t) => t.status === "pass")) {
        active.markFirstPass();
      }
      // After the results render
      window.setTimeout(() => resultRef.current?.focus(), 0);
    } else {
      // The next run starts a new session
      if (
        outcome.code === CODE_RUN_ERRORS.sessionFinished ||
        outcome.code === CODE_RUN_ERRORS.noSession
      ) {
        session.current = null;
        // Its run can't be debriefed any more
        setLastRun(null);
      }
      setProblem(runProblem(outcome));
    }
  }

  function reset() {
    runs.cancel();
    setRunning(false);
    writeCode(draftTrack, exerciseId, language, null);
    setCode(starterCode(signature, language));
    setResult(null);
    setProblem(null);
    setConfirmReset(false);
    setFull(false);
    editorRef.current?.focus();
    plainRef.current?.focus();
  }

  const passed = result?.tests.filter((t) => t.status === "pass").length ?? 0;

  function finish() {
    if (running) return;
    if (!lastRun || !session.current) {
      setNeedsRun(true);
      return;
    }
    runs.cancel();
    setConfirmReset(false);
    setDebriefing(true);
  }

  function closeDebrief() {
    setDebriefing(false);
    writeOpenDebrief(trackId, exerciseId, local, null);
  }

  // A new session, from the starter code, once a Debrief has saved
  function practiceAgain() {
    // Mixed practice serves its next pick instead
    if (mixed) {
      router.refresh();
      return;
    }
    session.current = null;
    setLastRun(null);
    setAnswers(NO_ANSWERS);
    setScores({});
    setDebriefing(false);
    reset();
  }

  if (debriefing && lastRun && session.current) {
    const firstPass = active.firstPass();
    const used = active.now();
    return (
      <Debrief
        kind="coding"
        rubric={rubric}
        requires={requires}
        sessionId={session.current}
        scores={scores}
        onScore={(id, level) => setScores((now) => ({ ...now, [id]: level }))}
        run={lastRun}
        answers={answers}
        onAnswers={setAnswers}
        time={{
          heading:
            firstPass !== null
              ? `First passing run after ${durationText(firstPass)}`
              : // A pass this browser didn't time, such as one from another device
                lastRun.total > 0 && lastRun.passed === lastRun.total
                ? `Every case passed within ${durationText(used)}`
                : `No passing run in ${durationText(used)}`,
          note: "Counted only while this page was open and you were typing or clicking.",
        }}
        extra={{
          activeSeconds: used,
          ...(firstPass === null ? {} : { firstPassSeconds: firstPass }),
        }}
        activeNow={() => active.now()}
        chapter={chapter}
        onBack={closeDebrief}
        onEnded={(problem) => {
          // The next run starts a new session
          session.current = null;
          setLastRun(null);
          closeDebrief();
          setProblem(`${problem} Run the tests again to start a new session.`);
        }}
        onSaved={() => {
          writeOpenDebrief(trackId, exerciseId, local, null);
          active.reset();
        }}
        onPracticeAgain={practiceAgain}
        mixed={mixed}
      />
    );
  }

  return (
    <div className="flex flex-col gap-8">
      {intro}
      <section
        aria-labelledby={`${id}-heading`}
        className="flex flex-col gap-3"
      >
        <h2 id={`${id}-heading`} className="text-h2">
          Your answer
        </h2>
        <fieldset disabled={running} className="flex flex-wrap gap-3">
          <legend className="mb-2 text-small text-secondary">Language</legend>
          {offered.map((option) => (
            <label
              key={option}
              className={`flex h-control cursor-pointer items-center has-disabled:cursor-progress has-disabled:text-secondary gap-3 border px-4 has-focus-visible:shadow-(--focus-ring) ${
                language === option
                  ? "border-accent bg-sunken"
                  : "border-border"
              }`}
            >
              <input
                type="radio"
                name={`${id}-language`}
                checked={language === option}
                onChange={() => pickLanguage(option)}
                className="size-4 shrink-0 accent-(--color-accent-default)"
              />
              <span className="text-body">{LANGUAGE_NAMES[option]}</span>
            </label>
          ))}
        </fieldset>
        <p id={`${id}-label`} className="text-small text-secondary">
          Fill in the {LANGUAGE_NAMES[language]} below. Your draft stays in this
          browser, and each test run is saved to your account.
        </p>
        {editor.status === "ready" ? (
          <editor.Editor
            ref={editorRef}
            code={code}
            language={language}
            nonce={nonce}
            labelledBy={`${id}-label`}
            describedBy={`${id}-keys`}
            onChange={edit}
            onFull={() => setFull(true)}
          />
        ) : editor.status === "loading" ? (
          // The code as it will look, so nothing moves when the editor arrives
          <pre
            aria-busy="true"
            className="max-h-[70vh] min-h-80 overflow-auto border border-border bg-card p-3 font-mono text-code whitespace-pre-wrap"
          >
            {code}
          </pre>
        ) : (
          <textarea
            id={`${id}-code`}
            ref={plainRef}
            aria-labelledby={`${id}-label`}
            aria-describedby={`${id}-keys`}
            value={code}
            maxLength={MAX_CODE}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            wrap="off"
            onKeyDown={onKeyDown}
            onChange={(event) => edit(event.target.value)}
            rows={16}
            className="focus-ring min-h-80 resize-y border border-border bg-card p-3 font-mono text-code"
          />
        )}
        {full && (
          <p role="status" className="text-small">
            Your code has reached the 64 KB limit, so the rest wasn't added.
          </p>
        )}
        <p id={`${id}-keys`} className="text-small text-secondary">
          Tab indents. To leave the box, press Esc, then Tab.
        </p>
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
          {confirmReset ? (
            <>
              <span className="text-small">
                Start over from the empty code?
              </span>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setConfirmReset(false)}
              >
                Keep my code
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={running}
                onClick={reset}
              >
                Start over
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="secondary"
              disabled={running}
              onClick={() => setConfirmReset(true)}
              className="w-full sm:w-48"
            >
              Start over
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            waiting={!lastRun}
            disabled={running}
            onClick={finish}
            aria-describedby={needsRun ? `${id}-needs-run` : undefined}
            className="w-full sm:w-48"
          >
            Finish and debrief
          </Button>
          {/* First on a phone, where the buttons stack */}
          <Button
            type="button"
            onClick={run}
            disabled={running}
            className="-order-1 w-full sm:order-none sm:w-48"
          >
            {running ? "Running tests" : "Run tests"}
          </Button>
        </div>
        {needsRun && !lastRun && (
          <p
            id={`${id}-needs-run`}
            role="status"
            className="text-small sm:text-right"
          >
            Run the tests first.
          </p>
        )}
        {problem && <Alert tone="danger">{problem}</Alert>}
      </section>

      {result && (
        <section
          aria-labelledby={`${id}-result`}
          className="flex flex-col gap-4"
        >
          <h2
            id={`${id}-result`}
            ref={resultRef}
            tabIndex={-1}
            className="text-h2 focus:outline-none"
          >
            {summary(result)}
          </h2>
          {result.tests.length > 0 && (
            <CountSquares filled={passed} total={result.tests.length} />
          )}
          {result.message && (
            <pre className="overflow-x-auto border border-danger bg-card p-3 font-mono text-small whitespace-pre-wrap">
              {result.message}
            </pre>
          )}
          {result.tests.length > 0 && (
            <ol className="flex flex-col border-t border-border">
              {result.tests.map((test) => (
                <li
                  key={test.name}
                  className="grid grid-cols-[4rem_1fr] items-baseline gap-x-3 gap-y-1 border-b border-border py-3"
                >
                  <span
                    className={`text-small font-semibold ${STATUS[test.status].className}`}
                  >
                    {STATUS[test.status].label}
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
        </section>
      )}
    </div>
  );
}

type Editor = typeof CodeEditor;

/** Loads CodeMirror after the page, and falls back to a plain box if it can't */
function useEditor():
  | { status: "loading" | "failed" }
  | { status: "ready"; Editor: ComponentType<ComponentProps<Editor>> } {
  const [loaded, setLoaded] = useState<Editor | "failed" | null>(null);
  useEffect(() => {
    let live = true;
    import("@/components/code-editor").then(
      (module) => live && setLoaded(() => module.CodeEditor),
      () => live && setLoaded("failed"),
    );
    return () => {
      live = false;
    };
  }, []);
  if (loaded === "failed") return { status: "failed" };
  if (!loaded) return { status: "loading" };
  return { status: "ready", Editor: loaded };
}
