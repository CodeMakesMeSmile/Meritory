"use client";

import type { RecordResponse, Weekday } from "@meritory/contracts";
import { awayLine, SAVE_OFFLINE } from "@meritory/recall-client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Alert } from "@/components/alert";
import { Button } from "@/components/button";
import { Dialog } from "@/components/dialog";
import { Segmented } from "@/components/segmented";
import {
  addAwayWeek,
  type RecordResult,
  readRecord,
  setPracticeEmails,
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
const EMAIL_FAILED =
  "That change didn't save. Check your connection and try again.";

const DAYS: { value: Weekday; label: string; name: string }[] = [
  { value: "monday", label: "Mon", name: "Mondays" },
  { value: "tuesday", label: "Tue", name: "Tuesdays" },
  { value: "wednesday", label: "Wed", name: "Wednesdays" },
  { value: "thursday", label: "Thu", name: "Thursdays" },
  { value: "friday", label: "Fri", name: "Fridays" },
  { value: "saturday", label: "Sat", name: "Saturdays" },
  { value: "sunday", label: "Sun", name: "Sundays" },
];

/** Leaves most of the week to reach a goal of 3, and can be changed once it's on */
const FIRST_REMINDER_DAY: Weekday = "thursday";

const dayName = (day: Weekday) =>
  DAYS.find((option) => option.value === day)?.name ?? day;

const days = (goal: number) => `${goal} ${goal === 1 ? "day" : "days"}`;

/** What the goal row says under the choice, once a change waits for Monday */
export function goalHint(record: RecordResponse): string | null {
  if (record.nextGoal === null || record.nextGoal === record.goal) return null;
  return `This week's goal stays at ${days(record.goal)}. ${days(record.nextGoal)} a week starts next Monday.`;
}

/** What marking this week away uses up, said before it's done */
export function awayAsk(left: number, practiceDays = 0): string {
  const uses =
    left === 1
      ? "It's your last Away week this quarter"
      : `It uses 1 of the ${left} Away weeks you have left this quarter`;
  // Days already practised this week stop counting too, so the ask says so
  const done =
    practiceDays === 0
      ? ""
      : ` Your ${practiceDays === 1 ? "practice day" : `${practiceDays} practice days`} from this week won't count either.`;
  return `This week will count neither way on your record.${done} ${uses}, and it can't be taken back.`;
}

/** What the Monday summary row says about itself */
export function summaryLine(on: boolean): string {
  return on
    ? "On. An email each Monday with last week's practice days and marks."
    : "Off. An email with last week's practice days and marks.";
}

/** What the goal reminder row says about itself */
export function reminderLine(day: Weekday | null): string {
  return day
    ? `On, ${dayName(day)}. One note, only if the goal isn't met yet.`
    : "Off. One note on a day you pick, only if the goal isn't met yet.";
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
  const [saving, setSaving] = useState<
    "goal" | "away" | "summary" | "reminder" | null
  >(null);
  const [askAway, setAskAway] = useState(false);
  const awayHeading = useRef<HTMLHeadingElement>(null);
  const summaryId = useId();
  const reminderId = useId();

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
    saved: ((next: RecordResponse) => string) | null,
    failed: string,
  ) {
    if (result.ok) {
      setRecord(result.data);
      if (saved) setNotice({ tone: "success", text: saved(result.data) });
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
    // The button goes once the week is Away, so focus moves to what it changed
    if (result.ok) awayHeading.current?.focus();
  }

  async function changeEmails(
    part: "summary" | "reminder",
    change: { weeklySummary?: boolean; reminderDay?: Weekday | null },
  ) {
    if (saving) return;
    setNotice(null);
    setSaving(part);
    const result = await setPracticeEmails(change);
    setSaving(null);
    // The row's own line says the new state, so no notice repeats it
    settle(result, null, EMAIL_FAILED);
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
              <h3
                ref={awayHeading}
                tabIndex={-1}
                className="focus-ring text-body font-semibold"
              >
                Away weeks
              </h3>
              <p className="text-small text-secondary">{awayLine(record)}</p>
            </div>
            {canMarkAway && (
              <Button
                variant="secondary"
                className="w-full sm:w-50"
                waiting={saving === "away"}
                aria-busy={saving === "away"}
                onClick={() => {
                  if (!saving) setAskAway(true);
                }}
              >
                {saving === "away" ? "Marking" : "Mark this week away"}
              </Button>
            )}
          </Row>
          <Row className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <h3 id={summaryId} className="text-body font-semibold">
                Monday summary
              </h3>
              <p className="text-small text-secondary" aria-live="polite">
                {summaryLine(record.weeklySummary)}
              </p>
            </div>
            <Button
              variant="secondary"
              className="w-full sm:w-50"
              // Not disabled while saving, which would drop keyboard focus
              aria-disabled={saving !== null || undefined}
              aria-busy={saving === "summary"}
              aria-describedby={summaryId}
              onClick={() =>
                void changeEmails("summary", {
                  weeklySummary: !record.weeklySummary,
                })
              }
            >
              {record.weeklySummary ? "Turn off" : "Turn on"}
            </Button>
          </Row>
          <Row className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <h3 id={reminderId} className="text-body font-semibold">
                  Goal reminder
                </h3>
                <p className="text-small text-secondary" aria-live="polite">
                  {reminderLine(record.reminderDay)}
                </p>
              </div>
              <Button
                variant="secondary"
                className="w-full sm:w-50"
                aria-disabled={saving !== null || undefined}
                aria-busy={saving === "reminder"}
                aria-describedby={reminderId}
                onClick={() =>
                  void changeEmails("reminder", {
                    reminderDay: record.reminderDay ? null : FIRST_REMINDER_DAY,
                  })
                }
              >
                {record.reminderDay ? "Turn off" : "Turn on"}
              </Button>
            </div>
            {record.reminderDay && (
              <Segmented<Weekday>
                label="Reminder day"
                stretch
                value={record.reminderDay}
                onChange={(day) =>
                  void changeEmails("reminder", { reminderDay: day })
                }
                hint="It goes that evening, 14 hours after your day starts."
                segments={DAYS.map(({ value, label }) => ({ value, label }))}
              />
            )}
          </Row>
          <Dialog
            open={askAway}
            title="Mark this week away?"
            onClose={() => setAskAway(false)}
          >
            <p className="text-small text-secondary">
              {awayAsk(record.awayWeeksLeft, record.thisWeek.practiceDays)}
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
