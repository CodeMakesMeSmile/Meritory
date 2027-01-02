import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";
import {
  Compartment,
  EditorState,
  type Extension,
  type TransactionSpec,
} from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import type { CodeLanguage } from "@meritory/contracts";
import { INDENT, MAX_CODE } from "./code";

interface Change {
  from: number;
  to: number;
  insert: string;
}

/** Cuts a change that would pass the cap down to what fits, or null when it can't be cut */
export function capChange(
  docLength: number,
  changes: readonly Change[],
  max = MAX_CODE,
): Change | null {
  const [only] = changes;
  if (changes.length !== 1 || !only) return null;
  const room = max - (docLength - (only.to - only.from));
  if (room <= 0 || only.insert.length === 0) return null;
  return { ...only, insert: only.insert.slice(0, room) };
}

/** Holds the document to the cap and says when something was left out */
function codeCap(onFull: () => void, max: number): Extension {
  return EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || tr.newDoc.length <= max) return tr;
    const changes: Change[] = [];
    tr.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
      changes.push({ from, to, insert: inserted.toString() });
    });
    // Told after the filter, so nothing updates in the middle of a transaction
    queueMicrotask(onFull);
    const capped = capChange(tr.startState.doc.length, changes, max);
    if (!capped) return [];
    const spec: TransactionSpec = {
      changes: capped,
      selection: { anchor: capped.from + capped.insert.length },
      scrollIntoView: true,
    };
    return spec;
  });
}

// Ink only: weight and the secondary grey carry the syntax, never colour
const inkHighlight = HighlightStyle.define([
  {
    tag: [
      tags.keyword,
      tags.controlKeyword,
      tags.definitionKeyword,
      tags.moduleKeyword,
      tags.operatorKeyword,
      tags.modifier,
      tags.self,
      tags.null,
      tags.bool,
      tags.atom,
    ],
    fontWeight: "600",
  },
  {
    tag: [
      tags.typeName,
      tags.className,
      tags.namespace,
      tags.number,
      tags.string,
      tags.special(tags.string),
      tags.regexp,
      tags.comment,
      tags.lineComment,
      tags.blockComment,
      tags.docComment,
    ],
    color: "var(--color-text-secondary)",
  },
  { tag: tags.invalid, color: "var(--color-status-danger)" },
]);

// See-through fills, so the text selection still shows on the active line
const activeLine = "color-mix(in srgb, var(--color-bg-track) 45%, transparent)";
const selection =
  "color-mix(in srgb, var(--color-accent-default) 18%, transparent)";

const inkTheme = EditorView.theme({
  "&": {
    color: "var(--color-text-primary)",
    backgroundColor: "var(--color-bg-card)",
    border: "1px solid var(--color-border-default)",
    borderRadius: "var(--radius-control)",
    maxHeight: "70vh",
  },
  // High contrast mode drops the shadow but shows a transparent outline
  "&.cm-focused": {
    outline: "2px solid transparent",
    outlineOffset: "2px",
    borderColor: "var(--color-accent-default)",
    boxShadow: "inset 0 0 0 1px var(--color-accent-default)",
  },
  ".cm-scroller": {
    overflow: "auto",
    fontFamily: "var(--font-mono)",
    fontSize: "var(--type-code-size)",
    lineHeight: "var(--type-code-line-height)",
  },
  ".cm-content, .cm-gutter": { minHeight: "20rem" },
  ".cm-content": {
    padding: "var(--space-3) 0",
    caretColor: "var(--color-text-primary)",
  },
  ".cm-line": { padding: "0 var(--space-3)" },
  ".cm-gutters": {
    backgroundColor: "transparent",
    color: "var(--color-text-secondary)",
    border: "none",
    paddingLeft: "var(--space-3)",
  },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: activeLine },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "var(--color-text-primary)",
  },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
    { backgroundColor: selection },
  "&.cm-focused .cm-matchingBracket": {
    backgroundColor: "transparent",
    outline: "1px solid var(--color-text-secondary)",
  },
  "&.cm-focused .cm-nonmatchingBracket": {
    backgroundColor: "transparent",
    color: "var(--color-status-danger)",
  },
});

// Each language loads on its own, so the page fetches only the one in use
const languageSlot = new Compartment();
const loaded = new Map<CodeLanguage, Extension>();

export async function loadLanguage(language: CodeLanguage): Promise<Extension> {
  const known = loaded.get(language);
  if (known) return known;
  const support =
    language === "python"
      ? (await import("@codemirror/lang-python")).python()
      : (await import("@codemirror/lang-javascript")).javascript({
          typescript: true,
        });
  loaded.set(language, support);
  return support;
}

/** Turns on a language's highlighting once its code has loaded */
export function showLanguage(view: EditorView, support: Extension) {
  view.dispatch({ effects: languageSlot.reconfigure(support) });
}

export interface EditorOptions {
  language: CodeLanguage;
  /** The page's CSP nonce, which the editor's style sheets need */
  nonce?: string;
  labelledBy: string;
  describedBy: string;
  onChange: (code: string) => void;
  onFull: () => void;
  max?: number;
}

/** Everything the coding page's editor turns on, and nothing it doesn't use */
export function editorExtensions(options: EditorOptions): Extension[] {
  const { language } = options;
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    indentOnInput(),
    bracketMatching(),
    highlightActiveLine(),
    syntaxHighlighting(inkHighlight),
    languageSlot.of(loaded.get(language) ?? []),
    indentUnit.of(INDENT[language]),
    EditorState.tabSize.of(INDENT[language].length),
    EditorView.lineWrapping,
    keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
    inkTheme,
    codeCap(options.onFull, options.max ?? MAX_CODE),
    EditorView.contentAttributes.of({
      "aria-labelledby": options.labelledBy,
      "aria-describedby": options.describedBy,
    }),
    ...(options.nonce ? [EditorView.cspNonce.of(options.nonce)] : []),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) options.onChange(update.state.doc.toString());
    }),
  ];
}

export function editorState(code: string, options: EditorOptions) {
  return EditorState.create({
    doc: code,
    extensions: editorExtensions(options),
  });
}
