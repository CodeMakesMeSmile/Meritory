import { useEffect } from "react";
import { AccessibilityInfo } from "react-native";

/** Reads a line out when it first shows and each time it changes, after anything already being read */
export function useAnnounced(text: string | null) {
  useEffect(() => {
    if (text === null) return;
    AccessibilityInfo.announceForAccessibilityWithOptions(text, {
      queue: true,
    });
  }, [text]);
}
