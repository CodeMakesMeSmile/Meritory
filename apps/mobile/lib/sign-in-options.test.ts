import { describe, expect, it, vi } from "vitest";
import { readProviders } from "./sign-in-options";

const ORIGIN = "https://meritory.test";
const answer = (body: unknown, status = 200) =>
  vi.fn(async () => Response.json(body, { status })) as unknown as typeof fetch;

describe("readProviders", () => {
  it("asks the server without sending who it is", async () => {
    const fetcher = answer({ providers: ["github"] });
    expect(await readProviders(ORIGIN, fetcher)).toEqual(["github"]);
    expect(fetcher).toHaveBeenCalledWith(
      "https://meritory.test/api/v1/sign-in-options",
      { credentials: "omit" },
    );
  });

  it("takes an empty list as none set up", async () => {
    expect(await readProviders(ORIGIN, answer({ providers: [] }))).toEqual([]);
  });

  it("says nothing when the server couldn't be asked", async () => {
    expect(await readProviders(ORIGIN, answer({}, 404))).toBeNull();
    const down = vi.fn(async () => {
      throw new TypeError("offline");
    }) as unknown as typeof fetch;
    expect(await readProviders(ORIGIN, down)).toBeNull();
    const page = vi.fn(
      async () => new Response("<html>"),
    ) as unknown as typeof fetch;
    expect(await readProviders(ORIGIN, page)).toBeNull();
  });
});
