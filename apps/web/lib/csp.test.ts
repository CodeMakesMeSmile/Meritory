import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, createNonce, pageNonce } from "./csp.ts";

const directives = (policy: string) =>
  new Map(
    policy.split("; ").map((d) => {
      const [name = "", ...values] = d.split(" ");
      return [name, values];
    }),
  );

describe("contentSecurityPolicy", () => {
  it("only runs scripts and styles that carry the nonce", () => {
    const policy = directives(contentSecurityPolicy("abc", false));
    expect(policy.get("script-src")).toEqual([
      "'self'",
      "'nonce-abc'",
      "'strict-dynamic'",
    ]);
    expect(policy.get("style-src")).toEqual(["'self'", "'nonce-abc'"]);
  });

  it("never allows inline code or eval in production", () => {
    const policy = contentSecurityPolicy("abc", false);
    expect(policy).not.toContain("unsafe-inline");
    expect(policy).not.toContain("unsafe-eval");
  });

  it("blocks framing, plugins, and other sites", () => {
    const policy = directives(contentSecurityPolicy("abc", false));
    expect(policy.get("default-src")).toEqual(["'self'"]);
    expect(policy.get("frame-ancestors")).toEqual(["'none'"]);
    expect(policy.get("object-src")).toEqual(["'none'"]);
    expect(policy.get("base-uri")).toEqual(["'self'"]);
    expect(policy.get("form-action")).toEqual(["'self'"]);
  });

  it("plays audio only from the site or this page's own memory", () => {
    const policy = directives(contentSecurityPolicy("abc", false));
    expect(policy.get("media-src")).toEqual(["'self'", "blob:"]);
  });

  it("loosens only what the dev server needs", () => {
    const policy = directives(contentSecurityPolicy("abc", true));
    expect(policy.get("script-src")).toContain("'unsafe-eval'");
    expect(policy.get("style-src")).toEqual(["'self'", "'unsafe-inline'"]);
    expect(policy.get("frame-ancestors")).toEqual(["'none'"]);
  });
});

describe("createNonce", () => {
  it("is 128 random bits in base64", () => {
    expect(createNonce()).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  });

  it("is different every time", () => {
    const nonces = new Set(Array.from({ length: 1000 }, createNonce));
    expect(nonces.size).toBe(1000);
  });
});

describe("pageNonce", () => {
  /** A page holding these scripts, in order. Browsers empty the attribute and keep the property. */
  const page = (...nonces: string[]) =>
    ({
      querySelector: (selector: string) =>
        selector === "script[nonce]" && nonces.length > 0
          ? { nonce: nonces[0], getAttribute: () => "" }
          : null,
    }) as unknown as Document;

  it("is the one the page loaded with, not one from a later page", () => {
    expect(pageNonce(page("first", "later"))).toBe("first");
  });

  it("is missing when no script carries one", () => {
    expect(pageNonce(page())).toBeUndefined();
  });
});
