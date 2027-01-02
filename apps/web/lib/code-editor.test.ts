import { indentUnit, language } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { describe, expect, it, vi } from "vitest";
import { MAX_CODE } from "./code";
import { capChange, editorState, loadLanguage } from "./code-editor";

function options(over: Partial<Parameters<typeof editorState>[1]> = {}) {
  return {
    language: "typescript" as const,
    labelledBy: "label",
    describedBy: "keys",
    onChange: () => {},
    onFull: () => {},
    ...over,
  };
}

describe("capChange", () => {
  it("cuts a paste down to the room that's left", () => {
    expect(capChange(8, [{ from: 8, to: 8, insert: "abcdef" }], 10)).toEqual({
      from: 8,
      to: 8,
      insert: "ab",
    });
  });

  it("counts the text a paste replaces as room", () => {
    expect(capChange(10, [{ from: 0, to: 4, insert: "abcdefg" }], 10)).toEqual({
      from: 0,
      to: 4,
      insert: "abcd",
    });
  });

  it("adds nothing once the code is full", () => {
    expect(capChange(10, [{ from: 10, to: 10, insert: "x" }], 10)).toBeNull();
  });

  it("drops a change in several places rather than guess which part to keep", () => {
    expect(
      capChange(
        9,
        [
          { from: 0, to: 0, insert: "ab" },
          { from: 5, to: 5, insert: "cd" },
        ],
        10,
      ),
    ).toBeNull();
  });
});

describe("editorState", () => {
  it("has a focus outline that high contrast mode can show", () => {
    const css = editorState("", options())
      .facet(EditorView.styleModule)
      .map((styles) => styles.getRules())
      .join("\n");
    expect(css).toMatch(/cm-focused \{[^}]*outline: 2px solid transparent/);
  });

  it("keeps a paste to the cap and says the rest was left out", async () => {
    const onFull = vi.fn();
    const state = editorState("x".repeat(MAX_CODE - 2), options({ onFull }));
    const next = state.update({
      changes: { from: state.doc.length, insert: "abcdef" },
    }).state;
    expect(next.doc.length).toBe(MAX_CODE);
    expect(next.doc.toString().endsWith("ab")).toBe(true);
    await Promise.resolve();
    expect(onFull).toHaveBeenCalledOnce();
  });

  it("leaves a change under the cap alone", async () => {
    const onFull = vi.fn();
    const state = editorState("", options({ onFull }));
    const next = state.update({ changes: { from: 0, insert: "abc" } }).state;
    expect(next.doc.toString()).toBe("abc");
    await Promise.resolve();
    expect(onFull).not.toHaveBeenCalled();
  });

  it("highlights a language once its code has loaded", async () => {
    await loadLanguage("python");
    await loadLanguage("typescript");
    const py = editorState("", options({ language: "python" }));
    const ts = editorState("", options());
    expect(py.facet(language)?.name).toBe("python");
    expect(ts.facet(language)?.name).toBe("typescript");
  });

  it("indents by each language's own unit", () => {
    expect(editorState("", options()).facet(indentUnit)).toBe("  ");
    expect(
      editorState("", options({ language: "python" })).facet(indentUnit),
    ).toBe("    ");
  });

  it("gives its style sheets the page's nonce", () => {
    expect(
      editorState("", options({ nonce: "abc" })).facet(EditorView.cspNonce),
    ).toBe("abc");
    expect(editorState("", options()).facet(EditorView.cspNonce)).toBe("");
  });

  it("is labelled and described by the page's own text", () => {
    const attributes = editorState("", options()).facet(
      EditorView.contentAttributes,
    );
    expect(attributes).toContainEqual({
      "aria-labelledby": "label",
      "aria-describedby": "keys",
    });
  });
});
