import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Segmented } from "./segmented";

const row = (stretch: boolean) =>
  renderToStaticMarkup(
    <Segmented
      label="Day"
      stretch={stretch}
      value="mon"
      onChange={() => {}}
      segments={[
        { value: "mon", label: "Mon" },
        { value: "tue", label: "Tue" },
      ]}
    />,
  );

describe("A long row of short options", () => {
  it("wraps when it's narrow, and is one row when there's room", () => {
    const html = row(true);
    expect(html).toContain("@container");
    expect(html).toContain("grid-cols-2");
    expect(html).toContain("@min-[12.5rem]:grid-cols-4");
    expect(html).toContain("@min-[22rem]:grid-cols-7");
    expect(row(false)).not.toContain("grid-cols");
  });
});
