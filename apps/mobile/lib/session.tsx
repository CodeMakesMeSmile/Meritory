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
import { sessionEnd } from "./session-end";
import { createTimeZoneSync, deviceTimeZone } from "./time-zone";
import { waitingReviews } from "./waiting-files";

const timeZones = createTimeZoneSync(recallApi.saveTimeZone);

/** The content copy and unsent reviews belong to the account that made them */
function forgetAccount() {
  timeZones.reset();
  contentFiles.clear().catch(() => {});
  void waitingReviews.clear();
}

interface Session {
  user: { name: string } | null;
  loading: boolean;
  /** The session stopped working without this phone signing out */
  endedElsewhere: boolean;
  signOut: () => void;
}

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const { data, isPending } = authClient.useSession();
  const [endedElsewhere, setEndedElsewhere] = useState(false);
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

  const name = data?.user.name ?? null;
  const loading = !firstCheckDone && !signedIn;
  // Session checks on every return to the app must not reload the open screen
  const session = useMemo(
    () => ({
      user: name === null ? null : { name },
      loading,
      endedElsewhere,
      signOut,
    }),
    [name, loading, endedElsewhere, signOut],
  );

  return <SessionContext value={session}>{children}</SessionContext>;
}

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession needs a SessionProvider.");
  return session;
}
