import { space, touchTarget } from "@meritory/design-tokens";
import {
  doneLine,
  dontKnowResult,
  lineAfterFailedUndo,
  lineAfterSave,
  longWait,
  neverSaves,
  plural,
  RATING_LABELS,
  type RecallRating,
  type ReviewToSave,
  type SavedRating,
  type SittingCard,
  showsUndo,
  tomorrowLine,
  UNDO_ERRORS,
} from "@meritory/recall-client";
import * as Crypto from "expo-crypto";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { AccessibilityInfo, AppState, StyleSheet, View } from "react-native";
import { recallApi } from "../../lib/api";
import { clockMs, moveClock, startClock } from "../../lib/card-clock";
import { loadOffline } from "../../lib/offline";
import {
  keptLine,
  lineText,
  ratedText,
  type SittingLine,
} from "../../lib/offline-copy";
import { useOnline } from "../../lib/online";
import { heldDueAt } from "../../lib/saved-week";
import { savedWeek } from "../../lib/saved-week-files";
import { useTheme } from "../../lib/theme";
import { sendHeld, waitingReviews } from "../../lib/waiting-files";
import { unsavedText } from "../../lib/waiting-reviews";
import { AppText } from "../app-text";
import { Button } from "../button";
import { CountSquares } from "../count-squares";
import { TextLink } from "../text-link";
import { CompanyCard } from "./company-card";
import { MatchingCard } from "./matching-card";
import { OrderingCard } from "./ordering-card";
import { CardBox, type Checked, Label } from "./parts";
import { PickOneCard } from "./pick-one-card";
import { PromptCard } from "./prompt-card";

type Saving =
  | { state: "idle" }
  | { state: "saving" }
  /** Neither the API nor the phone has it */
  | { state: "failed"; review: ReviewToSave; refused: boolean };

/** A rating done in this sitting, with its id to tell whether it still waits */
type Rated = SavedRating & { id: string };

function UndoBar({
  line,
  onUndo,
  locked,
}: {
  line: SittingLine;
  onUndo: () => void;
  /** A rating is saving or failed to save, so Undo waits for it */
  locked: boolean;
}) {
  const { text, failed } = lineText(line);
  return (
    <View style={styles.undo}>
      <AppText
        variant="small"
        color={failed ? "statusDanger" : "textSecondary"}
      >
        {text}
      </AppText>
      {line.kind === "offer" && (
        <TextLink
          label="Undo"
          accessibilityLabel={`Undo the ${RATING_LABELS[line.rating]} rating`}
          onPress={() => !line.busy && !locked && onUndo()}
        />
      )}
    </View>
  );
}

function Done({
  count,
  saved,
  undo,
  heldFor,
  onSend,
  onHome,
}: {
  count: number;
  saved: Rated[];
  undo: ReactNode;
  /** The account the phone may still hold answers for, or null when each one saved */
  heldFor: string | null;
  /** Sends what's held, or null with no connection to send it on */
  onSend: (() => Promise<void>) | null;
  onHome: () => void;
}) {
  const [line, setLine] = useState<string | null>(null);
  const [tomorrow, setTomorrow] = useState<string | null>(null);

  useEffect(() => {
    let current = true;

    async function showSaved() {
      const result = await recallApi.loadDue();
      if (!current) return;
      const now = new Date();
      if (!result.ok) {
        setLine(doneLine(saved, now, null));
        return;
      }
      setLine(doneLine(saved, now, new Date(result.data.dayEndsAt)));
      const newWaiting = result.data.chapters.some((c) => c.new > 0);
      setTomorrow(
        tomorrowLine(
          result.data.dueTomorrow,
          newWaiting,
          result.data.newCardsPerDay,
        ),
      );
    }

    /** False when none of this sitting's answers are held any more */
    async function showHeld(userId: string) {
      const waiting = await waitingReviews.list(userId, true);
      const held = saved.filter(({ id }) => waiting.some((r) => r.id === id));
      if (held.length === 0) return false;
      const offline = await loadOffline(userId);
      if (!current) return true;
      const day = offline.state === "ready" ? offline.day : null;
      const kept = keptLine(held.length, saved.length);
      setLine(doneLine(saved, new Date(), day?.endsAt ?? null, kept));
      setTomorrow(day ? tomorrowLine(day.tomorrow ?? 0, false, 0) : null);
      return true;
    }

    async function show() {
      if (heldFor !== null && (await showHeld(heldFor))) {
        if (!onSend) return;
        await onSend();
        if (!current || (await showHeld(heldFor))) return;
      }
      await showSaved();
    }

    void show();
    return () => {
      current = false;
    };
  }, [saved, heldFor, onSend]);

  return (
    <>
      <View style={styles.bar}>
        <AppText variant="bodyStrong">Recall done</AppText>
        <AppText
          variant="numeric"
          color="textSecondary"
          accessibilityLabel={`${count} of ${count} cards`}
        >
          {count} of {count}
        </AppText>
      </View>
      {undo}
      <CardBox>
        <View accessibilityLiveRegion="polite">
          <AppText variant="display" accessibilityRole="header">
            That's {plural(count, "card")} done
          </AppText>
        </View>
        {line && <AppText>{line}</AppText>}
        {tomorrow && (
          <View style={styles.tight}>
            <Label text="Next up" />
            <AppText>{tomorrow}</AppText>
          </View>
        )}
      </CardBox>
      <Button label="Back to Home" onPress={onHome} />
    </>
  );
}

/** One sitting of due cards, from the first card to the done screen */
export function Sitting({
  items,
  loadedAt,
  offline: startedOffline,
  userId,
  onLeave,
  onSignedOut,
}: {
  items: SittingCard[];
  loadedAt: Date;
  /** The cards came from the phone, with no answer from the server */
  offline: boolean;
  /** The account a rating is held for until it saves */
  userId: string;
  onLeave: () => void;
  onSignedOut: () => void;
}) {
  const theme = useTheme();
  const [index, setIndex] = useState(0);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [saving, setSaving] = useState<Saving>({ state: "idle" });
  const [saved, setSaved] = useState<Rated[]>([]);
  const [missedOnce, setMissedOnce] = useState(false);
  const [line, setLine] = useState<SittingLine | null>(null);
  // Once a rating can't be sent, the rest are held too and go in order behind it
  const [offline, setOffline] = useState(startedOffline);
  const connected = useOnline();
  // Time on the card with the app in front
  const cardClock = useRef(startClock(Date.now(), false));
  // Set before the first await, so a second tap in the same frame waits too
  const inFlight = useRef(false);
  // Ratings sent by I don't know, which can be undone on any card type
  const dontKnowIds = useRef(new Set<string>());

  useEffect(() => {
    const moved = AppState.addEventListener("change", (state) => {
      cardClock.current = moveClock(
        cardClock.current,
        Date.now(),
        state !== "active",
      );
    });
    return () => moved.remove();
  }, []);

  const item = items[index];
  const total = items.length;
  const announce = (text: string) =>
    AccessibilityInfo.announceForAccessibility(text);

  const nextItem = useCallback(() => {
    setIndex((at) => at + 1);
    cardClock.current = startClock(
      Date.now(),
      AppState.currentState !== "active",
    );
  }, []);

  /** Sends what's held, and says so on the line once its rating is in */
  const sendWaiting = useCallback(async () => {
    const { state, dropped } = await sendHeld(userId);
    if (state === "signed_out") {
      onSignedOut();
      return;
    }
    if (state !== "sent" || dropped > 0) return;
    const waiting = await waitingReviews.list(userId, true);
    setLine((now) =>
      now?.kind === "offer" &&
      now.held &&
      !waiting.some(({ id }) => id === now.id)
        ? { ...now, held: false }
        : now,
    );
  }, [userId, onSignedOut]);

  useEffect(() => {
    if (offline && connected) void sendWaiting();
  }, [offline, connected, sendWaiting]);

  /** Counts a rating as done, once the server or the phone has it */
  const finish = useCallback(
    (review: ReviewToSave, dueAt: Date, held: boolean, advance: boolean) => {
      const chapterTitle =
        items.find((i) => i.session === review.card)?.chapterTitle ?? "";
      setSaved((list) => [...list, { id: review.id, chapterTitle, dueAt }]);
      setSaving({ state: "idle" });
      AccessibilityInfo.announceForAccessibility(
        ratedText(review.rating, held),
      );
      const next = lineAfterSave(
        items,
        review.card,
        review.id,
        review.rating,
        dontKnowIds.current.has(review.id),
      );
      setLine(next && { ...next, held });
      if (advance) nextItem();
    },
    [items, nextItem],
  );

  const save = useCallback(
    async (review: ReviewToSave, advance: boolean) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setSaving({ state: "saving" });
      if (offline) {
        const held = await waitingReviews.hold(userId, review).finally(() => {
          inFlight.current = false;
        });
        if (!held) {
          setSaving({ state: "failed", review, refused: false });
          return;
        }
        finish(review, heldDueAt(review, loadedAt), true, advance);
        if (connected) void sendWaiting();
        return;
      }
      // On the phone before the request leaves, so closing the app mid-save doesn't lose it
      const { result, kept } = await waitingReviews
        .save(userId, review, recallApi.saveReview)
        .finally(() => {
          inFlight.current = false;
        });
      if (!result.ok) {
        if (result.reason === "signed_out") {
          onSignedOut();
          return;
        }
        if (kept) {
          setOffline(true);
          finish(review, heldDueAt(review, loadedAt), true, advance);
          return;
        }
        const refused = neverSaves(result);
        setSaving({ state: "failed", review, refused });
        // Nothing was scheduled, so the card can't say when it comes back
        if (refused) setChecked((now) => now && { ...now, wait: null });
        return;
      }
      // Undone since it was sent, so it doesn't count and the sitting moves on
      if (result.data === null) {
        setSaving({ state: "idle" });
        setLine(null);
        if (advance) nextItem();
        return;
      }
      finish(review, new Date(result.data.dueAt), false, advance);
    },
    [
      loadedAt,
      offline,
      connected,
      userId,
      finish,
      sendWaiting,
      nextItem,
      onSignedOut,
    ],
  );

  const review = (rating: RecallRating): ReviewToSave | null =>
    item
      ? {
          id: Crypto.randomUUID(),
          card: item.session,
          rating,
          answeredAt: new Date(),
          durationMs: clockMs(cardClock.current, Date.now()),
        }
      : null;

  // Missed on a free-answer card shows its lesson before the next card
  function rate(rating: RecallRating) {
    const next = review(rating);
    if (!next || !item || inFlight.current || saving.state !== "idle") return;
    const missed = rating === "again";
    if (missed) {
      setChecked({
        right: false,
        dontKnow: false,
        encourage: false,
        wait: longWait(loadedAt, new Date(item.session.next.again)),
      });
    }
    void save(next, !missed);
  }

  function check(right: boolean) {
    if (!item || inFlight.current || saving.state !== "idle") return;
    const rating: RecallRating = right ? "good" : "again";
    setChecked({
      right,
      dontKnow: false,
      encourage: !right && !missedOnce,
      wait: longWait(loadedAt, new Date(item.session.next[rating])),
    });
    if (!right) setMissedOnce(true);
    const next = review(rating);
    if (next) void save(next, false);
  }

  function dontKnow() {
    if (!item || inFlight.current || saving.state !== "idle") return;
    const result = dontKnowResult(item, loadedAt, missedOnce);
    setChecked(result.checked);
    setMissedOnce(true);
    const next = review(result.rating);
    if (!next) return;
    dontKnowIds.current.add(next.id);
    void save(next, false);
  }

  function nextCard() {
    setChecked(null);
    nextItem();
  }

  // Moves on from a rating the API turned down for good, leaving the card as it was
  function skipUnsaved() {
    setSaving({ state: "idle" });
    setLine(null);
    announce("That rating wasn't saved.");
    nextCard();
  }

  /** A held rating may have been sent since, and then the server undoes it */
  async function takeBack(rated: { id: string; held?: boolean }) {
    if (rated.held) {
      const taken = await waitingReviews.takeBack(userId, rated.id);
      if (taken !== "sent") return taken;
    }
    const result = await recallApi.undoReview(rated.id);
    if (result.ok) return "undone";
    // The server turned it down when it arrived, so it never counted
    if (rated.held && result.code === UNDO_ERRORS.notFound) return "undone";
    return result;
  }

  async function undo() {
    if (line?.kind !== "offer" || inFlight.current) return;
    if (saving.state !== "idle") return;
    inFlight.current = true;
    const trying = { ...line, busy: true, stuck: false };
    setLine(trying);
    const taken = await takeBack(line).finally(() => {
      inFlight.current = false;
    });
    if (taken === "failed") {
      const stuck = { ...trying, busy: false, stuck: true };
      setLine(stuck);
      announce(lineText(stuck).text);
      return;
    }
    if (taken === "undone") {
      void savedWeek.undone(userId, line.id);
      if (offline && connected) void sendWaiting();
      setSaved((list) => list.slice(0, -1));
      setLine(null);
      setChecked(null);
      setIndex(line.at);
      cardClock.current = startClock(
        Date.now(),
        AppState.currentState !== "active",
      );
      announce("Rating undone.");
      return;
    }
    if (taken.reason === "signed_out") {
      onSignedOut();
      return;
    }
    const next = lineAfterFailedUndo(trying, taken.code);
    setLine(next);
    announce(lineText(next).text);
  }

  const undoBar =
    line && showsUndo(line, index) ? (
      <UndoBar
        line={line}
        locked={saving.state !== "idle"}
        onUndo={() => void undo()}
      />
    ) : null;

  if (!item) {
    return (
      <Done
        count={saved.length}
        saved={saved}
        undo={undoBar}
        heldFor={offline ? userId : null}
        onSend={connected ? sendWaiting : null}
        onHome={onLeave}
      />
    );
  }

  const busy = saving.state !== "idle" || (line?.kind === "offer" && line.busy);
  const failed = saving.state === "failed" ? saving.review : null;
  const refused = saving.state === "failed" && saving.refused;
  const failedBox = (title: string, text: string, action: ReactNode) => (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="assertive"
      style={[
        styles.failed,
        { borderColor: theme.statusDanger, backgroundColor: theme.bgCard },
      ]}
    >
      <Label text={title} color="statusDanger" />
      <AppText variant="small">{text}</AppText>
      {action}
    </View>
  );
  const after = (
    <>
      {failed &&
        refused &&
        failedBox(
          "That rating can't be saved",
          `We couldn't record ${RATING_LABELS[failed.rating]} for this card, and trying again won't change that. Your earlier answers are saved, and this card stays in your queue.`,
          <Button
            label="Next card"
            variant="secondary"
            onPress={skipUnsaved}
          />,
        )}
      {failed &&
        !refused &&
        failedBox(
          "That rating didn't save",
          unsavedText(RATING_LABELS[failed.rating]),
          <Button
            label="Save again"
            variant="secondary"
            onPress={() =>
              void save(
                failed,
                item.card.type === "prompt" && failed.rating !== "again",
              )
            }
          />,
        )}
      {checked && !failed && (
        <Button
          label="Next card"
          busy={busy}
          onPress={() =>
            !inFlight.current && saving.state === "idle" && nextCard()
          }
        />
      )}
    </>
  );

  const card = item.card;
  const place = `${index + 1} of ${total}`;

  return (
    <>
      <View style={styles.top}>
        <View style={styles.bar}>
          <TextLink label="Stop for now" onPress={onLeave} />
          <AppText
            variant="numeric"
            color="textSecondary"
            accessibilityLabel={`Card ${place}`}
          >
            {place}
          </AppText>
        </View>
        <CountSquares filled={index + 1} total={total} />
      </View>
      {undoBar}
      {item.company ? (
        <CompanyCard
          key={item.key}
          item={item}
          text={item.company}
          now={loadedAt}
          checked={checked}
          saving={busy}
          onRate={rate}
          onDontKnow={dontKnow}
          after={after}
        />
      ) : card.type === "prompt" ? (
        <PromptCard
          key={item.key}
          item={item}
          card={card}
          now={loadedAt}
          checked={checked}
          saving={busy}
          onRate={rate}
          onDontKnow={dontKnow}
          after={after}
        />
      ) : card.type === "pick-one" ? (
        <PickOneCard
          key={item.key}
          item={item}
          card={card}
          checked={checked}
          busy={busy}
          onCheck={check}
          onDontKnow={dontKnow}
          after={after}
        />
      ) : card.type === "ordering" ? (
        <OrderingCard
          key={item.key}
          item={item}
          card={card}
          checked={checked}
          busy={busy}
          onCheck={check}
          onDontKnow={dontKnow}
          after={after}
        />
      ) : (
        <MatchingCard
          key={item.key}
          item={item}
          card={card}
          checked={checked}
          busy={busy}
          onCheck={check}
          onDontKnow={dontKnow}
          after={after}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  top: { gap: space[4] },
  bar: {
    minHeight: touchTarget,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  undo: {
    minHeight: touchTarget,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: space[4],
  },
  tight: { gap: space[1] },
  failed: { gap: space[3], borderWidth: 1, padding: space[4] },
});
