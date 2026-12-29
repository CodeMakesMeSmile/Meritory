"use client";

import {
  type PasswordlessWay,
  PROVIDER_LABELS,
  waitMessage,
} from "@meritory/contracts/sign-in-messages";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createContext,
  type FormEvent,
  useContext,
  useRef,
  useState,
} from "react";
import { Alert } from "@/components/alert";
import { Button, linkClass } from "@/components/button";
import { Dialog } from "@/components/dialog";
import { ProviderButtons } from "@/components/provider-buttons";
import { ShowButton } from "@/components/show-button";
import { TextField } from "@/components/text-field";
import { confirmPassword } from "@/lib/account-api";
import { daysAgo } from "@/lib/activity";
import { createAsks } from "@/lib/asks";
import type { PasskeyNotice } from "@/lib/passkeys";
import { clearPendingActions } from "@/lib/pending-action";
import { usePasskeySignIn } from "@/lib/use-passkey-sign-in";

/** The account this page is about. Whatever waits on "Confirm it's you" runs only for it. */
export const AccountId = createContext("");

interface ConfirmItsYouProps {
  open: boolean;
  /** When this session signed in, to say how long ago */
  signedInAt: Date | null;
  /** Set when the account has no password, so signing in again stands in for it */
  signInWith?: PasswordlessWay | null;
  /** The page that asked, which a trip to sign in comes back to */
  page?: "/account" | "/settings";
  /** Saves the waiting action before the page leaves for the provider */
  onLeave?: () => void;
  onCancel: () => void;
  onConfirmed: () => void;
}

/** Asks for the password, or a fresh sign-in without one, when the sign-in is over a day old */
export function ConfirmItsYou({
  open,
  signedInAt,
  signInWith = null,
  page = "/account",
  onLeave,
  onCancel,
  onConfirmed,
}: ConfirmItsYouProps) {
  const router = useRouter();
  const account = useContext(AccountId);
  const [password, setPassword] = useState("");
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string>();
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [asks] = useState(createAsks);

  function close() {
    // A check still on its way back must not run the action
    asks.cancel();
    setPending(false);
    setPassword("");
    setError(undefined);
    setFormError(null);
    clearPendingActions();
    onCancel();
  }

  // Only the action this dialog asked about waits for the provider
  function leave() {
    clearPendingActions();
    onLeave?.();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setFormError(null);
    if (!password) {
      setError("Enter your password.");
      input.current?.focus();
      return;
    }

    setPending(true);
    const wanted = asks.ask();
    const result = await confirmPassword(password);
    if (!wanted()) return;
    setPending(false);
    if (result.ok) {
      setPassword("");
      onConfirmed();
      return;
    }
    if (result.reason === "wrong_password") {
      setError("That isn't your password.");
      input.current?.focus();
    } else if (result.reason === "rate_limited") {
      setFormError(waitMessage(result.retryAfter));
    } else if (result.reason === "signed_out") {
      router.replace(`/sign-in?next=${page}`);
    } else {
      setFormError(
        "Something went wrong. Check your connection and try again.",
      );
    }
  }

  const when = signedInAt ? daysAgo(signedInAt) : "over a day ago";

  if (signInWith === "passkey") {
    return (
      <Dialog open={open} title="Confirm it's you" onClose={close}>
        <PasskeyAgain
          when={when}
          page={page}
          onCancel={close}
          onConfirmed={onConfirmed}
        />
      </Dialog>
    );
  }

  if (signInWith) {
    const label = PROVIDER_LABELS[signInWith];
    return (
      <Dialog open={open} title="Confirm it's you" onClose={close}>
        <p className="text-small text-secondary">
          You last signed in {when}. Sign in with {label} again to keep going.
        </p>
        {formError && <Alert tone="danger">{formError}</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Button type="button" variant="secondary" onClick={close}>
            Cancel
          </Button>
          <ProviderButtons
            providers={[signInWith]}
            callbackURL={`${page}?confirmed=${account}`}
            // The server shows a provider's error on Account or sign in only
            errorPage="/account"
            onLeave={leave}
            onFailed={() => {
              clearPendingActions();
              setFormError(
                "Something went wrong. Check your connection and try again.",
              );
            }}
          />
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} title="Confirm it's you" onClose={close}>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        <p className="text-small text-secondary">
          You last signed in {when}. Enter your password to keep going.
        </p>
        {formError && <Alert tone="danger">{formError}</Alert>}
        <TextField
          ref={input}
          id="confirm-its-you"
          type={shown ? "text" : "password"}
          label="Password"
          autoComplete="current-password"
          error={error}
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
            setError(undefined);
          }}
          aside={
            <Link href="/forgot-password" className={linkClass}>
              Forgot password?
            </Link>
          }
          trailing={
            <ShowButton
              shown={shown}
              what="password"
              onToggle={() => setShown((now) => !now)}
            />
          }
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <Button type="button" variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending} aria-busy={pending}>
            {pending ? "Checking" : "Continue"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Its own component, so closing the dialog also closes the device's prompt */
function PasskeyAgain({
  when,
  page,
  onCancel,
  onConfirmed,
}: {
  when: string;
  page: string;
  onCancel: () => void;
  onConfirmed: () => void;
}) {
  const account = useContext(AccountId);
  const [notice, setNotice] = useState<PasskeyNotice | null>(null);
  const passkey = usePasskeySignIn({
    onSignedIn: (signedIn) => {
      if (signedIn === account) onConfirmed();
      // This page was still showing the account from before
      else window.location.replace(page);
    },
    onFailed: setNotice,
    unfinished: "Passkey sign-in didn't finish. Try again.",
  });
  return (
    <>
      <p className="text-small text-secondary">
        You last signed in {when}. Sign in with your passkey again to keep
        going.
      </p>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Button type="button" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          waiting={passkey.waiting}
          aria-busy={passkey.waiting}
          onClick={() => {
            setNotice(null);
            void passkey.signIn();
          }}
        >
          {passkey.waiting ? "Waiting" : "Use a passkey"}
        </Button>
      </div>
    </>
  );
}
