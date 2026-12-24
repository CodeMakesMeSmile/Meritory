import { space } from "@meritory/design-tokens";
import {
  NOTHING_ANSWERED,
  type PromptCard as PromptCardContent,
  promptOf,
  RATING_LABELS,
  RATINGS,
  type RecallRating,
  type SittingCard,
  shortWait,
} from "@meritory/recall-client";
import { type ReactNode, useEffect, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { useTheme } from "../../lib/theme";
import { AppText, inputFont } from "../app-text";
import { Button } from "../button";
import { Markdown } from "../markdown";
import {
  CardActions,
  CardBox,
  type Checked,
  FeedbackHeading,
  Label,
  Lesson,
  MixUp,
  Prompt,
  recallStyles,
} from "./parts";
import {
  RecordingControls,
  RecordingPlayer,
  useVoiceAnswer,
} from "./recording";

/** The points a good answer covers */
function KeyPoints({ points }: { points: readonly string[] }) {
  return (
    <View style={recallStyles.list} accessibilityLiveRegion="polite">
      <AppText variant="heading3" accessibilityRole="header">
        Key points
      </AppText>
      {points.map((point) => (
        <View key={point} style={styles.point}>
          <AppText color="textSecondary">{"•"}</AppText>
          <View style={recallStyles.fill}>
            <Markdown text={point} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** A free-recall card: answer, show the key points, then rate yourself */
export function PromptCard({
  item,
  card,
  now,
  checked,
  saving,
  onRate,
  onDontKnow,
  after,
}: {
  item: SittingCard;
  card: PromptCardContent;
  now: Date;
  /** Set once the card is rated Missed, to show its lesson */
  checked: Checked | null;
  saving: boolean;
  onRate: (rating: RecallRating) => void;
  onDontKnow: () => void;
  after: ReactNode;
}) {
  const theme = useTheme();
  const [answer, setAnswer] = useState("");
  const [revealed, setRevealed] = useState(false);
  const voice = useVoiceAnswer();
  const { stop: stopRecording, discard: dropRecording } = voice;
  const typed = answer.trim();
  const recorded = voice.state.status === "recorded" ? voice.state : null;

  // The key points end a recording that's still going, and keep it
  const reveal = () => {
    stopRecording();
    setRevealed(true);
  };

  const done = checked !== null;
  // Nothing plays back once the card is rated or given up on
  useEffect(() => {
    if (done) dropRecording();
  }, [done, dropRecording]);

  if (checked?.dontKnow) {
    return (
      <>
        <CardBox>
          <FeedbackHeading {...checked} showWait={false} />
          <Prompt text={promptOf(item)} answered />
          <KeyPoints points={card.points} />
          {card.misconception && <MixUp text={card.misconception} />}
          <Lesson card={card} missed wait={checked.wait} full={false} />
        </CardBox>
        {after}
      </>
    );
  }

  if (checked) {
    return (
      <>
        <CardBox>
          <Prompt text={promptOf(item)} answered />
          <Lesson
            card={card}
            missed
            wait={checked.wait}
            full={false}
            announce
          />
        </CardBox>
        {after}
      </>
    );
  }

  return (
    <>
      <CardBox>
        <Prompt text={promptOf(item)} answered={revealed} />
        {revealed ? (
          <>
            {recorded && (
              <RecordingPlayer
                uri={recorded.uri}
                seconds={recorded.seconds}
                onDelete={dropRecording}
              />
            )}
            {(typed || !recorded) && (
              <View style={[styles.typed, { backgroundColor: theme.bgSunken }]}>
                <Label text="Your answer" color="textSecondary" />
                <AppText variant="small">{typed || NOTHING_ANSWERED}</AppText>
              </View>
            )}
            <KeyPoints points={card.points} />
            {card.misconception && <MixUp text={card.misconception} />}
          </>
        ) : (
          <View style={recallStyles.list}>
            <AppText variant="small" color="textSecondary" nativeID="answer">
              Answer in your own words, out loud or typed. A guess still helps.
            </AppText>
            <TextInput
              value={answer}
              onChangeText={setAnswer}
              multiline
              maxLength={4000}
              accessibilityLabelledBy="answer"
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
            <RecordingControls
              state={voice.state}
              seconds={voice.seconds}
              onRecord={voice.start}
              onStop={stopRecording}
              onDelete={dropRecording}
            />
          </View>
        )}
      </CardBox>
      {revealed ? (
        <View style={recallStyles.blocks}>
          <AppText variant="small" color="textSecondary">
            How did that go? Partly right counts as Missed.
          </AppText>
          <View style={styles.ratings}>
            {RATINGS.map((rating) => {
              const wait = shortWait(now, new Date(item.session.next[rating]));
              return (
                <Pressable
                  key={rating}
                  accessibilityRole="button"
                  accessibilityLabel={`${RATING_LABELS[rating]}, back in ${wait}`}
                  accessibilityState={{ busy: saving }}
                  disabled={saving}
                  onPress={() => onRate(rating)}
                  style={[
                    styles.rating,
                    {
                      borderColor: theme.accentDefault,
                      backgroundColor: theme.bgCard,
                    },
                  ]}
                >
                  <AppText variant="bodyStrong">
                    {RATING_LABELS[rating]}
                  </AppText>
                  <AppText variant="numeric" color="textSecondary">
                    {wait}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : (
        <CardActions onDontKnow={onDontKnow}>
          <Button label="Show key points" onPress={reveal} />
        </CardActions>
      )}
      {after}
    </>
  );
}

const styles = StyleSheet.create({
  typed: { gap: space[1], padding: space[3] },
  point: { flexDirection: "row", gap: space[2] },
  input: {
    minHeight: 96,
    borderWidth: 1,
    padding: space[3],
    fontSize: 16,
    lineHeight: 24,
  },
  ratings: { flexDirection: "row", flexWrap: "wrap", gap: space[2] },
  rating: {
    // Two to a row
    flexBasis: "45%",
    flexGrow: 1,
    minHeight: 64,
    alignItems: "center",
    justifyContent: "center",
    gap: space[1],
    paddingVertical: space[2],
    borderWidth: 1,
  },
});
