import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Button } from "./button";
import { Segmented } from "./segmented";

const classOf = (html: string, text: string) =>
  html.match(
    new RegExp(`<label class="([^"]*)"[^>]*><input[^>]*><span>${text}<`),
  )?.[1];

const row = () =>
  renderToStaticMarkup(
    <Segmented
      label="Day"
      value="mon"
      onChange={() => {}}
      segments={[
        { value: "mon", label: "Mon" },
        { value: "tue", label: "Tue" },
      ]}
    />,
  );

describe("High contrast mode, where fills and shadows go", () => {
  it("keeps an edge on a filled button, also while it waits", () => {
    for (const waiting of [false, true]) {
      const html = renderToStaticMarkup(
        <Button waiting={waiting}>Save</Button>,
      );
      expect(html).toContain("forced-colors:border");
    }
  });

  it("puts a border on the picked option only", () => {
    const html = row();
    expect(classOf(html, "Mon")).toContain("forced-colors:border-2");
    expect(classOf(html, "Tue")).not.toContain("forced-colors");
  });
});
