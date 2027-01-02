import Link from "next/link";
import { shortLinkClass } from "./button";

/** Sits beside a password field's label */
export function ForgotPasswordLink() {
  return (
    <Link
      href="/forgot-password"
      // Lifted 2px so its touch area stops where the field starts
      className={`${shortLinkClass} [--touch-shift:-2px]`}
    >
      Forgot password?
    </Link>
  );
}
