import type { MeResponse } from "@meritory/contracts";
import { HTML_ATTACKS } from "@meritory/security-testing";
import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => {}, push: () => {}, refresh: () => {} }),
  unstable_rethrow: () => {},
}));

const me = vi.hoisted(() => ({ current: null as MeResponse | null }));
vi.mock("@/lib/me", () => ({ requireMe: async () => me.current }));

const { default: AccountPage } = await import("./page.tsx");
const { AccountCards } = await import("./account-cards.tsx");
const { AccountId, ConfirmItsYou } = await import("./confirm-its-you.tsx");
const { onlyWayText, stillWorksText } = await import("./methods-card.tsx");
const { passkeysText } = await import("./passkey-rows.tsx");
const { deleteText } = await import("./delete-card.tsx");
const { SignOutButton } = await import("./sign-out-button.tsx");

const account = async (
  signInMethods: MeResponse["signInMethods"],
  params: Record<string, string> = {},
) => {
  me.current = {
    id: "0b6f3c1e-8a3d-4f7a-9c2e-5d1b7e9f0a12",
    name: "Rowan Lee",
    email: "rowan@meritory.test",
    signInMethods,
    timeZone: "America/Toronto",
  };
  return renderToStaticMarkup(
    await AccountPage({ searchParams: Promise.resolve(params) }),
  );
};

const linked = (id: "github" | "google") => ({
  id,
  linkedAt: "2026-11-03T12:00:00.000Z",
});
const both = ["github", "google"] as ("github" | "google")[];
const githubOnly = {
  passwordSetAt: null,
  providers: [linked("github")],
  available: both,
  passkeys: [],
};
const withPassword = {
  passwordSetAt: "2026-11-03T12:00:00.000Z",
  providers: [linked("google")],
  available: both,
  passkeys: [],
};

describe("Profile", () => {
  it("comes first, with the name to edit and the email", async () => {
    const html = await account(withPassword);
    const profile = html.indexOf("Profile");
    expect(profile).toBeGreaterThan(-1);
    expect(html.indexOf("Sign-in methods")).toBeGreaterThan(profile);
    expect(html).toContain("What should we call you?");
    expect(html).toContain('value="Rowan Lee"');
    expect(html).toContain("Save name");
    expect(html).toContain("rowan@meritory.test");
    expect(html).toContain("Change email");
    // The form only opens from the button
    expect(html).not.toContain("New email");
  });

  it.each([
    [{ email: "approved" }, "Change approved. Now open the link"],
    [{ email: "changed" }, "Your email is now rowan@meritory.test."],
    [{ email: "failed" }, "That link didn&#x27;t work"],
    [{ email: "changed", error: "INVALID_USER" }, "That link didn&#x27;t work"],
  ])("says where the emailed link left off for %j", async (params, text) => {
    const html = await account(withPassword, params);
    expect(html).toContain(text);
  });

  it("says nothing about an unknown step", async () => {
    const html = await account(withPassword, { email: "<b>done</b>" });
    expect(html).not.toContain("That link didn");
    expect(html).not.toContain("<b>done</b>");
  });
});

describe("Coming back from confirming it's you", () => {
  const MINE = "0b6f3c1e-8a3d-4f7a-9c2e-5d1b7e9f0a12";
  const THEIRS = "5f0c2a77-1b9e-4c55-8d3a-7e6b1f2c9d80";

  /** Whether the page lets the waiting action carry on */
  const carriesOn = async (confirmed: string) => {
    await account(githubOnly);
    const find = (node: ReactNode): boolean | undefined => {
      if (Array.isArray(node)) {
        return node.map(find).find((found) => found !== undefined);
      }
      if (
        !isValidElement<{ children?: ReactNode; confirmed?: boolean }>(node)
      ) {
        return undefined;
      }
      if (node.type === AccountCards) return node.props.confirmed;
      return find(node.props.children);
    };
    const searchParams = Promise.resolve({ confirmed });
    return find(await AccountPage({ searchParams }));
  };

  it("carries on for the account that asked", async () => {
    expect(await carriesOn(MINE)).toBe(true);
  });

  it.each([THEIRS, "1", ""])("drops it for anyone else (%j)", async (id) => {
    expect(await carriesOn(id)).toBe(false);
  });
});

describe("Account without a password", () => {
  it("offers to email a link instead of asking for the current password", async () => {
    const html = await account(githubOnly);
    expect(html).toContain("No password set.");
    expect(html).toContain("You sign in with GitHub, so there");
    expect(html).toContain("Email me a link");
    expect(html).not.toContain("Current password");
  });

  it("shows why GitHub sent them back", async () => {
    const html = await account(githubOnly, {
      provider: "github",
      error: "access_denied",
    });
    expect(html).toContain("You cancelled on GitHub. Nothing changed.");
  });

  it("says nothing for an unknown provider", async () => {
    const html = await account(githubOnly, {
      provider: "evil",
      error: "access_denied",
    });
    expect(html).not.toContain("You cancelled");
  });
});

describe("Account with a password", () => {
  it("still asks for the current password", async () => {
    const html = await account(withPassword);
    expect(html).toContain("Current password");
    expect(html).not.toContain("Email me a link");
  });

  it("says Google was just linked, as a success", async () => {
    const html = await account(withPassword, { linked: "google" });
    expect(html).toContain(
      "Google is now linked to your account. You can sign in with it too.",
    );
    expect(html).toContain('role="status"');
  });
});

describe("Sign-in methods", () => {
  it("lists every method, and offers the right action on each", async () => {
    const html = await account(withPassword);
    expect(html).toContain("Email and password");
    expect(html).toContain("Link GitHub");
    expect(html).toContain("Not linked");
    expect(html).toContain('aria-label="Unlink Google"');
    expect(html).not.toContain("Unlink Email");
  });

  it("leaves out a provider this server can't link", async () => {
    const html = await account({
      ...withPassword,
      providers: [],
      available: ["google"],
    });
    expect(html).toContain("Link Google");
    expect(html).not.toContain("GitHub");
  });

  it("still shows a linked provider whose credentials were removed", async () => {
    const html = await account({
      ...withPassword,
      providers: [linked("github")],
      available: [],
    });
    expect(html).toContain('aria-label="Unlink GitHub"');
  });

  it("turns off Unlink for the only method, and says why", async () => {
    const html = await account(githubOnly);
    expect(html).toMatch(/aria-disabled="true"[^>]*aria-label="Unlink GitHub"/);
    expect(html).toContain('aria-describedby="only-github"');
    expect(html).toContain(
      "GitHub is your only way to sign in. Link Google or set a password before unlinking it.",
    );
  });

  it("names the account's email when GitHub's doesn't match", async () => {
    const html = await account(withPassword, {
      provider: "github",
      error: "email_does_not_match",
    });
    expect(html).toContain(
      "That GitHub account uses a different email. Link one that uses rowan@meritory.test.",
    );
  });

  it("only offers the set a password fix when nothing else can be linked", () => {
    expect(onlyWayText("GitHub", [])).toBe(
      "GitHub is your only way to sign in. Set a password before unlinking it.",
    );
  });

  it("says what still works after an unlink", () => {
    expect(stillWorksText(true, [])).toBe("Email and password still works.");
    expect(stillWorksText(false, ["Google"])).toBe("Google still works.");
    expect(stillWorksText(true, ["Google"])).toBe(
      "Google and your email and password still work.",
    );
  });
});

describe("Passkeys", () => {
  const PHONE = {
    id: "44444444-4444-4444-8444-444444444444",
    name: "Phone",
    addedAt: "2026-11-30T12:00:00.000Z",
  };
  const LAPTOP = {
    ...PHONE,
    id: "55555555-5555-4555-8555-555555555555",
    name: "Work laptop",
  };
  const passkeyOnly = {
    passwordSetAt: null,
    providers: [],
    available: both,
    passkeys: [PHONE],
  };

  it("says what one is before the first", async () => {
    const html = await account(withPassword);
    expect(html).toContain(
      "No passkeys yet. A passkey signs you in with your fingerprint, face, or screen lock instead of a password.",
    );
    expect(html).toContain("Add a passkey");
    expect(html).not.toContain("Rename");
  });

  it("lists each by name, with its own buttons", async () => {
    const html = await account({ ...withPassword, passkeys: [LAPTOP, PHONE] });
    expect(html.indexOf("Work laptop")).toBeLessThan(html.indexOf(">Phone<"));
    expect(html).toContain('aria-label="Rename Phone"');
    expect(html).toContain('aria-label="Delete Phone"');
    expect(html).toContain('aria-label="Delete Work laptop"');
    expect(html).not.toContain("No passkeys yet");
  });

  it("shows a name with markup in it as plain text", async () => {
    for (const name of HTML_ATTACKS) {
      const html = await account({
        ...withPassword,
        passkeys: [{ ...PHONE, name }],
      });
      expect(html).not.toContain(name);
    }
  });

  it("turns off Delete for the only way in, and says why", async () => {
    const html = await account(passkeyOnly);
    expect(html).toMatch(/aria-disabled="true"[^>]*aria-label="Delete Phone"/);
    expect(html).toContain(`aria-describedby="only-${PHONE.id}"`);
    expect(html).toContain(
      "This passkey is your only way to sign in. Link GitHub or set a password before deleting it.",
    );
  });

  it("counts as a way in, so GitHub can be unlinked", async () => {
    const html = await account({ ...githubOnly, passkeys: [PHONE] });
    expect(html).not.toContain("is your only way to sign in");
  });

  it("offers to set a password instead of asking for one", async () => {
    const html = await account(passkeyOnly);
    expect(html).toContain("You sign in with a passkey, so there");
    expect(html).toContain("Email me a link");
    expect(html).not.toContain("Current password");
  });

  it("explains a browser that can't use them, and drops the pitch", () => {
    expect(passkeysText(false, 2)).toBe(
      "This browser can't use passkeys. To add one, open Account in a browser or on a device that can.",
    );
    expect(passkeysText(true, 2)).toBe(
      "A passkey signs you in with your fingerprint, face, or screen lock instead of a password.",
    );
  });

  it.each([
    [
      true,
      ["GitHub"],
      2,
      "Your other passkeys, GitHub, and your email and password still work.",
    ],
    [true, [], 0, "Email and password still works."],
    [true, [], 1, "Your other passkey and your email and password still work."],
    [false, [], 1, "Your other passkey still works."],
    [false, [], 2, "Your other passkeys still work."],
    [
      false,
      ["GitHub", "Google"],
      1,
      "Your other passkey, GitHub, and Google still work.",
    ],
  ])(
    "says what still works with password %j, %j, and %i left",
    (password, linkedLabels, left, text) => {
      expect(stillWorksText(password, linkedLabels, left, "your other")).toBe(
        text,
      );
    },
  );
});

describe("Delete account", () => {
  it("comes last, with a red button that only opens the question", async () => {
    const html = await account(withPassword);
    const card = html.indexOf("Delete account");
    expect(card).toBeGreaterThan(html.indexOf("Password"));
    expect(html).toContain(
      "This removes your practice history, saved jobs and postings, sessions, and sign-in methods. It can&#x27;t be undone.",
    );
    expect(html).toMatch(/border-danger[^"]*text-danger[^>]*>Delete account</);
    // The dialog's words render only once it opens
    expect(html).not.toContain("Delete my account");
  });

  it.each([
    [
      3,
      2,
      "Your practice history, saved jobs and postings, 3 sessions, and 2 sign-in methods will be removed for good. This can't be undone.",
    ],
    [
      1,
      1,
      "Your practice history, saved jobs and postings, 1 session, and 1 sign-in method will be removed for good. This can't be undone.",
    ],
    [
      null,
      2,
      "Your practice history, saved jobs and postings, sessions, and 2 sign-in methods will be removed for good. This can't be undone.",
    ],
  ])(
    "names what goes for %j sessions and %j methods",
    (sessions, methods, text) => {
      expect(deleteText(sessions, methods)).toBe(text);
    },
  );
});

describe("Confirm it's you", () => {
  const confirm = (signInWith: "github" | "passkey" | null) =>
    renderToStaticMarkup(
      <ConfirmItsYou
        open
        signInWith={signInWith}
        signedInAt={null}
        onCancel={() => {}}
        onConfirmed={() => {}}
      />,
    );

  it("asks to sign in with GitHub again when there's no password", () => {
    const html = confirm("github");
    expect(html).toContain("Sign in with GitHub again to keep going.");
    expect(html).toContain("Continue with GitHub");
    expect(html).not.toContain("Continue with Google");
    expect(html).not.toContain('type="password"');
  });

  it("asks for a passkey when that's the only way in", () => {
    const html = confirm("passkey");
    expect(html).toContain("Sign in with your passkey again to keep going.");
    expect(html).toContain("Use a passkey");
    expect(html).not.toContain("Continue with");
    expect(html).not.toContain('type="password"');
  });

  it("asks for the password otherwise", () => {
    const html = confirm(null);
    expect(html).toContain("Enter your password to keep going.");
    expect(html).not.toContain("Continue with GitHub");
  });
});

describe("Confirm it's you from another page", () => {
  it("comes back to the page that asked, for the account that asked", () => {
    const find = (node: ReactNode): { callbackURL?: string } | undefined => {
      if (Array.isArray(node)) return node.map(find).find(Boolean);
      if (!isValidElement<{ children?: ReactNode; callbackURL?: string }>(node))
        return undefined;
      return node.props.callbackURL ? node.props : find(node.props.children);
    };
    const asked = (page?: "/settings") => {
      let tree: ReactNode = null;
      // Read while it renders, so its hooks have somewhere to run
      const Reader = () => {
        tree = ConfirmItsYou({
          open: true,
          page,
          signInWith: "github",
          signedInAt: null,
          onCancel: () => {},
          onConfirmed: () => {},
        });
        return null;
      };
      renderToStaticMarkup(
        <AccountId value="a-1">
          <Reader />
        </AccountId>,
      );
      return find(tree)?.callbackURL;
    };
    expect(asked()).toBe("/account?confirmed=a-1");
    expect(asked("/settings")).toBe("/settings?confirmed=a-1");
  });
});

describe("Sign out", () => {
  // Another session can share this device's name, so the label can't use it
  it("names this device apart from other sessions", () => {
    const html = renderToStaticMarkup(
      <SignOutButton disabled={false} onFailed={() => {}} />,
    );
    expect(html).toContain('aria-label="Sign out of this device"');
    expect(html).toContain(">Sign out<");
  });
});

describe("Interview date", () => {
  it("lives in Settings now, not Account", async () => {
    const html = await account(withPassword);
    expect(html).not.toContain("Interview date");
    expect(html).not.toContain('type="date"');
  });
});
