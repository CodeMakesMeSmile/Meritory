"use client";

import type { RecordResponse } from "@meritory/contracts";
import { awayLine, SAVE_OFFLINE } from "@meritory/recall-client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Alert } from "@/components/alert";
import { Button } from "@/components/button";
import { Dialog } from "@/components/dialog";
import { Segmented } from "@/components/segmented";
import {
  addAwayWeek,
  type RecordResult,
  readRecord,
  setPracticeGoal,
} from "@/lib/record-api";
import { Card, Row } from "./card";

const GOALS = ["1", "2", "3", "4", "5", "6", "7"] as const;
type Goal = (typeof GOALS)[number];

const LOAD_FAILED =
  "Your practice goal didn't load. Check your connection and try again.";
const GOAL_FAILED =
  "That goal didn't save. Check your connection and pick it again.";
const AWAY_FAILED =
  "This week wasn't marked away. Check your connection and try again.";

const days = (goal: number) => `${goal} ${goal === 1 ? "day" : "days"}`;

/** What the goal row says under the choice, once a change waits for Monday */
export function goalHint(record: RecordResponse): string | null {
  if (record.nextGoal === null || record.nextGoal === record.goal) return null;
  return `This week's goal stays at ${days(record.goal)}. ${days(record.nextGoal)} a week starts next Monday.`;
}

/** What marking this week away uses up, said before it's done */
export function awayAsk(left: number): string {
  const uses =
    left === 1
      ? "It's your last Away week this quarter"
      : `It uses 1 of the ${left} Away weeks you have left this quarter`;
  return `This week will count neither way on your record. ${uses}, and it can't be taken back.`;
}

type Notice = { tone: "success" | "danger"; text: string } | null;

/** Days a week to aim for, and Away weeks that count neither way */
export function PracticeGoalCard({
  initial = null,
}: {
  /** The record to start from, so tests can show each state */
  initial?: RecordResponse | null;
}) {
  const router = useRouter();
  const [record, setRecord] = useState<RecordResponse | null>(initial);
  const [loadFailed, setLoadFailed] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [saving, setSaving] = useState<"goal" | "away" | null>(null);
  const [askAway, setAskAway] = useState(false);

  const toSignIn = useCallback(
    () => router.replace("/sign-in?next=/account"),
    [router],
  );

  useEffect(() => {
    if (initial) return;
    let live = true;
    void readRecord().then((result) => {
      if (!live) return;
      if (result.ok) setRecord(result.data);
      else if (result.reason === "signed_out") toSignIn();
      else setLoadFailed(true);
    });
    return () => {
      live = false;
    };
  }, [initial, toSignIn]);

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
      toSignIn();
    } else if (result.reason === "offline") {
      setNotice({ tone: "danger", text: SAVE_OFFLINE });
    } else {
      setNotice({ tone: "danger", text: result.message ?? failed });
    }
  }

  async function pickGoal(value: Goal) {
    if (saving) return;
    setNotice(null);
    setSaving("goal");
    const result = await setPracticeGoal(Number(value));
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
    setNotice(null);
    setSaving("away");
    const result = await addAwayWeek(week);
    setSaving(null);
    settle(result, () => "Done. This week counts neither way.", AWAY_FAILED);
  }

  const picked = record ? String(record.nextGoal ?? record.goal) : "3";
  const canMarkAway =
    record !== null && !record.thisWeek.away && record.awayWeeksLeft > 0;

  return (
    <Card
      title="Practice goal"
      description="How many practice days you aim for each week. A change starts next Monday."
    >
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {loadFailed && <Alert tone="danger">{LOAD_FAILED}</Alert>}
      {record === null && !loadFailed && (
        <p className="text-small text-secondary">Loading your practice goal</p>
      )}
      {record && (
        <>
          <Segmented<Goal>
            label="Practice days a week"
            labelHidden
            stretch
            value={picked as Goal}
            onChange={(value) => void pickGoal(value)}
            hint={goalHint(record) ?? undefined}
            segments={GOALS.map((value) => ({
              value,
              label: value,
              detail: value === "1" ? "day" : "days",
            }))}
          />
          <Row className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <h3 className="text-body font-semibold">Away weeks</h3>
              <p className="text-small text-secondary">{awayLine(record)}</p>
            </div>
            {canMarkAway && (
              <Button
                variant="secondary"
                className="w-full sm:w-50"
                disabled={saving !== null}
                waiting={saving === "away"}
                aria-busy={saving === "away"}
                onClick={() => setAskAway(true)}
              >
                {saving === "away" ? "Marking" : "Mark this week away"}
              </Button>
            )}
          </Row>
          {/* TODO: MER-58 add the Monday summary and goal reminder switches here once their API exists */}
          <Dialog
            open={askAway}
            title="Mark this week away?"
            onClose={() => setAskAway(false)}
          >
            <p className="text-small text-secondary">
              {awayAsk(record.awayWeeksLeft)}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Button variant="secondary" onClick={() => setAskAway(false)}>
                Cancel
              </Button>
              <Button onClick={() => void markAway(record.thisWeek.start)}>
                Mark it away
              </Button>
            </div>
          </Dialog>
        </>
      )}
    </Card>
  );
}
