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
import { recordingFiles } from "./recording-files";
import { forgetRecordings } from "./recordings";
import { savedWeek } from "./saved-week-files";
import { sessionEnd, signedOutNotice } from "./session-end";
import { createTimeZoneSync, deviceTimeZone } from "./time-zone";
import { waitingReviews } from "./waiting-files";

const timeZones = createTimeZoneSync(recallApi.saveTimeZone);

/** The content copy, the saved week, and any recording left behind belong to the account that made them */
function forgetAccount() {
  timeZones.reset();
  contentFiles.clear().catch(() => {});
  void savedWeek.clear();
  forgetRecordings(recordingFiles);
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
  /** Reviews still held after a session end the person didn't choose */
  const [kept, setKept] = useState(0);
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
      setKept(0);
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
    forgetAccount();
    if (end.removeHeld) void waitingReviews.clear();
    else {
      void waitingReviews.pause().then((count) => {
        if (!hadSession.current) setKept(count);
      });
    }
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
    // First, so an app closed right after a sign-out leaves nothing held
    void waitingReviews.clear();
    void savedWeek.clear();
    // The stored session is gone before this request is sent, so offline is fine
    authClient.signOut().catch(() => {});
  }, []);

  const endSession = useCallback(() => {
    // Not marked as chosen, so Sign in says the session ended
    authClient.signOut().catch(() => {});
  }, []);

  const id = data?.user.id ?? null;
  const name = data?.user.name ?? null;
  const endNotice = signedOutNotice({ endedElsewhere, kept });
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
