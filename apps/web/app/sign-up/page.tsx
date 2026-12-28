import type { Metadata } from "next";
import { AuthShell } from "@/components/auth-shell";
import { signInProviders } from "@/lib/sign-in-options";
import { SignUpForm } from "./sign-up-form";

export const metadata: Metadata = { title: "Create your account · Meritory" };

export default async function SignUpPage() {
  const providers = await signInProviders();
  return (
    <AuthShell>
      <SignUpForm providers={providers} />
    </AuthShell>
  );
}
