"use client";

import type { SignInMethods } from "@meritory/contracts";
import type {
  PasswordlessWay,
  ProviderNotice,
} from "@meritory/contracts/sign-in-messages";
import { useState } from "react";
import type { EmailStep } from "@/lib/email-change";
import { AccountId } from "./confirm-its-you";
import { DeleteCard } from "./delete-card";
import { MethodsCard } from "./methods-card";
import { PasswordCard } from "./password-card";
import { PracticeGoalCard } from "./practice-goal-card";
import { ProfileCard } from "./profile-card";
import { SessionsCard } from "./sessions-card";

interface AccountCardsProps {
  id: string;
  name: string;
  email: string;
  signInMethods: SignInMethods;
  /** What GitHub or Google sent them back with */
  notice: ProviderNotice | null;
  /** Back from signing in again with GitHub or Google */
  confirmed: boolean;
  /** Where an emailed email change link left off */
  emailStep?: EmailStep | null;
}

/** The cards that change together, since a new password ends other sessions */
export function AccountCards({
  id,
  name,
  email,
  signInMethods,
  notice,
  confirmed,
  emailStep = null,
}: AccountCardsProps) {
  const [version, setVersion] = useState(0);
  // Without a password, signing in again another way confirms it's them
  const signInWith: PasswordlessWay | null = signInMethods.passwordSetAt
    ? null
    : (signInMethods.providers[0]?.id ?? "passkey");
  return (
    <AccountId value={id}>
      <ProfileCard
        name={name}
        email={email}
        signInWith={signInWith}
        confirmed={confirmed}
        step={emailStep}
      />
      <PracticeGoalCard />
      <MethodsCard
        methods={signInMethods}
        notice={notice}
        signInWith={signInWith}
        confirmed={confirmed}
      />
      <SessionsCard
        key={version}
        signInWith={signInWith}
        confirmed={confirmed}
      />
      <PasswordCard
        name={name}
        email={email}
        signInWith={signInWith}
        onChanged={() => setVersion((now) => now + 1)}
      />
      <DeleteCard
        methods={
          signInMethods.providers.length +
          signInMethods.passkeys.length +
          (signInMethods.passwordSetAt ? 1 : 0)
        }
        signInWith={signInWith}
        confirmed={confirmed}
      />
    </AccountId>
  );
}
