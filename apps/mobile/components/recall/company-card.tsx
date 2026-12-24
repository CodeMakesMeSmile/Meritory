import type { CompanyCardText } from "@meritory/contracts";
import { space, touchTarget } from "@meritory/design-tokens";
import {
  foundOnLine,
  RATING_LABELS,
  RATINGS,
  type RecallRating,
  type SittingCard,
  shortWait,
  sourceLabel,
} from "@meritory/recall-client";
import * as Linking from "expo-linking";
import { type ReactNode, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { linkTarget } from "../../lib/markdown-nodes";
import { useTheme } from "../../lib/theme";
import { AppText, inputFont } from "../app-text";
import { Button } from "../button";
import {
  CardActions,
  CardBox,
  type Checked,
  FeedbackHeading,
  Label,
  recallStyles,
  waitLine,
} from "./parts";

function Question({
  text,
  answered,
}: {
  text: CompanyCardText;
  answered: boolean;
}) {
  return (
    <View style={recallStyles.tight}>
      <AppText variant="smallStrong" color="textAccent">
        {text.company}
      </AppText>
      <AppText variant={answered ? "bodyStrong" : "prompt"}>
        {text.question}
      </AppText>
    </View>
  );
}

/** The answer and where it came from, all as plain text */
function Answer({ text }: { text: CompanyCardText }) {
  const url = text.url ? linkTarget(text.url) : null;
  return (
    <View style={recallStyles.list} accessibilityLiveRegion="polite">
      <AppText variant="heading3" accessibilityRole="header">
        Answer
      </AppText>
      <AppText>{text.answer}</AppText>
      <View style={recallStyles.tight}>
        <Label text="Source" />
        {url ? (
          <Pressable
            accessibilityRole="link"
            accessibilityHint="Opens in your browser"
            onPress={() => void Linking.openURL(url)}
            style={styles.link}
          >
            <AppText variant="small">
              <AppText variant="smallStrong" color="textAccent">
                {sourceLabel(url)}
              </AppText>
              {text.foundOn && (
                <AppText variant="small" color="textSecondary">
                  {`, ${foundOnLine(text.foundOn).replace("Found", "found")}`}
                </AppText>
              )}
            </AppText>
          </Pressable>
        ) : (
          <AppText variant="small" color="textSecondary">
            Your note
          </AppText>
        )}
      </View>
    </View>
  );
}

/** A company fact as a free-answer card, its words shown exactly as saved */
export function CompanyCard({
  item,
  text,
  now,
  checked,
  saving,
  onRate,
  onDontKnow,
  after,
}: {
  item: SittingCard;
  text: CompanyCardText;
  now: Date;
  checked: Checked | null;
  saving: boolean;
  onRate: (rating: RecallRating) => void;
  onDontKnow: () => void;
  after: ReactNode;
}) {
  const theme = useTheme();
  const [answer, setAnswer] = useState("");
  const [revealed, setRevealed] = useState(false);
  const typed = answer.trim();

  if (checked) {
    return (
      <>
        <CardBox>
          <FeedbackHeading {...checked} showWait={false} />
          <Question text={text} answered />
          <Answer text={text} />
          {checked.wait !== null && (
            <AppText variant="small" color="textSecondary">
              {waitLine(false, checked.wait)}
            </AppText>
          )}
        </CardBox>
        {after}
      </>
    );
  }

  return (
    <>
      <CardBox>
        <Question text={text} answered={revealed} />
        {revealed ? (
          <>
            <View style={[styles.typed, { backgroundColor: theme.bgSunken }]}>
              <Label text="Your answer" color="textSecondary" />
              <AppText variant="small">
                {typed ||
                  "Nothing typed. Compare the answer with what you thought."}
              </AppText>
            </View>
            <Answer text={text} />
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
          <Button label="Show answer" onPress={() => setRevealed(true)} />
        </CardActions>
      )}
      {after}
    </>
  );
}

const styles = StyleSheet.create({
  typed: { gap: space[1], padding: space[3] },
  link: { minHeight: touchTarget, justifyContent: "center" },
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
