import type { AppStateStatus } from "react-native";

/** The part of React Native's AppState this needs */
interface App {
  addEventListener(
    type: "change",
    listener: (state: AppStateStatus) => void,
  ): { remove(): void };
}

/** Where one load stands among the others on its screen */
export interface Turn {
  /** A failure leaves what's showing, since nobody asked for this load */
  quiet: boolean;
  /** False once a newer load has started, so this one changes nothing */
  latest(): boolean;
}

/**
 * Runs a screen's loads so only the newest one counts. One that starts when the
 * app comes back is quiet, unless it replaces a load that wasn't and hadn't
 * finished, because someone is still waiting on that one.
 */
export function newestLoad() {
  let newest = 0;
  let awaited = false;
  return async (load: (turn: Turn) => Promise<void>, returned = false) => {
    newest += 1;
    const mine = newest;
    const latest = () => mine === newest;
    if (!returned) awaited = true;
    try {
      await load({ quiet: !awaited, latest });
    } finally {
      if (latest()) awaited = false;
    }
  };
}

/**
 * Loads a screen when it opens, and again each time the app comes back, since
 * the website can change the same account. Stops when the screen closes.
 */
export function keepCurrent(app: App, load: (returned: boolean) => void) {
  load(false);
  const change = app.addEventListener("change", (state) => {
    if (state === "active") load(true);
  });
  return () => change.remove();
}
