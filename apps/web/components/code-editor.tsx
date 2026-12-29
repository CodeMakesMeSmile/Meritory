"use client";

import { EditorView } from "@codemirror/view";
import type { CodeLanguage } from "@meritory/contracts";
import { type Ref, useEffect, useImperativeHandle, useRef } from "react";
import {
  type EditorOptions,
  editorState,
  loadLanguage,
  showLanguage,
} from "@/lib/code-editor";
import { pageNonce } from "@/lib/csp";

export interface CodeEditorHandle {
  focus: () => void;
}

/** CodeMirror for the coding page, loaded only there */
export function CodeEditor({
  ref,
  code,
  language,
  labelledBy,
  describedBy,
  onChange,
  onFull,
  max,
  focused,
}: {
  ref?: Ref<CodeEditorHandle>;
  code: string;
  language: CodeLanguage;
  labelledBy: string;
  describedBy: string;
  onChange: (code: string) => void;
  onFull: () => void;
  /** The most characters it holds, when that's under the usual cap */
  max?: number;
  /** Takes the cursor as soon as it's on the page */
  focused?: boolean;
}) {
  const parent = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const shown = useRef<{ code: string; language: CodeLanguage } | null>(null);
  // The latest callbacks, so the editor never holds stale ones
  const handlers = useRef({ onChange, onFull });
  handlers.current = { onChange, onFull };

  function options(next: CodeLanguage): EditorOptions {
    return {
      language: next,
      nonce: pageNonce(document),
      labelledBy,
      describedBy,
      onChange: (value) => {
        if (shown.current) shown.current.code = value;
        handlers.current.onChange(value);
      },
      onFull: () => handlers.current.onFull(),
      max,
    };
  }

  useImperativeHandle(ref, () => ({ focus: () => view.current?.focus() }));

  // Highlighting follows a moment after the code when a language loads for the first time
  function highlight(editor: EditorView, next: CodeLanguage) {
    void loadLanguage(next).then((support) => {
      if (view.current === editor && shown.current?.language === next) {
        showLanguage(editor, support);
      }
    });
  }

  useEffect(() => {
    if (!parent.current) return;
    const editor = new EditorView({
      parent: parent.current,
      state: editorState(code, options(language)),
    });
    view.current = editor;
    shown.current = { code, language };
    highlight(editor, language);
    if (focused) editor.focus();
    return () => {
      editor.destroy();
      view.current = null;
    };
  }, []);

  // A new language, Start over, or a saved draft gets a fresh state with its own undo history
  useEffect(() => {
    const editor = view.current;
    const now = shown.current;
    if (!editor || !now) return;
    if (now.code === code && now.language === language) return;
    editor.setState(editorState(code, options(language)));
    shown.current = { code, language };
    highlight(editor, language);
  }, [code, language]);

  return <div ref={parent} />;
}
