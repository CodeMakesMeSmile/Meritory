"use client";

import type { CodeLanguage } from "@meritory/contracts";
import {
  type ComponentProps,
  type ComponentType,
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import type { CodeEditor, CodeEditorHandle } from "@/components/code-editor";
import { INDENT, LANGUAGE_NAMES, MAX_CODE } from "@/lib/code";

const LANGUAGES = Object.keys(LANGUAGE_NAMES) as CodeLanguage[];

/** The runner's languages the exercise ships, or all of them when it lists none it can run */
export function offeredLanguages(
  listed: readonly string[] | undefined,
): CodeLanguage[] {
  if (!listed) return LANGUAGES;
  const offered = LANGUAGES.filter((language) => listed.includes(language));
  return offered.length > 0 ? offered : LANGUAGES;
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

/** The language pick and the editor, which practice and a rehearsal both write in */
export function CodeBox({
  id,
  offered,
  language,
  onLanguage,
  disabled,
  note,
  labelledBy,
  code,
  onChange,
  nonce,
  max = MAX_CODE,
  full,
  onFull,
  editorRef,
  plainRef,
  focusWhenReady,
}: {
  /** Starts the ids of the label and the key hint */
  id: string;
  offered: CodeLanguage[];
  language: CodeLanguage;
  onLanguage: (language: CodeLanguage) => void;
  /** While a run is going, so the language can't change under it */
  disabled?: boolean;
  /** What to fill in and where it's kept, which also names the editor */
  note?: string;
  /** What names the editor when there's no note */
  labelledBy?: string;
  code: string;
  onChange: (code: string) => void;
  /** This request's CSP nonce, for the editor's style sheets */
  nonce?: string;
  max?: number;
  /** Said once the code reaches the cap, empty until then */
  full: string | null;
  onFull: () => void;
  editorRef?: RefObject<CodeEditorHandle | null>;
  plainRef?: RefObject<HTMLTextAreaElement | null>;
  /** Puts the cursor in the editor once it has loaded */
  focusWhenReady?: boolean;
}) {
  const editor = useEditor();
  const leaving = useRef(false);
  const ownPlain = useRef<HTMLTextAreaElement>(null);
  const plain = plainRef ?? ownPlain;
  const failed = editor.status === "failed";

  // The editor takes the cursor itself, so only the plain box needs it here
  useEffect(() => {
    if (focusWhenReady && failed) plain.current?.focus();
  }, [focusWhenReady, failed, plain]);
  const label = note ? `${id}-label` : labelledBy;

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
    const box = event.currentTarget;
    const indent = INDENT[language];
    // insertText keeps the browser's undo history
    if (!document.execCommand("insertText", false, indent)) {
      const { selectionStart: start, selectionEnd: end, value } = box;
      onChange(value.slice(0, start) + indent + value.slice(end));
      requestAnimationFrame(() => {
        box.selectionStart = box.selectionEnd = start + indent.length;
      });
    }
  }

  return (
    <>
      <fieldset disabled={disabled} className="flex flex-wrap gap-3">
        <legend className="mb-2 text-small text-secondary">Language</legend>
        {offered.map((option) => (
          <label
            key={option}
            className={`flex h-control cursor-pointer items-center has-disabled:cursor-progress has-disabled:text-secondary gap-3 border px-4 has-focus-visible:shadow-(--focus-ring) ${
              language === option ? "border-accent bg-sunken" : "border-border"
            }`}
          >
            <input
              type="radio"
              name={`${id}-language`}
              checked={language === option}
              onChange={() => onLanguage(option)}
              className="size-4 shrink-0 accent-(--color-accent-default)"
            />
            <span className="text-body">{LANGUAGE_NAMES[option]}</span>
          </label>
        ))}
      </fieldset>
      {note && (
        <p id={`${id}-label`} className="text-small text-secondary">
          {note}
        </p>
      )}
      {editor.status === "ready" ? (
        <editor.Editor
          ref={editorRef}
          code={code}
          language={language}
          nonce={nonce}
          labelledBy={label ?? ""}
          describedBy={`${id}-keys`}
          onChange={onChange}
          onFull={onFull}
          max={max}
          focused={focusWhenReady}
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
          ref={plain}
          aria-labelledby={label}
          aria-describedby={`${id}-keys`}
          value={code}
          maxLength={max}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          wrap="off"
          onKeyDown={onKeyDown}
          onChange={(event) => onChange(event.target.value)}
          rows={16}
          className="focus-ring min-h-80 resize-y border border-border bg-card p-3 font-mono text-code"
        />
      )}
      {full && (
        <p role="status" className="text-small">
          {full}
        </p>
      )}
      <p id={`${id}-keys`} className="text-small text-secondary">
        Tab indents. To leave the box, press Esc, then Tab.
      </p>
    </>
  );
}
