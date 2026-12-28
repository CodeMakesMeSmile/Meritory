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
  type UndoLine,
  undoRetryText,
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
import { keptLine } from "../../lib/offline-copy";
import { heldDueAt } from "../../lib/saved-week";
import { savedWeek } from "../../lib/saved-week-files";
import { useTheme } from "../../lib/theme";
import { waitingReviews } from "../../lib/waiting-files";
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
  | {
      state: "failed";
      review: ReviewToSave;
      refused: boolean;
      /** The phone holds it, so it can still be sent after this sitting */
      kept: boolean;
    };

function UndoBar({
  line,
  onUndo,
  locked,
}: {
  line: UndoLine;
  onUndo: () => void;
  /** A rating is saving or failed to save, so Undo waits for it */
  locked: boolean;
}) {
  if (line.kind === "kept") {
    return (
      <View style={styles.undo}>
        <AppText variant="small" color="statusDanger">
          {line.text}
        </AppText>
      </View>
    );
  }
  const label = RATING_LABELS[line.rating];
  return (
    <View style={styles.undo}>
      <AppText
        variant="small"
        color={line.offline ? "statusDanger" : "textSecondary"}
      >
        {line.offline ? undoRetryText(line) : `Last card saved as ${label}.`}
      </AppText>
      <TextLink
        label="Undo"
        accessibilityLabel={`Undo the ${label} rating`}
        onPress={() => !line.busy && !locked && onUndo()}
      />
    </View>
  );
}

function Done({
  count,
  saved,
  undo,
  offlineFor,
  onHome,
}: {
  count: number;
  saved: SavedRating[];
  undo: ReactNode;
  /** The account whose answers the phone is holding, or null after an online sitting */
  offlineFor: string | null;
  onHome: () => void;
}) {
  const [line, setLine] = useState<string | null>(null);
  const [tomorrow, setTomorrow] = useState<string | null>(null);

  useEffect(() => {
    if (offlineFor !== null) {
      void loadOffline(offlineFor).then((offline) => {
        const day = offline.state === "ready" ? offline.day : null;
        const kept = keptLine(saved.length);
        setLine(doneLine(saved, new Date(), day?.endsAt ?? null, kept));
        setTomorrow(day ? tomorrowLine(day.tomorrow ?? 0, false, 0) : null);
      });
      return;
    }
    recallApi.loadDue().then((result) => {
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
    });
  }, [saved, offlineFor]);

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
  offline,
  userId,
  onLeave,
  onSignedOut,
}: {
  items: SittingCard[];
  loadedAt: Date;
  /** The cards came from the phone, so each rating is held there and nothing is sent */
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
  const [saved, setSaved] = useState<SavedRating[]>([]);
  const [missedOnce, setMissedOnce] = useState(false);
  const [line, setLine] = useState<UndoLine | null>(null);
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

  /** Counts a rating as done, once the server or the phone has it */
  const count = useCallback(
    (review: ReviewToSave, dueAt: Date) => {
      const chapterTitle =
        items.find((i) => i.session === review.card)?.chapterTitle ?? "";
      setSaved((list) => [...list, { chapterTitle, dueAt }]);
      setSaving({ state: "idle" });
    },
    [items],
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
          setSaving({ state: "failed", review, refused: false, kept: false });
          return;
        }
        count(review, heldDueAt(review, loadedAt));
        AccessibilityInfo.announceForAccessibility(
          `Last card kept on this phone as ${RATING_LABELS[review.rating]}.`,
        );
        if (advance) nextItem();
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
        const refused = neverSaves(result);
        setSaving({ state: "failed", review, refused, kept });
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
      count(review, new Date(result.data.dueAt));
      AccessibilityInfo.announceForAccessibility(
        `Last card saved as ${RATING_LABELS[review.rating]}.`,
      );
      setLine(
        lineAfterSave(
          items,
          review.card,
          review.id,
          review.rating,
          dontKnowIds.current.has(review.id),
        ),
      );
      if (advance) nextItem();
    },
    [items, loadedAt, offline, userId, count, nextItem, onSignedOut],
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

  async function undo() {
    if (line?.kind !== "offer" || inFlight.current) return;
    if (saving.state !== "idle") return;
    inFlight.current = true;
    setLine({ ...line, busy: true });
    const result = await recallApi.undoReview(line.id).finally(() => {
      inFlight.current = false;
    });
    if (result.ok) {
      void savedWeek.undone(userId, line.id);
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
    if (result.reason === "signed_out") {
      onSignedOut();
      return;
    }
    const next = lineAfterFailedUndo(line, result.code);
    setLine(next);
    announce(next.kind === "kept" ? next.text : undoRetryText(next));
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
        offlineFor={offline ? userId : null}
        onHome={onLeave}
      />
    );
  }

  const busy = saving.state !== "idle" || (line?.kind === "offer" && line.busy);
  const failed = saving.state === "failed" ? saving.review : null;
  const refused = saving.state === "failed" && saving.refused;
  const kept = saving.state === "failed" && saving.kept;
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
          unsavedText(RATING_LABELS[failed.rating], kept),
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
