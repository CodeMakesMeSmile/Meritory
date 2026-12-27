import type {
  ContentResponse,
  RecallDueResponse,
  RecordResponse,
  TodayItem,
  TodayResponse,
} from "@meritory/contracts";
import { space, touchTarget } from "@meritory/design-tokens";
import {
  allChapters,
  cappedLine,
  moreToday,
  nothingLeftLine,
  plural,
  queueNote,
  SAMPLE_NOTE,
  todayMeta,
  todayReason,
  todayTitle,
  trackLabel,
} from "@meritory/recall-client";
import * as Linking from "expo-linking";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Alert } from "../components/alert";
import { AppText } from "../components/app-text";
import { Button } from "../components/button";
import { CountSquares } from "../components/count-squares";
import { Heading } from "../components/heading";
import { Screen } from "../components/screen";
import { Confirm } from "../components/settings/parts";
import { TextLink } from "../components/text-link";
import { fetchContent, recallApi, recordApi } from "../lib/api";
import { webOrigin } from "../lib/auth-client";
import { useProviderSignIn } from "../lib/provider-sign-in";
import { todayRecordLine, weekWithPending } from "../lib/record";
import { useSession } from "../lib/session";
import { useTheme } from "../lib/theme";
import { onPhone, WEB_ONLY } from "../lib/today";
import { heldReviews, sendHeld, waitingReviews } from "../lib/waiting-files";
import { droppedLine, signOutAsk, waitingLine } from "../lib/waiting-reviews";

type Load =
  | { state: "loading" }
  /** Held reviews are on the phone, so they still show when nothing loads */
  | { state: "failed"; waiting: number }
  | {
      state: "ready";
      content: ContentResponse;
      due: RecallDueResponse;
      today: TodayResponse;
      /** Today still works when the record didn't load */
      record: RecordResponse | null;
      pending: boolean;
      waiting: number;
    };

function today() {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date());
}

type Placed = ReturnType<typeof allChapters>;

/** One thing to do today, with its reason, the same as on the website */
function TodayEntry({
  item,
  today,
  chapters,
}: {
  item: TodayItem;
  today: string;
  chapters: Placed;
}) {
  const { title, track } = todayTitle(item, chapters);
  const meta = todayMeta(item);
  return (
    <View style={styles.queueItem}>
      <View style={styles.titleRow}>
        <AppText variant="heading3" style={styles.fill}>
          {title}
        </AppText>
        {meta && (
          <AppText variant="numeric" color="textSecondary">
            {meta}
          </AppText>
        )}
      </View>
      <AppText variant="small">
        {track && (
          <AppText variant="small" color="textAccent">
            {`${trackLabel(track)}   `}
          </AppText>
        )}
        <AppText variant="small" color="textSecondary">
          {todayReason(item, today)}
        </AppText>
      </AppText>
      {!onPhone(item) && (
        <AppText variant="small" color="textSecondary">
          {WEB_ONLY}
        </AppText>
      )}
    </View>
  );
}

/** Today's three, then the rest behind "N more today" */
function TodayList({
  today,
  chapters,
}: {
  today: TodayResponse;
  chapters: Placed;
}) {
  const [open, setOpen] = useState(false);
  const entry = (item: TodayItem, index: number) => (
    <TodayEntry
      key={`${item.kind}/${index}`}
      item={item}
      today={today.today}
      chapters={chapters}
    />
  );
  return (
    <View style={styles.block}>
      {today.top.map(entry)}
      {today.more.length > 0 && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          style={styles.links}
          onPress={() => setOpen((was) => !was)}
        >
          <AppText variant="link" color="textAccent">
            {moreToday(today.more.length)}
          </AppText>
        </Pressable>
      )}
      {open && today.more.map(entry)}
    </View>
  );
}

/** This week's squares and days on record, with any reviews still held */
function ThisWeek({
  record,
  pending,
  waiting,
}: {
  record: RecordResponse | null;
  pending: boolean;
  waiting: number;
}) {
  const squares = record ? weekWithPending(record.thisWeek, pending) : null;
  return (
    <View style={styles.tight}>
      {record && (
        <View style={styles.week}>
          {squares && (
            <CountSquares
              filled={squares.filled}
              pending={squares.pending}
              total={squares.total}
            />
          )}
          <AppText variant="small" color="textSecondary" style={styles.fill}>
            {todayRecordLine(record)}
          </AppText>
        </View>
      )}
      {waiting > 0 && (
        <AppText
          variant="small"
          color="textSecondary"
          accessibilityLiveRegion="polite"
        >
          {waitingLine(waiting)}
        </AppText>
      )}
    </View>
  );
}

function Chapters({
  content,
  due,
}: {
  content: ContentResponse;
  due: RecallDueResponse;
}) {
  const chapters = allChapters(content);
  const tracks = [...new Set(chapters.map(({ track }) => track))];
  return (
    <View style={styles.section}>
      <AppText variant="heading3" accessibilityRole="header">
        Chapters
      </AppText>
      {tracks.map((track) => (
        <View key={track.id} style={styles.section}>
          <AppText variant="small" color="textAccent">
            {trackLabel(track)}
          </AppText>
          {chapters
            .filter((c) => c.track === track)
            .map(({ chapter }) => {
              const counts = due.chapters.find(
                (c) => c.trackId === track.id && c.chapterId === chapter.id,
              );
              const learned = counts?.learned ?? 0;
              const total = counts?.total ?? chapter.cards.length;
              return (
                <View key={chapter.id} style={styles.chapter}>
                  <AppText variant="bodyStrong">{chapter.title}</AppText>
                  <CountSquares filled={learned} total={total} />
                  <AppText variant="small" color="textSecondary">
                    {learned} of {plural(total, "card")} learned
                  </AppText>
                </View>
              );
            })}
        </View>
      ))}
    </View>
  );
}

export default function Home() {
  const router = useRouter();
  const theme = useTheme();
  const { user, signOut, endSession } = useSession();
  const userId = user?.id ?? null;
  const { linked, clear } = useProviderSignIn();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  // Only the owner can save jobs, so most people never see the link
  const [hasPlan, setHasPlan] = useState(false);
  const [sampleOnly, setSampleOnly] = useState(false);

  /** Reviews still on the phone when Sign out was pressed */
  const [unsent, setUnsent] = useState(0);
  const [leaving, setLeaving] = useState(false);
  /** Held answers that stopped waiting unsaved, said until the next clean send */
  const [dropped, setDropped] = useState<string | null>(null);

  useEffect(() => clear, [clear]);

  /** Sends what's held first, and asks before a sign-out would remove the rest */
  async function leave() {
    if (userId === null || leaving) return;
    setLeaving(true);
    await sendHeld(userId);
    // Counts one whose own request is still out too, since signing out drops it
    const held = (await waitingReviews.list(userId, true)).length;
    setLeaving(false);
    if (held > 0) setUnsent(held);
    else signOut();
  }

  const refresh = useCallback(async () => {
    if (userId === null) return;
    // Held reviews go first, so the record counts every one that can be saved
    if ((await sendHeld(userId)).state === "signed_out") {
      endSession();
      return;
    }
    setDropped(droppedLine(waitingReviews.takeDropped()));
    const [content, due, today, jobs, me, record] = await Promise.all([
      fetchContent(),
      recallApi.loadDue(),
      recallApi.loadToday(),
      recallApi.loadJobs(),
      recallApi.loadMe(),
      recordApi.readRecord(),
    ]);
    // Extra, so Home still works when it doesn't load
    setSampleOnly(me.ok && me.data.lessons === false);
    // Home still works when the jobs list doesn't load
    setHasPlan(jobs.ok && jobs.data.jobs.some((job) => job.active));
    if (!content.ok || !due.ok || !today.ok) {
      const signedOut =
        (!content.ok && content.reason === "signed_out") ||
        (!due.ok && due.reason === "signed_out") ||
        (!today.ok && today.reason === "signed_out");
      if (signedOut) endSession();
      else {
        setLoad({
          state: "failed",
          waiting: (await waitingReviews.list(userId)).length,
        });
      }
      return;
    }
    const { waiting, pending } = await heldReviews(userId, due.data);
    setLoad({
      state: "ready",
      content: content.content,
      due: due.data,
      today: today.data,
      record: record.ok ? record.data : null,
      pending,
      waiting,
    });
  }, [userId, endSession]);

  // Runs again on the way back from a sitting, so the counts are current
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  const ready = load.state === "ready" ? load : null;
  const items = ready ? [...ready.today.top, ...ready.today.more] : [];
  const company = items.some((item) => item.kind === "company");
  const recall = company || items.some((item) => item.kind === "recall");
  const mistakes = items.some((item) => item.kind === "mistakes");
  const started = (ready?.due.chapters.length ?? 0) > 0;
  const capped = ready ? cappedLine(ready.due) : null;

  return (
    <Screen>
      <Heading title="Today">
        <AppText variant="small" color="textSecondary">
          {today()}
        </AppText>
        {sampleOnly && (
          <AppText variant="small" color="textSecondary">
            {SAMPLE_NOTE}
          </AppText>
        )}
      </Heading>
      {linked && <Alert tone="success" text={linked} />}
      {dropped && (
        <AppText
          variant="small"
          color="textSecondary"
          accessibilityLiveRegion="polite"
        >
          {dropped}
        </AppText>
      )}
      {ready && (ready.record || ready.waiting > 0) && (
        <ThisWeek
          record={ready.record}
          pending={ready.pending}
          waiting={ready.waiting}
        />
      )}

      {load.state === "loading" && (
        <View style={styles.block}>
          <View style={[styles.holder, { backgroundColor: theme.bgSunken }]} />
          <AppText
            variant="small"
            color="textSecondary"
            accessibilityLiveRegion="polite"
          >
            Loading today's work
          </AppText>
        </View>
      )}

      {load.state === "failed" && (
        <View accessibilityRole="alert" style={styles.block}>
          <AppText variant="bodyStrong">Today didn't load</AppText>
          <AppText variant="small" color="textSecondary">
            Check your connection, then try again. Nothing you've done is lost.
          </AppText>
          {load.waiting > 0 && (
            <AppText variant="small" color="textSecondary">
              {waitingLine(load.waiting)}
            </AppText>
          )}
          <Button
            label="Try again"
            variant="secondary"
            onPress={() => {
              setLoad({ state: "loading" });
              void refresh();
            }}
          />
        </View>
      )}

      {ready && items.length > 0 && (
        <View style={styles.block}>
          <TodayList
            today={ready.today}
            chapters={allChapters(ready.content)}
          />
          {recall && (
            <>
              <AppText variant="small" color="textSecondary">
                {queueNote(ready.due)}
              </AppText>
              <Button
                label="Start recall"
                onPress={() => router.push("/recall")}
              />
            </>
          )}
          {mistakes && (
            <Button
              label="Recall mistakes"
              variant={recall ? "secondary" : "primary"}
              onPress={() => router.push("/mistake-recall")}
            />
          )}
        </View>
      )}

      {ready && !started && (
        <View style={styles.tight}>
          <AppText variant="bodyStrong">
            {company ? "No lesson cards yet" : "Nothing to recall yet"}
          </AppText>
          <AppText variant="small" color="textSecondary">
            {ready.due.newCardsPerDay > 0
              ? `Start a chapter on the website and its cards join recall, up to ${ready.due.newCardsPerDay} new a day.`
              : "Start a chapter on the website and its cards join recall once new cards are back on in Settings."}
          </AppText>
        </View>
      )}

      {ready && started && items.length === 0 && (
        <View style={styles.tight}>
          <AppText variant="bodyStrong">
            {capped ? "Done for today" : "That's everything for today"}
          </AppText>
          <AppText variant="small" color="textSecondary">
            {capped ?? nothingLeftLine(ready.due)}
          </AppText>
        </View>
      )}

      {ready && (
        <View style={[styles.rule, { borderTopColor: theme.borderSubtle }]}>
          <Chapters content={ready.content} due={ready.due} />
        </View>
      )}

      {ready && (
        <View style={styles.links}>
          {hasPlan && (
            <TextLink label="Your plan" onPress={() => router.push("/plan")} />
          )}
          <TextLink label="Progress" onPress={() => router.push("/progress")} />
          <TextLink label="Mistakes" onPress={() => router.push("/mistakes")} />
          <TextLink label="Settings" onPress={() => router.push("/settings")} />
        </View>
      )}
      <Button
        label={leaving ? "Signing out" : "Sign out"}
        variant="secondary"
        busy={leaving}
        onPress={() => void leave()}
      />
      {unsent > 0 && (
        <Confirm onClose={() => setUnsent(0)}>
          <AppText variant="heading3" accessibilityRole="header">
            Sign out with reviews waiting?
          </AppText>
          <AppText variant="small" color="textSecondary">
            {signOutAsk(unsent)}
          </AppText>
          <Button label="Stay signed in" onPress={() => setUnsent(0)} />
          <Button
            label="Sign out anyway"
            variant="secondary"
            onPress={() => {
              setUnsent(0);
              signOut();
            }}
          />
        </Confirm>
      )}
      <View style={styles.links}>
        <TextLink
          label="Delete account on the website"
          role="link"
          accessibilityHint="Opens Account in your browser"
          onPress={() => void Linking.openURL(`${webOrigin()}/account`)}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  block: { gap: space[3] },
  tight: { gap: space[1] },
  section: { gap: space[3] },
  chapter: { gap: space[2] },
  holder: { height: 80 },
  queueItem: { gap: space[1] },
  titleRow: { flexDirection: "row", alignItems: "baseline", gap: space[3] },
  week: { flexDirection: "row", alignItems: "center", gap: space[2] },
  rule: { borderTopWidth: 1, paddingTop: space[5] },
  // Keeps the tap area to the words, not the whole row
  links: { minHeight: touchTarget, alignItems: "flex-start" },
});
