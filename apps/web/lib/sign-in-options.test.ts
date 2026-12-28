import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { signInProviders } = await import("./sign-in-options");

const answer = (body: unknown, status = 200) => {
  const fetcher = vi.fn(async () => Response.json(body, { status }));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
};

afterEach(() => vi.unstubAllGlobals());

describe("signInProviders", () => {
  it("offers what the server has set up, without this visitor's cookie", async () => {
    const fetcher = answer({ providers: ["google"] });
    expect(await signInProviders()).toEqual(["google"]);
    const [address, init] = fetcher.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(address).toMatch(/\/v1\/sign-in-options$/);
    expect(init.headers).toBeUndefined();
    answer({ providers: [] });
    expect(await signInProviders()).toEqual([]);
  });

  it("offers both when the server can't be asked, so nobody loses their way in", async () => {
    const both = ["github", "google"];
    answer({ code: "internal_error" }, 500);
    expect(await signInProviders()).toEqual(both);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("too slow", "TimeoutError");
      }),
    );
    expect(await signInProviders()).toEqual(both);
  });

  it("never offers a name it doesn't know", async () => {
    answer({ providers: ["github", "<script>alert(1)</script>", 7] });
    expect(await signInProviders()).toEqual(["github"]);
  });
});
