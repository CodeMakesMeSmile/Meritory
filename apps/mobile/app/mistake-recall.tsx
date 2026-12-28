import { space, touchTarget } from "@meritory/design-tokens";
import {
  afterRating,
  doneHeading,
  MISTAKE_RATING_LABELS,
  neverSaves,
  nextLine,
  RECALL_NEVER_SAVES,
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
import {
  MistakeCard,
  type Outcome,
  type SaveAnswer,
} from "../components/mistakes/mistake-card";
import { CardBox } from "../components/recall/parts";
import { Screen } from "../components/screen";
import { TextLink } from "../components/text-link";
import { fetchContent, recallApi } from "../lib/api";
import { phoneRecallItems } from "../lib/mistakes";
import { loadOffline, onlineLimit } from "../lib/offline";
import { heldNextLine, keptLine } from "../lib/offline-copy";
import { useOnline } from "../lib/online";
import { withoutHeld } from "../lib/saved-mistakes";
import { useSession } from "../lib/session";
import { sendHeld, waitingReviews } from "../lib/waiting-files";
import { within } from "../lib/waiting-reviews";

type Load =
  | { state: "loading" }
  | { state: "failed" }
  | {
      state: "ready";
      items: RecallItem[];
      /** Answers are held and sent in order, since the server can't be reached or some wait already */
      offline: boolean;
    };

/** Mistakes needs a connection, so a sitting without one goes back to Home */
const backTo = (offline: boolean) =>
  offline
    ? ({ label: "Back to Home", href: "/" } as const)
    : ({ label: "Back to Mistakes", href: "/mistakes" } as const);

function Done({
  done,
  held,
  heldFor,
  notice,
  onSend,
  onBack,
}: {
  done: readonly RecalledMistake[];
  /** The step each mistake was on when its right answer was held, by its id */
  held: ReadonlyMap<string, RecallItem["step"]>;
  /** The account the phone may still hold answers for, or null when each one saved */
  heldFor: string | null;
  notice: string | null;
  /** Sends what's held, or null with no connection to send it on */
  onSend: (() => Promise<void>) | null;
  onBack: () => void;
}) {
  const [kept, setKept] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    async function show(userId: string) {
      const { recalls } = await waitingReviews.held(userId, true);
      const waiting = done.filter(({ id }) =>
        recalls.some(({ mistakeId }) => mistakeId === id),
      ).length;
      if (current) setKept(waiting ? keptLine(waiting, done.length) : null);
      return waiting > 0;
    }
    async function start(userId: string) {
      if (!(await show(userId)) || !onSend) return;
      await onSend();
      await show(userId);
    }
    if (heldFor !== null) void start(heldFor);
    return () => {
      current = false;
    };
  }, [done, heldFor, onSend]);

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
        {kept && <AppText>{kept}</AppText>}
        {done.map(({ id, title, next }) => {
          const step = held.get(id);
          return (
            <View key={id} style={styles.tight}>
              <AppText variant="bodyStrong">{title}</AppText>
              <AppText variant="small" color="textSecondary">
                {step ? heldNextLine(step) : nextLine(next)}
              </AppText>
            </View>
          );
        })}
      </CardBox>
      <Button label={backTo(heldFor !== null).label} onPress={onBack} />
    </>
  );
}

/** Today's mistakes, each asked until it's right */
function Sitting({
  items,
  offline: startedOffline,
  userId,
  onLeave,
  onSignedOut,
}: {
  items: RecallItem[];
  offline: boolean;
  /** The account an answer is held for until it saves */
  userId: string;
  onLeave: (offline: boolean) => void;
  onSignedOut: () => void;
}) {
  const [sitting, setSitting] = useState(() => startSitting(items));
  // Once an answer can't be sent, the rest are held too and go in order behind it
  const [offline, setOffline] = useState(startedOffline);
  const [held, setHeld] = useState<ReadonlyMap<string, RecallItem["step"]>>(
    new Map(),
  );
  const connected = useOnline();
  const [notice, setNotice] = useState<string | null>(null);
  const [missedOnce, setMissedOnce] = useState(false);
  const { turns, done } = sitting;
  const [turn] = turns;

  const sendWaiting = useCallback(async () => {
    if ((await sendHeld(userId)).state === "signed_out") onSignedOut();
  }, [userId, onSignedOut]);

  useEffect(() => {
    if (offline && connected) void sendWaiting();
  }, [offline, connected, sendWaiting]);

  const save: SaveAnswer = useCallback(
    async (answer) => {
      const kept = { kind: "held", rating: answer.rating } as const;
      if (offline) {
        if (!(await waitingReviews.holdRecall(userId, answer))) return "failed";
        if (connected) void sendWaiting();
        return kept;
      }
      // On the phone before the request leaves, so closing the app mid-save doesn't lose it
      const saved = await waitingReviews.saveRecall(
        userId,
        answer,
        recallApi.saveMistakeRecall,
      );
      const { result } = saved;
      if (result.ok) {
        return { ...kept, kind: "saved", next: result.data.next };
      }
      if (result.reason === "signed_out") {
        onSignedOut();
        return "signed_out";
      }
      if (saved.kept) {
        setOffline(true);
        return kept;
      }
      return neverSaves(result, RECALL_NEVER_SAVES)
        ? { kind: "refused", code: result.code }
        : "failed";
    },
    [offline, connected, userId, sendWaiting, onSignedOut],
  );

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
      const { kind, rating } = outcome;
      const { id, step } = turn.item;
      if (rating === "missed") setMissedOnce(true);
      else if (kind === "held") setHeld((now) => new Map(now).set(id, step));
      setNotice(null);
      AccessibilityInfo.announceForAccessibility(
        `Last answer ${kind === "held" ? "kept on this phone" : "saved"} as ${MISTAKE_RATING_LABELS[rating]}.`,
      );
      const next = kind === "saved" ? outcome.next : null;
      setSitting((now) => afterRating(now, rating, next));
    },
    [turn],
  );

  const leave = () => onLeave(offline);

  if (!turn) {
    return (
      <Done
        done={done}
        held={held}
        heldFor={offline ? userId : null}
        notice={notice}
        onSend={connected ? sendWaiting : null}
        onBack={leave}
      />
    );
  }

  const at = done.length + 1;
  const total = done.length + turns.length;
  const place = `${at} of ${total}`;

  return (
    <>
      <View style={styles.top}>
        <View style={styles.bar}>
          <TextLink label="Stop for now" onPress={leave} />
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
        onSave={save}
        onDone={settle}
      />
    </>
  );
}

export default function MistakeRecall() {
  const router = useRouter();
  const { user, endSession, endWeek } = useSession();
  const userId = user?.id ?? null;
  const [load, setLoad] = useState<Load>({ state: "loading" });

  const start = useCallback(async () => {
    if (userId === null) return;
    setLoad({ state: "loading" });
    // Answers held from before go first, so the mistakes they moved on aren't asked again
    if ((await sendHeld(userId)).state === "signed_out") {
      endSession();
      return;
    }
    const loaded = await within(
      Promise.all([fetchContent(), recallApi.loadMistakes()]),
      await onlineLimit(userId),
      null,
    );
    const [content, mistakes] = loaded ?? [];
    if (content?.ok && mistakes?.ok) {
      const { recalls } = await waitingReviews.held(userId, true);
      const open = withoutHeld(mistakes.data.mistakes, recalls);
      setLoad({
        state: "ready",
        items: phoneRecallItems(content.content, open),
        offline: recalls.length > 0,
      });
      return;
    }
    if (loaded?.some((part) => !part.ok && part.reason === "signed_out")) {
      endSession();
      return;
    }
    const saved = await loadOffline(userId);
    if (saved.state === "over") endWeek();
    else if (saved.state === "none" || !saved.day.mistakes) {
      setLoad({ state: "failed" });
    } else {
      setLoad({
        state: "ready",
        items: phoneRecallItems(saved.content, saved.day.mistakes),
        offline: true,
      });
    }
  }, [userId, endSession, endWeek]);

  useEffect(() => {
    void start();
  }, [start]);

  const back = (offline = false) => router.replace(backTo(offline).href);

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
          <Button
            label="Back to Mistakes"
            variant="secondary"
            onPress={() => back()}
          />
        </View>
      )}
      {load.state === "ready" && userId !== null && (
        <Sitting
          items={load.items}
          offline={load.offline}
          userId={userId}
          onLeave={back}
          onSignedOut={endSession}
        />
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
