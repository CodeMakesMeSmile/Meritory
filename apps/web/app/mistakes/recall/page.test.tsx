import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ mistakes: null as unknown }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => {}, refresh: () => {} }),
  unstable_rethrow: () => {},
}));
vi.mock("@/lib/server-api", () => ({
  requireMe: async () => ({ id: "1", name: "Rowan", timeZone: "UTC" }),
  getContent: async () => ({ hash: "h", tracks: [] }),
  getMistakes: async () => {
    if (api.mistakes === "down") throw new Error("GET failed");
    return { mistakes: api.mistakes };
  },
}));

const { default: Page } = await import("./page.tsx");
const page = async () => renderToStaticMarkup(await Page());

beforeEach(() => {
  api.mistakes = [];
});

describe("the mistake recall page with nothing to ask", () => {
  it("says so and goes back to Mistakes", async () => {
    const html = await page();
    expect(html).toContain("Nothing to recall right now");
    expect(html).toMatch(/href="\/mistakes"[^>]*>Back to Mistakes/);
  });

  it("offers another try when the mistakes don't load", async () => {
    api.mistakes = "down";
    const html = await page();
    expect(html).toContain("Your mistakes didn&#x27;t load");
    expect(html).toMatch(/href="\/mistakes\/recall"[^>]*>Try again/);
  });
});
