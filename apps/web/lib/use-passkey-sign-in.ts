import { useEffect, useRef, useState } from "react";
import {
  anotherTabAsked,
  cancelPasskeyPrompt,
  type PasskeyNotice,
  passkeySignInNotice,
  passkeySuggestionsSupported,
  pickPasskey,
  signInWithPasskey,
} from "./passkeys";

/** The server forgets what it asked the device after 5 minutes, so suggestions renew before then */
const RENEW_MS = 4 * 60 * 1000;

interface PasskeySignInOptions {
  onSignedIn: (account: string) => void;
  onFailed: (notice: PasskeyNotice) => void;
  /** Also offer saved passkeys under the field marked "webauthn" */
  suggest?: boolean;
  /** Replaces "sign in another way" where there's no other way */
  unfinished?: string;
}

/** Signing in with a passkey, from a button and from the browser's own suggestions */
export function usePasskeySignIn({
  onSignedIn,
  onFailed,
  suggest = false,
  unfinished,
}: PasskeySignInOptions) {
  const [waiting, setWaiting] = useState(false);
  const busy = useRef(false);
  const renew = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stale = useRef(false);
  const open = useRef(true);
  const prompting = useRef<symbol | null>(null);

  function setBusy(now: boolean) {
    busy.current = now;
    setWaiting(now);
  }

  async function pick(quiet: boolean) {
    const mine = Symbol("prompt");
    prompting.current = mine;
    const picked = await pickPasskey(quiet);
    // One that was replaced leaves the newer prompt running
    if (prompting.current === mine) prompting.current = null;
    return picked;
  }

  async function finish(response: Parameters<typeof signInWithPasskey>[0]) {
    const result = await signInWithPasskey(response);
    if (!open.current) return;
    // The buttons stay off while the next page loads
    if (result.ok) {
      onSignedIn(result.account);
      return;
    }
    setBusy(false);
    onFailed(passkeySignInNotice(result, unfinished));
    void offer();
  }

  // A tab nobody is looking at waits until they come back
  function renewLater() {
    clearTimeout(renew.current);
    stale.current = false;
    renew.current = setTimeout(() => {
      if (document.hidden) stale.current = true;
      else void offer();
    }, RENEW_MS);
  }

  function onVisible() {
    if (!document.hidden && (stale.current || anotherTabAsked())) void offer();
  }

  async function offer() {
    if (!suggest || !open.current || busy.current) return;
    if (!(await passkeySuggestionsSupported())) return;
    if (!open.current || busy.current) return;
    renewLater();
    const picked = await pick(true);
    // Nobody asked for this, so a problem stays quiet and the other ways still work
    if (!picked.ok || !open.current || busy.current) return;
    clearTimeout(renew.current);
    setBusy(true);
    await finish(picked.response);
  }

  async function signIn() {
    if (busy.current) return;
    clearTimeout(renew.current);
    setBusy(true);
    const picked = await pick(false);
    if (!open.current || (!picked.ok && picked.reason === "replaced")) return;
    if (picked.ok) {
      await finish(picked.response);
      return;
    }
    setBusy(false);
    onFailed(passkeySignInNotice(picked, unfinished));
    void offer();
  }

  useEffect(() => {
    open.current = true;
    void offer();
    if (suggest) document.addEventListener("visibilitychange", onVisible);
    return () => {
      open.current = false;
      document.removeEventListener("visibilitychange", onVisible);
      clearTimeout(renew.current);
      // Once it's answered, a prompt on screen belongs to whatever came next
      if (prompting.current) cancelPasskeyPrompt();
    };
  }, []);

  return { waiting, signIn };
}
