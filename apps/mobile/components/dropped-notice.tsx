import { space } from "@meritory/design-tokens";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useAnnounced } from "../lib/announced";
import { waitingReviews } from "../lib/waiting-files";
import { droppedLine } from "../lib/waiting-reviews";
import { Alert } from "./alert";
import { TextLink } from "./text-link";

/** Held answers that couldn't be saved, kept in view until the person dismisses them */
export function useDropped() {
  const [dropped, setDropped] = useState(waitingReviews.dropped);
  /** Call with the count still waiting, so the line changes once and is read out once */
  const check = useCallback(() => setDropped(waitingReviews.dropped()), []);
  // Dismissed on another screen, it's gone here before this one loads again
  useFocusEffect(
    useCallback(() => {
      const now = waitingReviews.dropped();
      if (droppedLine(now, 0) === null) setDropped(now);
    }, []),
  );
  const dismiss = useCallback(() => {
    waitingReviews.dismissDropped();
    check();
  }, [check]);
  return { dropped, check, dismiss };
}

export function DroppedNotice({
  dropped: { dropped, dismiss },
  waiting,
}: {
  dropped: ReturnType<typeof useDropped>;
  /** Reviews still on the phone, which aren't saved either */
  waiting: number;
}) {
  const line = droppedLine(dropped, waiting);
  useAnnounced(line);
  if (line === null) return null;
  return (
    <View style={styles.notice}>
      <Alert tone="info" text={line} live={false} />
      <View style={styles.dismiss}>
        <TextLink label="Dismiss" onPress={dismiss} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { gap: space[1] },
  // Keeps the tap area to the word, not the whole row
  dismiss: { alignItems: "flex-start" },
});
