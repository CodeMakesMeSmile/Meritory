import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => {}, push: () => {} }),
}));

const server = vi.hoisted(() => ({
  providers: ["github", "google"] as ("github" | "google")[],
}));
vi.mock("@/lib/sign-in-options", () => ({
  signInProviders: async () => server.providers,
}));

const { default: SignInPage } = await import("./page.tsx");
const { default: SignUpPage } = await import("../sign-up/page.tsx");

const signIn = async (params: Record<string, string>) =>
  renderToStaticMarkup(
    await SignInPage({ searchParams: Promise.resolve(params) }),
  );

const signUp = async () => renderToStaticMarkup(await SignUpPage());

/** The words of the rule between the buttons and the form */
const OR = />or</;

afterEach(() => {
  server.providers = ["github", "google"];
});

describe("Passkeys", () => {
  it("have a button between the providers and the form", async () => {
    const html = await signIn({});
    const button = html.indexOf("Sign in with a passkey");
    expect(button).toBeGreaterThan(html.indexOf("Continue with Google"));
    expect(html.indexOf('type="email"')).toBeGreaterThan(button);
  });

  it("can be offered under the email field", async () => {
    // Browsers only offer them when "webauthn" comes last
    expect(await signIn({})).toMatch(
      /<input[^>]*id="email"[^>]*autoComplete="username webauthn"/,
    );
  });

  it("aren't offered on sign up, where there's no account yet", async () => {
    expect(await signUp()).not.toContain("passkey");
  });
});

describe("Short links and Show", () => {
  const classOf = (html: string, text: string) =>
    html.match(new RegExp(`class="([^"]*)"[^>]*>${text}<`))?.[1];

  it("have a full touch area on sign in and sign up", async () => {
    const signInHtml = await signIn({});
    for (const text of ["Create an account", "Forgot password\\?", "Show"]) {
      expect(classOf(signInHtml, text)).toContain("touch-area");
    }
    const signUpHtml = await signUp();
    for (const text of ["Sign in", "Show"]) {
      expect(classOf(signUpHtml, text)).toContain("touch-area");
    }
  });
});

describe("GitHub and Google buttons", () => {
  it("sit above the email form on sign in", async () => {
    const html = await signIn({});
    const github = html.indexOf("Continue with GitHub");
    expect(github).toBeGreaterThan(-1);
    expect(html.indexOf("Continue with Google")).toBeGreaterThan(github);
    expect(html.indexOf('type="email"')).toBeGreaterThan(github);
  });

  it("are on sign up too", async () => {
    const html = await signUp();
    expect(html).toContain("Continue with GitHub");
    expect(html).toContain("Continue with Google");
  });

  it("show only the one that's set up", async () => {
    server.providers = ["google"];
    for (const html of [await signIn({}), await signUp()]) {
      expect(html).toContain("Continue with Google");
      expect(html).not.toContain("Continue with GitHub");
      expect(html).toMatch(OR);
    }
  });

  it("leave when neither is set up, and sign up starts with its form", async () => {
    server.providers = [];
    const up = await signUp();
    expect(up).not.toContain("Continue with");
    expect(up).not.toMatch(OR);
    expect(up).toContain('type="email"');
    // Sign in still has a passkey to choose, so the rule stays
    const back = await signIn({});
    expect(back).not.toContain("Continue with");
    expect(back).toContain("Sign in with a passkey");
    expect(back).toMatch(OR);
  });

  it("offer the reset for an account that isn't confirmed", async () => {
    const html = await signIn({
      provider: "google",
      error: "account_not_linked",
    });
    expect(html).toContain("Reset its password to confirm it");
    expect(html).toContain('href="/forgot-password"');
    expect(html).toContain("Reset password");
  });

  it("explain a GitHub account with no verified email", async () => {
    const html = await signIn({ provider: "github", error: "email_not_found" });
    expect(html).toContain("Your GitHub account has no verified email.");
    expect(html).toContain('role="alert"');
  });
});
