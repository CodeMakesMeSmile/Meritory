import { space, touchTarget } from "@meritory/design-tokens";
import {
  afterRating,
  doneHeading,
  MISTAKE_RATING_LABELS,
  nextLine,
  type RecalledMistake,
  type RecallItem,
  refusedText,
  startSitting,
  withoutCurrent,
} from "@meritory/recall-client";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import { Alert } from "../components/alert";
import { AppText } from "../components/app-text";
import { Button } from "../components/button";
import { CountSquares } from "../components/count-squares";
import { MistakeCard, type Outcome } from "../components/mistakes/mistake-card";
import { CardBox } from "../components/recall/parts";
import { Screen } from "../components/screen";
import { TextLink } from "../components/text-link";
import { fetchContent, recallApi } from "../lib/api";
import { phoneRecallItems } from "../lib/mistakes";
import { useSession } from "../lib/session";

type Load =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "ready"; items: RecallItem[] };

function Done({
  done,
  notice,
  onBack,
}: {
  done: readonly RecalledMistake[];
  notice: string | null;
  onBack: () => void;
}) {
  return (
    <>
      {done.length > 0 && (
        <CountSquares filled={done.length} total={done.length} />
      )}
      {notice && <Alert tone="info" text={notice} />}
      <CardBox>
        <View accessibilityLiveRegion="polite">
          <AppText variant="display" accessibilityRole="header">
            {doneHeading(done.length)}
          </AppText>
        </View>
        {done.map(({ id, title, next }) => (
          <View key={id} style={styles.tight}>
            <AppText variant="bodyStrong">{title}</AppText>
            <AppText variant="small" color="textSecondary">
              {nextLine(next)}
            </AppText>
          </View>
        ))}
      </CardBox>
      <Button label="Back to Mistakes" onPress={onBack} />
    </>
  );
}

/** Today's mistakes, each asked until it's right */
function Sitting({
  items,
  onLeave,
  onSignedOut,
}: {
  items: RecallItem[];
  onLeave: () => void;
  onSignedOut: () => void;
}) {
  const [sitting, setSitting] = useState(() => startSitting(items));
  const [notice, setNotice] = useState<string | null>(null);
  const [missedOnce, setMissedOnce] = useState(false);
  const { turns, done } = sitting;
  const [turn] = turns;

  const settle = useCallback(
    (outcome: Outcome) => {
      if (!turn) return;
      if (outcome.kind === "refused") {
        const text = refusedText(turn.item.title, outcome.code);
        setNotice(text);
        AccessibilityInfo.announceForAccessibility(text);
        setSitting(withoutCurrent);
        return;
      }
      const { rating, next } = outcome;
      if (rating === "missed") setMissedOnce(true);
      setNotice(null);
      AccessibilityInfo.announceForAccessibility(
        `Last answer saved as ${MISTAKE_RATING_LABELS[rating]}.`,
      );
      setSitting((now) => afterRating(now, rating, next));
    },
    [turn],
  );

  if (!turn) return <Done done={done} notice={notice} onBack={onLeave} />;

  const at = done.length + 1;
  const total = done.length + turns.length;
  const place = `${at} of ${total}`;

  return (
    <>
      <View style={styles.top}>
        <View style={styles.bar}>
          <TextLink label="Stop for now" onPress={onLeave} />
          <AppText
            variant="numeric"
            color="textSecondary"
            accessibilityLabel={`Mistake ${place}`}
          >
            {place}
          </AppText>
        </View>
        <CountSquares filled={at} total={total} />
      </View>
      {notice && <Alert tone="info" text={notice} />}
      <MistakeCard
        key={`${turn.item.id}/${turn.misses}`}
        turn={turn}
        last={turns.length === 1}
        encourage={!missedOnce}
        onDone={settle}
        onSignedOut={onSignedOut}
      />
    </>
  );
}

export default function MistakeRecall() {
  const router = useRouter();
  const { endSession } = useSession();
  const [load, setLoad] = useState<Load>({ state: "loading" });

  const start = useCallback(async () => {
    setLoad({ state: "loading" });
    const [content, mistakes] = await Promise.all([
      fetchContent(),
      recallApi.loadMistakes(),
    ]);
    if (!content.ok || !mistakes.ok) {
      const signedOut =
        (!content.ok && content.reason === "signed_out") ||
        (!mistakes.ok && mistakes.reason === "signed_out");
      if (signedOut) endSession();
      else setLoad({ state: "failed" });
      return;
    }
    setLoad({
      state: "ready",
      items: phoneRecallItems(content.content, mistakes.data.mistakes),
    });
  }, [endSession]);

  useEffect(() => {
    void start();
  }, [start]);

  const back = () => router.replace("/mistakes");

  return (
    <Screen bare>
      {load.state === "loading" && (
        <AppText
          variant="small"
          color="textSecondary"
          accessibilityLiveRegion="polite"
        >
          Loading your mistakes
        </AppText>
      )}
      {load.state === "failed" && (
        <View accessibilityRole="alert" style={styles.block}>
          <AppText variant="bodyStrong">Your mistakes didn't load</AppText>
          <AppText variant="small" color="textSecondary">
            Check your connection, then try again. Nothing you've done is lost.
          </AppText>
          <Button
            label="Try again"
            variant="secondary"
            onPress={() => void start()}
          />
          <Button label="Back to Mistakes" variant="secondary" onPress={back} />
        </View>
      )}
      {load.state === "ready" && (
        <Sitting items={load.items} onLeave={back} onSignedOut={endSession} />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[3] },
  tight: { gap: space[1] },
  top: { gap: space[4] },
  bar: {
    minHeight: touchTarget,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
});
