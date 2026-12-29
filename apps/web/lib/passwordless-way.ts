import type { SignInMethods } from "@meritory/contracts";
import type { PasswordlessWay } from "@meritory/contracts/sign-in-messages";

/** How an account without a password confirms it's them, or null when it has one */
export function passwordlessWay(
  methods: SignInMethods,
): PasswordlessWay | null {
  return methods.passwordSetAt ? null : (methods.providers[0]?.id ?? "passkey");
}
