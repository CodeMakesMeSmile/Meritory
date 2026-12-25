import type { RecordResponse } from "@meritory/contracts";
import { space } from "@meritory/design-tokens";
import { awayLine, SAVE_OFFLINE } from "@meritory/recall-client";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { recordApi } from "../../lib/api";
import { awayAsk, goalHint } from "../../lib/record";
import type { RecordResult } from "../../lib/record-api";
import { AppText } from "../app-text";
import { Button } from "../button";
import { Segmented } from "../segmented";
import { Confirm, type Notice, NoticeLine, Row, Section } from "./parts";

const GOALS = ["1", "2", "3", "4", "5", "6", "7"] as const;
type Goal = (typeof GOALS)[number];

const LOAD_FAILED =
  "Your practice goal didn't load. Check your connection and try again.";
const GOAL_FAILED =
  "That goal didn't save. Check your connection and pick it again.";
const AWAY_FAILED =
  "This week wasn't marked away. Check your connection and try again.";

const days = (goal: number) => `${goal} ${goal === 1 ? "day" : "days"}`;

/** Days a week to aim for, and Away weeks that count neither way */
export function PracticeGoal({
  online,
  onSignedOut,
}: {
  online: boolean;
  onSignedOut: () => void;
}) {
  const [record, setRecord] = useState<RecordResponse | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [saving, setSaving] = useState<"goal" | "away" | null>(null);
  const [askAway, setAskAway] = useState(false);

  const read = useCallback(async () => {
    setLoadFailed(false);
    const result = await recordApi.readRecord();
    if (result.ok) setRecord(result.data);
    else if (result.reason === "signed_out") onSignedOut();
    else setLoadFailed(true);
  }, [onSignedOut]);

  useEffect(() => {
    void read();
  }, [read]);

  /** Keeps the new record, or says why the change didn't go through */
  function settle(
    result: RecordResult<RecordResponse>,
    saved: (next: RecordResponse) => string,
    failed: string,
  ) {
    if (result.ok) {
      setRecord(result.data);
      setNotice({ tone: "success", text: saved(result.data) });
    } else if (result.reason === "signed_out") {
      onSignedOut();
    } else if (result.reason === "offline") {
      setNotice({ tone: "danger", text: SAVE_OFFLINE });
    } else {
      setNotice({ tone: "danger", text: result.message ?? failed });
    }
  }

  async function pickGoal(value: Goal) {
    if (saving) return;
    if (!online) {
      setNotice({ tone: "danger", text: SAVE_OFFLINE });
      return;
    }
    setNotice(null);
    setSaving("goal");
    const result = await recordApi.setPracticeGoal(Number(value));
    setSaving(null);
    settle(
      result,
      // The hint under the days already says when a new goal starts
      (next) =>
        next.nextGoal === null
          ? `Saved. Your goal stays at ${days(next.goal)} a week.`
          : "Saved.",
      GOAL_FAILED,
    );
  }

  async function markAway(week: string) {
    setAskAway(false);
    if (!online) {
      setNotice({ tone: "danger", text: SAVE_OFFLINE });
      return;
    }
    setNotice(null);
    setSaving("away");
    const result = await recordApi.addAwayWeek(week);
    setSaving(null);
    settle(result, () => "Done. This week counts neither way.", AWAY_FAILED);
  }

  const picked = record ? String(record.nextGoal ?? record.goal) : "3";
  const hint = record ? goalHint(record) : null;
  const canMarkAway =
    record !== null && !record.thisWeek.away && record.awayWeeksLeft > 0;

  return (
    <Section
      title="Practice goal"
      description="How many practice days you aim for each week. A change starts next Monday."
    >
      <NoticeLine notice={notice} />
      {loadFailed && (
        <View style={styles.tight}>
          <AppText variant="small" color="statusDanger">
            {LOAD_FAILED}
          </AppText>
          <Button
            label="Try again"
            variant="secondary"
            onPress={() => void read()}
          />
        </View>
      )}
      {record === null && !loadFailed && (
        <AppText
          variant="small"
          color="textSecondary"
          accessibilityLiveRegion="polite"
        >
          Loading your practice goal
        </AppText>
      )}
      {record && (
        <>
          <View style={styles.tight}>
            <Segmented<Goal>
              label="Practice days a week"
              value={picked as Goal}
              onChange={(value) => void pickGoal(value)}
              segments={GOALS.map((value) => ({
                value,
                label: value,
                spoken: days(Number(value)),
              }))}
            />
            {hint && (
              <AppText variant="small" color="textSecondary">
                {hint}
              </AppText>
            )}
          </View>
          <Row>
            <View style={styles.tight}>
              <AppText variant="bodyStrong" accessibilityRole="header">
                Away weeks
              </AppText>
              <AppText variant="small" color="textSecondary">
                {awayLine(record)}
              </AppText>
            </View>
            {canMarkAway && (
              <Button
                label={saving === "away" ? "Marking" : "Mark this week away"}
                variant="secondary"
                busy={saving === "away"}
                onPress={() => {
                  if (saving) return;
                  setNotice(null);
                  setAskAway(true);
                }}
              />
            )}
          </Row>
          {/* TODO: MER-58 add the Monday summary and goal reminder switches here once their API exists */}
          {askAway && (
            <Confirm onClose={() => setAskAway(false)}>
              <AppText variant="heading3" accessibilityRole="header">
                Mark this week away?
              </AppText>
              <AppText variant="small" color="textSecondary">
                {awayAsk(record.awayWeeksLeft, record.thisWeek.practiceDays)}
              </AppText>
              <Button
                label="Mark it away"
                onPress={() => void markAway(record.thisWeek.start)}
              />
              <Button
                label="Cancel"
                variant="secondary"
                onPress={() => setAskAway(false)}
              />
            </Confirm>
          )}
        </>
      )}
    </Section>
  );
}

const styles = StyleSheet.create({
  tight: { gap: space[1] },
});
