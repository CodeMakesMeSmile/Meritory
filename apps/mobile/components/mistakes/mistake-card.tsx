import type { MistakeRecallResponse } from "@meritory/contracts";
import { space, touchTarget } from "@meritory/design-tokens";
import {
  MISTAKE_RATING_LABELS,
  MISTAKE_RATINGS,
  type MistakeRating,
  type RecallItem,
  ratingWait,
  type Turn,
} from "@meritory/recall-client";
import * as Crypto from "expo-crypto";
import * as Linking from "expo-linking";
import { useCallback, useRef, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { recallApi } from "../../lib/api";
import { useTheme } from "../../lib/theme";
import { AppText, inputFont } from "../app-text";
import { Button } from "../button";
import { Markdown } from "../markdown";
import {
  CardActions,
  CardBox,
  FeedbackHeading,
  Label,
  recallStyles,
} from "../recall/parts";
import { TextLink } from "../text-link";

/** How an answer ended: saved, or turned down so trying again can't help */
export type Outcome =
  | {
      kind: "saved";
      rating: MistakeRating;
      next: MistakeRecallResponse["next"];
    }
  | { kind: "refused"; code: string | undefined };

type Phase = "question" | "answer" | "dont-know";

interface Answer {
  /** Made once per answer, so Save again can't count it twice */
  id: string;
  rating: MistakeRating;
}

type Saving =
  | { state: "idle" }
  | { state: "saving"; answer: Answer }
  | { state: "failed"; answer: Answer }
  | { state: "settled"; outcome: Outcome };

function Question({
  item,
  answered = false,
}: {
  item: RecallItem;
  answered?: boolean;
}) {
  return (
    <AppText
      variant={answered ? "bodyStrong" : "prompt"}
      accessibilityRole="header"
    >
      What did you want to remember from "{item.title}"?
    </AppText>
  );
}

/** The learner's own line, then why it works and where to read more */
function LineAndLesson({
  item: { line, lesson, chapter },
}: {
  item: RecallItem;
}) {
  return (
    <>
      <View style={recallStyles.list} accessibilityLiveRegion="polite">
        <AppText variant="heading3" accessibilityRole="header">
          Your line to remember
        </AppText>
        <AppText>{line ?? "You didn't write one for this problem."}</AppText>
      </View>
      <View style={recallStyles.list}>
        {lesson && (
          <>
            <AppText variant="heading3" accessibilityRole="header">
              {lesson.title}
            </AppText>
            <Markdown text={lesson.explanation} />
          </>
        )}
        <View style={styles.link}>
          <TextLink
            label={`Read ${chapter.title} on the website`}
            role="link"
            accessibilityHint="Opens the chapter in your browser"
            onPress={() => void Linking.openURL(chapter.href)}
          />
        </View>
      </View>
    </>
  );
}

function TypedAnswer({ text }: { text: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.typed, { backgroundColor: theme.bgSunken }]}>
      <Label text="Your answer" color="textSecondary" />
      <AppText variant="small">
        {text.trim() ||
          "Nothing typed. Compare what you thought with your line."}
      </AppText>
    </View>
  );
}

function Ratings({
  step,
  picked,
  busy,
  onRate,
}: {
  step: RecallItem["step"];
  /** The rating that didn't save, which stays filled until it does */
  picked: MistakeRating | null;
  busy: boolean;
  onRate: (rating: MistakeRating) => void;
}) {
  const theme = useTheme();
  return (
    <View style={recallStyles.blocks}>
      <AppText variant="small" color="textSecondary">
        How did that go? Partly right counts as Missed.
      </AppText>
      <View style={styles.ratings}>
        {MISTAKE_RATINGS.map((rating) => {
          const filled = rating === picked;
          const wait = ratingWait(step, rating);
          return (
            <Pressable
              key={rating}
              accessibilityRole="button"
              accessibilityLabel={`${MISTAKE_RATING_LABELS[rating]}, back ${wait === "today" ? "today" : `in ${wait.replace(" d", " days")}`}`}
              accessibilityState={{ busy, disabled: busy || picked !== null }}
              disabled={busy || picked !== null}
              onPress={() => onRate(rating)}
              style={[
                styles.rating,
                {
                  borderColor: theme.accentDefault,
                  backgroundColor: filled ? theme.accentDefault : theme.bgCard,
                },
              ]}
            >
              <AppText
                variant="bodyStrong"
                style={filled ? { color: theme.textOnAccent } : undefined}
              >
                {MISTAKE_RATING_LABELS[rating]}
              </AppText>
              <AppText
                variant="numeric"
                color="textSecondary"
                style={filled ? { color: theme.textOnAccent } : undefined}
              >
                {wait}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function NotSaved({
  rating,
  onSaveAgain,
}: {
  rating: MistakeRating;
  onSaveAgain: () => void;
}) {
  const theme = useTheme();
  return (
    <View style={recallStyles.blocks}>
      <View
        accessibilityRole="alert"
        accessibilityLiveRegion="assertive"
        style={[
          styles.failed,
          { borderColor: theme.statusDanger, backgroundColor: theme.bgCard },
        ]}
      >
        <AppText variant="smallStrong" color="statusDanger">
          That answer didn't save
        </AppText>
        <AppText variant="small">
          The connection dropped before {MISTAKE_RATING_LABELS[rating]} reached
          us. Your answer is still here.
        </AppText>
      </View>
      <Button label="Save again" variant="secondary" onPress={onSaveAgain} />
    </View>
  );
}

/** One mistake: recall the line, compare it, then rate yourself */
export function MistakeCard({
  turn: { item, misses },
  last,
  encourage,
  onDone,
  onSignedOut,
}: {
  turn: Turn;
  /** Nothing else is left, so a miss comes straight back */
  last: boolean;
  /** The first miss of the sitting, which gets the reminder that trying helps */
  encourage: boolean;
  onDone: (outcome: Outcome) => void;
  onSignedOut: () => void;
}) {
  const theme = useTheme();
  const [phase, setPhase] = useState<Phase>("question");
  const [typed, setTyped] = useState("");
  const [problemOpen, setProblemOpen] = useState(false);
  const [saving, setSaving] = useState<Saving>({ state: "idle" });
  // Set before the first await, so a second tap in the same frame waits too
  const inFlight = useRef(false);

  const save = useCallback(
    async (answer: Answer, stay: boolean) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setSaving({ state: "saving", answer });
      const { id, rating } = answer;
      const result = await recallApi
        .saveMistakeRecall(item.id, { id, step: item.step, rating })
        .finally(() => {
          inFlight.current = false;
        });
      if (!result.ok && result.reason === "signed_out") {
        onSignedOut();
        return;
      }
      if (!result.ok && !result.refused) {
        setSaving({ state: "failed", answer });
        return;
      }
      const outcome: Outcome = result.ok
        ? { kind: "saved", rating, next: result.data.next }
        : { kind: "refused", code: result.code };
      if (stay) setSaving({ state: "settled", outcome });
      else onDone(outcome);
    },
    [item, onDone, onSignedOut],
  );

  const rate = (rating: MistakeRating) => {
    if (saving.state !== "idle") return;
    void save({ id: Crypto.randomUUID(), rating }, false);
  };

  // Saves Missed, then waits on this card so there's time to read it
  const dontKnow = () => {
    if (saving.state !== "idle") return;
    setPhase("dont-know");
    void save({ id: Crypto.randomUUID(), rating: "missed" }, true);
  };

  const failed = saving.state === "failed" ? saving.answer : null;
  const notSaved = failed && (
    <NotSaved
      rating={failed.rating}
      onSaveAgain={() => void save(failed, phase === "dont-know")}
    />
  );

  if (phase === "dont-know") {
    return (
      <>
        <CardBox>
          <View style={recallStyles.tight}>
            <FeedbackHeading
              right={false}
              dontKnow
              encourage={encourage}
              wait={null}
            />
            {!last && (
              <AppText variant="small" color="textSecondary">
                You'll get another go at the end.
              </AppText>
            )}
          </View>
          <Question item={item} answered />
          <LineAndLesson item={item} />
        </CardBox>
        {notSaved ?? (
          <Button
            label={last ? "Have another go" : "Next mistake"}
            busy={saving.state !== "settled"}
            onPress={() => saving.state === "settled" && onDone(saving.outcome)}
          />
        )}
      </>
    );
  }

  if (phase === "answer") {
    return (
      <>
        <CardBox>
          <Question item={item} answered />
          <TypedAnswer text={typed} />
          <LineAndLesson item={item} />
        </CardBox>
        <Ratings
          step={item.step}
          picked={failed?.rating ?? null}
          busy={saving.state === "saving"}
          onRate={rate}
        />
        {notSaved}
      </>
    );
  }

  return (
    <>
      <CardBox>
        <Question item={item} />
        <View>
          {misses > 0 && (
            <AppText variant="small">
              You missed this one earlier. Here's another go.
            </AppText>
          )}
          <AppText variant="small" color="textSecondary">
            {item.missed}
          </AppText>
          <View style={styles.link}>
            <TextLink
              label={problemOpen ? "Hide the problem" : "Show the problem"}
              onPress={() => setProblemOpen((open) => !open)}
            />
          </View>
          {problemOpen && (
            <View style={[styles.problem, { borderColor: theme.borderSubtle }]}>
              <Markdown text={item.problem} variant="small" />
            </View>
          )}
        </View>
        <View style={recallStyles.list}>
          <AppText variant="small" color="textSecondary" nativeID="line">
            Answer in your own words, out loud or typed. A guess still helps.
          </AppText>
          <TextInput
            value={typed}
            onChangeText={setTyped}
            multiline
            maxLength={4000}
            accessibilityLabelledBy="line"
            accessibilityLabel="Your answer"
            textAlignVertical="top"
            style={[
              styles.input,
              {
                borderColor: theme.borderDefault,
                backgroundColor: theme.bgCard,
                color: theme.textPrimary,
                fontFamily: inputFont,
              },
            ]}
          />
        </View>
      </CardBox>
      <CardActions onDontKnow={dontKnow}>
        <Button label="Show my line" onPress={() => setPhase("answer")} />
      </CardActions>
    </>
  );
}

const styles = StyleSheet.create({
  link: { minHeight: touchTarget, alignItems: "flex-start" },
  problem: {
    borderTopWidth: 1,
    borderBottomWidth: 1,
    paddingVertical: space[4],
    marginTop: space[1],
  },
  typed: { gap: space[1], padding: space[3] },
  input: {
    minHeight: 96,
    borderWidth: 1,
    padding: space[3],
    fontSize: 16,
    lineHeight: 24,
  },
  ratings: { flexDirection: "row", gap: space[2] },
  rating: {
    flex: 1,
    minHeight: 64,
    alignItems: "center",
    justifyContent: "center",
    gap: space[1],
    paddingVertical: space[2],
    borderWidth: 1,
  },
  failed: { gap: space[1], borderWidth: 1, padding: space[3] },
});
