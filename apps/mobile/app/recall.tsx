import { type SittingCard, sittingCards } from "@meritory/recall-client";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { AppText } from "../components/app-text";
import { Button } from "../components/button";
import { Sitting } from "../components/recall/sitting";
import { Screen } from "../components/screen";
import { fetchContent, recallApi } from "../lib/api";
import { loadOffline, onlineLimit } from "../lib/offline";
import { useSession } from "../lib/session";
import { sendHeld } from "../lib/waiting-files";
import { within } from "../lib/waiting-reviews";

type Load =
  | { state: "loading" }
  | { state: "failed" }
  | {
      state: "ready";
      items: SittingCard[];
      loadedAt: Date;
      /** The cards came from the phone, with no answer from the server */
      offline: boolean;
    };

export default function Recall() {
  const router = useRouter();
  const { user, endSession, endWeek } = useSession();
  const userId = user?.id ?? null;
  const [load, setLoad] = useState<Load>({ state: "loading" });

  const start = useCallback(async () => {
    if (userId === null) return;
    setLoad({ state: "loading" });
    // Answers held from before go first, so the cards they rated aren't served again
    if ((await sendHeld(userId)).state === "signed_out") {
      endSession();
      return;
    }
    const loaded = await within(
      Promise.all([fetchContent(), recallApi.loadSession({ company: true })]),
      await onlineLimit(userId),
      null,
    );
    const [content, session] = loaded ?? [];
    if (content?.ok && session?.ok) {
      setLoad({
        state: "ready",
        items: sittingCards(content.content, session.data),
        loadedAt: new Date(),
        offline: false,
      });
      return;
    }
    if (loaded?.some((part) => !part.ok && part.reason === "signed_out")) {
      endSession();
      return;
    }
    const offline = await loadOffline(userId);
    if (offline.state === "over") endWeek();
    else if (offline.state === "none") setLoad({ state: "failed" });
    else {
      setLoad({
        state: "ready",
        items: sittingCards(offline.content, offline.day.session),
        loadedAt: new Date(),
        offline: true,
      });
    }
  }, [userId, endSession, endWeek]);

  useEffect(() => {
    void start();
  }, [start]);

  const home = () => router.replace("/");

  return (
    <Screen bare>
      {load.state === "loading" && (
        <AppText
          variant="small"
          color="textSecondary"
          accessibilityLiveRegion="polite"
        >
          Loading your cards
        </AppText>
      )}
      {load.state === "failed" && (
        <View accessibilityRole="alert" style={styles.block}>
          <AppText variant="bodyStrong">Your cards didn't load</AppText>
          <AppText variant="small" color="textSecondary">
            Check your connection, then try again. Nothing you've done is lost.
          </AppText>
          <Button
            label="Try again"
            variant="secondary"
            onPress={() => void start()}
          />
          <Button label="Back to Home" variant="secondary" onPress={home} />
        </View>
      )}
      {load.state === "ready" && load.items.length === 0 && (
        <View style={styles.block}>
          <AppText variant="bodyStrong">Nothing due right now</AppText>
          <AppText variant="small" color="textSecondary">
            You've done today's cards.
          </AppText>
          <Button label="Back to Home" onPress={home} />
        </View>
      )}
      {load.state === "ready" && load.items.length > 0 && userId !== null && (
        <Sitting
          items={load.items}
          loadedAt={load.loadedAt}
          offline={load.offline}
          userId={userId}
          onLeave={home}
          onSignedOut={endSession}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  block: { gap: 12 },
});
