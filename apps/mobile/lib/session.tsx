import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState } from "react-native";
import { recallApi } from "./api";
import { authClient } from "./auth-client";
import { contentFiles } from "./content-files";
import { sessionEnd, signedOutNotice } from "./session-end";
import { createTimeZoneSync, deviceTimeZone } from "./time-zone";
import { waitingReviews } from "./waiting-files";

const timeZones = createTimeZoneSync(recallApi.saveTimeZone);

/**
 * The content copy and unsent reviews belong to the account that made them.
 * Answers with how many reviews went, so their removal is never silent.
 */
function forgetAccount(): Promise<number> {
  timeZones.reset();
  contentFiles.clear().catch(() => {});
  return waitingReviews.clear();
}

interface Session {
  user: { id: string; name: string } | null;
  loading: boolean;
  /** What Sign in says when the session ended without this phone asking */
  endNotice: string | null;
  /** The person chose to sign out */
  signOut: () => void;
  /** The API stopped accepting the session, so Sign in says what happened */
  endSession: () => void;
}

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const { data, isPending } = authClient.useSession();
  const [endedElsewhere, setEndedElsewhere] = useState(false);
  /** Held reviews removed by a session end the person didn't choose */
  const [removed, setRemoved] = useState(0);
  // Later checks report pending too, and hiding the routes for those loses the screen
  const [firstCheckDone, setFirstCheckDone] = useState(false);
  const hadSession = useRef(false);
  const choseSignOut = useRef(false);
  const signedIn = data != null;

  useEffect(() => {
    if (!isPending || signedIn) setFirstCheckDone(true);
    if (signedIn) {
      hadSession.current = true;
      choseSignOut.current = false;
      setEndedElsewhere(false);
      setRemoved(0);
      return;
    }
    const end = sessionEnd({
      signedIn,
      pending: isPending,
      hadSession: hadSession.current,
      choseSignOut: choseSignOut.current,
    });
    if (!end.forget) return;
    hadSession.current = false;
    const chosen = choseSignOut.current;
    void forgetAccount().then((count) => {
      // A chosen sign-out was asked about these before it went ahead
      if (!chosen && count > 0 && !hadSession.current) setRemoved(count);
    });
    if (!end.endedElsewhere) return;
    setEndedElsewhere(true);
    // Removes the stored cookie, which the server no longer accepts
    authClient.signOut().catch(() => {});
  }, [signedIn, isPending]);

  useEffect(() => {
    if (!signedIn) return;
    const sync = () => void timeZones.sync(deviceTimeZone());
    sync();
    // The zone can change while the app waits in the background
    const returned = AppState.addEventListener("change", (state) => {
      if (state === "active") sync();
    });
    return () => returned.remove();
  }, [signedIn]);

  const signOut = useCallback(() => {
    choseSignOut.current = true;
    // The stored session is gone before this request is sent, so offline is fine
    authClient.signOut().catch(() => {});
  }, []);

  const endSession = useCallback(() => {
    // Not marked as chosen, so Sign in says the session ended
    authClient.signOut().catch(() => {});
  }, []);

  const id = data?.user.id ?? null;
  const name = data?.user.name ?? null;
  const endNotice = signedOutNotice({ endedElsewhere, removed });
  const loading = !firstCheckDone && !signedIn;
  // Session checks on every return to the app must not reload the open screen
  const session = useMemo(
    () => ({
      user: id === null || name === null ? null : { id, name },
      loading,
      endNotice,
      signOut,
      endSession,
    }),
    [id, name, loading, endNotice, signOut, endSession],
  );

  return <SessionContext value={session}>{children}</SessionContext>;
}

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession needs a SessionProvider.");
  return session;
}
