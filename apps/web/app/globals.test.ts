import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8");

describe("global styles", () => {
  it("gives open dropdown lists the card behind the ink, so dark mode stays readable", () => {
    const rule = css.match(/select,\s*option\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toContain("background-color: var(--color-bg-card)");
    expect(rule).toContain("color: var(--color-text-primary)");
  });

  it("keeps touch areas at least as tall and wide as a control", () => {
    const rule = css.match(/\.touch-area::after\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toContain("width: max(100%, var(--control-height))");
    expect(rule).toContain("height: max(100%, var(--control-height))");
  });

  it("shows focus on a field that has an error", () => {
    const rule =
      css.match(
        /\.field-box\[data-invalid\]:has\(:is\(input, select\):focus\)\s*\{([^}]*)\}/,
      )?.[1] ?? "";
    expect(rule).toContain("var(--color-status-danger)");
    expect(rule).toContain("var(--focus-ring)");
  });

  it("gives every focus ring an outline that high contrast mode can show", () => {
    const [, selectors = "", rule = ""] =
      css.match(/([^{}]*)\{\s*outline: 2px solid transparent;([^}]*)\}/) ?? [];
    for (const selector of [
      ".focus-ring:focus-visible",
      ".focus-ring-within:has(:focus-visible)",
      ".peer:focus-visible ~ .focus-ring-peer",
      ".field-box:has(:is(input, select):focus)",
    ]) {
      expect(selectors).toContain(selector);
    }
    expect(rule).toContain("outline-offset: 2px");
  });
});
