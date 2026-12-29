export type PasswordResult =
  | { ok: true }
  | { ok: false; reason: "wrong" | "signed_out" | "failed" }
  | {
      ok: false;
      reason: "limited";
      /** Seconds to wait, as the server sent it */
      retryAfter: string | null;
    };

export type ConfirmPassword = (password: string) => Promise<PasswordResult>;

/** Checks the password again, which lets this sign-in make changes that need a recent one */
export function createConfirmPassword({
  baseUrl,
  headers,
}: {
  /** Where the API answers, ending in /api/v1 */
  baseUrl: string;
  /** The phone's session cookie */
  headers: () => Record<string, string> | Promise<Record<string, string>>;
}): ConfirmPassword {
  return async (password) => {
    let res: Response;
    try {
      const cookie = await headers();
      res = await fetch(`${baseUrl}/me/confirm-password`, {
        method: "POST",
        cache: "no-store",
        // The phone sends its cookie itself
        credentials: "omit",
        headers: { ...cookie, "content-type": "application/json" },
        body: JSON.stringify({ password }),
      });
    } catch {
      return { ok: false, reason: "failed" };
    }
    if (res.ok) return { ok: true };
    if (res.status === 401) return { ok: false, reason: "signed_out" };
    if (res.status === 429) {
      return {
        ok: false,
        reason: "limited",
        retryAfter: res.headers.get("retry-after"),
      };
    }
    const body = (await res.json().catch(() => null)) as {
      code?: unknown;
    } | null;
    return {
      ok: false,
      reason: body?.code === WRONG_PASSWORD ? "wrong" : "failed",
    };
  };
}

// Copied so the phone doesn't bundle the schema library. A test keeps it equal.
export const WRONG_PASSWORD = "wrong_password";
