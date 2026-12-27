import {
  addNetworkStateListener,
  getNetworkStateAsync,
  type NetworkState,
} from "expo-network";
import { useEffect, useState } from "react";
import { AppState } from "react-native";

/** Unknown counts as online, so the buttons don't flicker off at launch */
const isOnline = ({ isConnected, isInternetReachable }: NetworkState) =>
  isConnected !== false && isInternetReachable !== false;

/**
 * Whether the phone has a connection. Android cuts the network of an app in the
 * background and doesn't say when it's back, so this only listens while the app
 * is open and asks again each time it returns.
 */
export function useOnline() {
  const [online, setOnline] = useState(true);

  useEffect(() => {
    const check = () => {
      getNetworkStateAsync().then(
        (state) => setOnline(isOnline(state)),
        () => {},
      );
    };
    check();
    const changed = addNetworkStateListener((state) => {
      if (AppState.currentState !== "background") setOnline(isOnline(state));
    });
    const returned = AppState.addEventListener("change", (state) => {
      if (state === "active") check();
    });
    return () => {
      changed.remove();
      returned.remove();
    };
  }, []);

  return online;
}
