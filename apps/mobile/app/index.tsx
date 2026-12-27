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
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Pressable, StyleSheet, View } from "react-native";
import { Alert } from "../components/alert";
import { AppText } from "../components/app-text";
import { Button } from "../components/button";
import { CountSquares } from "../components/count-squares";
import { DroppedNotice, useDropped } from "../components/dropped-notice";
import { Heading } from "../components/heading";
import { Screen } from "../components/screen";
import { Confirm } from "../components/settings/parts";
import { TextLink } from "../components/text-link";
import { useAnnounced } from "../lib/announced";
import { fetchContent, recallApi, recordApi } from "../lib/api";
import { webOrigin } from "../lib/auth-client";
import { loadOffline, onlineLimit } from "../lib/offline";
import {
  needsConnection,
  nextSavedLine,
  offlineLine,
  savedNote,
} from "../lib/offline-copy";
import { useOnline } from "../lib/online";
import { useProviderSignIn } from "../lib/provider-sign-in";
import { todayRecordLine, weekWithPending } from "../lib/record";
import { recallsBy } from "../lib/saved-mistakes";
import type { OfflineDay } from "../lib/saved-week";
import { savedWeek } from "../lib/saved-week-files";
import { useSession } from "../lib/session";
import { useTheme } from "../lib/theme";
import { onPhone, WEB_ONLY } from "../lib/today";
import { heldReviews, sendHeld, waitingReviews } from "../lib/waiting-files";
import { signOutAsk, waitingLine, within } from "../lib/waiting-reviews";

type Load =
  | { state: "loading" }
  /** Held reviews are on the phone, so they still show when nothing loads */
  | { state: "failed"; waiting: number }
  /** The server didn't answer, so this comes from the last sync and what's held */
  | {
      state: "offline";
      /** As this load found it, so the line holds while the next one runs */
      connected: boolean;
      content: ContentResponse;
      day: OfflineDay;
      waiting: number;
    }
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
  needsServer = false,
}: {
  item: TodayItem;
  today: string;
  chapters: Placed;
  /** Offline, with no mistakes saved to recall */
  needsServer?: boolean;
}) {
  const { title, track } = todayTitle(item, chapters);
  const meta = todayMeta(item);
  const blocked = !onPhone(item)
    ? WEB_ONLY
    : needsServer && item.kind === "mistakes"
      ? needsConnection(item.titles.length)
      : null;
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
      {blocked && (
        <AppText variant="small" color="textSecondary">
          {blocked}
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
        <AppText variant="small" color="textSecondary">
          {waitingLine(waiting)}
        </AppText>
      )}
    </View>
  );
}

/** Today with no connection: what can be done now, and what has to wait */
function OfflineToday({
  day,
  chapters,
  connected,
  onStart,
  onMistakes,
}: {
  day: OfflineDay;
  chapters: Placed;
  /** The phone has a connection, so it's Meritory that can't be reached */
  connected: boolean;
  onStart: () => void;
  onMistakes: () => void;
}) {
  const recall = day.session.cards.length > 0;
  const mistakes = day.mistakes !== null && day.mistakes.length > 0;
  return (
    <View style={styles.block}>
      {!recall && (
        <View style={styles.queueItem}>
          <AppText variant="heading3">Cards done for today</AppText>
          <AppText variant="small" color="textSecondary">
            {nextSavedLine(day)}
          </AppText>
        </View>
      )}
      {day.items.map((item, index) => (
        <TodayEntry
          key={`${item.kind}/${index}`}
          item={item}
          today={day.date}
          chapters={chapters}
          needsServer={day.mistakes === null}
        />
      ))}
      {recall && (
        <>
          <AppText variant="small" color="textSecondary">
            {savedNote(day, connected)}
          </AppText>
          <Button label="Start recall" onPress={onStart} />
        </>
      )}
      {mistakes && (
        <Button
          label="Recall mistakes"
          variant={recall ? "secondary" : "primary"}
          onPress={onMistakes}
        />
      )}
    </View>
  );
}

function Chapters({
  content,
  due,
}: {
  content: ContentResponse;
  due: Pick<RecallDueResponse, "chapters">;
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
  const { user, signOut, endSession, endWeek } = useSession();
  const userId = user?.id ?? null;
  const { linked, clear } = useProviderSignIn();
  const online = useOnline();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  // Only the owner can save jobs, so most people never see the link
  const [hasPlan, setHasPlan] = useState(false);
  const [sampleOnly, setSampleOnly] = useState(false);

  /** Reviews still on the phone when Sign out was pressed */
  const [unsent, setUnsent] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const dropped = useDropped();
  const checkDropped = dropped.check;

  /** Goes up with each load, so an older one that ends late changes nothing */
  const run = useRef(0);
  /** When what's showing is out of date, which offline is every time the app comes back */
  const staleAt = useRef(0);

  useEffect(() => clear, [clear]);

  /** Sends what's held first, and asks before a sign-out would remove the rest */
  async function leave() {
    if (userId === null || leaving) return;
    setLeaving(true);
    await sendHeld(userId);
    // Counts one whose own request is still out too, since signing out drops it
    const held = await waitingReviews.count(userId, true);
    setLeaving(false);
    if (held > 0) setUnsent(held);
    else signOut();
  }

  const showOffline = useCallback(
    async (mine: number) => {
      if (userId === null) return;
      const offline = await loadOffline(userId);
      const waiting =
        offline.state === "ready"
          ? offline.waiting
          : await waitingReviews.count(userId);
      if (mine !== run.current) return;
      staleAt.current = 0;
      checkDropped();
      if (offline.state === "over") endWeek();
      else if (offline.state === "none") setLoad({ state: "failed", waiting });
      else {
        const { content, day } = offline;
        setSampleOnly(offline.sampleOnly);
        setLoad({ state: "offline", content, day, waiting, connected: online });
      }
    },
    [userId, online, endWeek, checkDropped],
  );

  const refresh = useCallback(async () => {
    if (userId === null) return;
    run.current += 1;
    const mine = run.current;
    const began = savedWeek.began();
    // Held reviews go first, so the record counts every one that can be saved
    if ((await sendHeld(userId)).state === "signed_out") {
      endSession();
      return;
    }
    const sync = async () => {
      const parts = await Promise.all([
        fetchContent(),
        recallApi.loadDue(),
        recallApi.loadToday(),
        recallApi.loadJobs(),
        recallApi.loadMe(),
        recordApi.readRecord(),
        recallApi.loadAhead(),
        recallApi.loadMistakes(),
      ]);
      const [content, due, today, , me, , ahead, mistakes] = parts;
      // All from one sync, so Today and the cards never disagree offline
      if (content.ok && due.ok && today.ok && ahead.ok) {
        const lastDay = ahead.data.days.at(-1)?.date ?? "";
        await savedWeek.save(
          userId,
          {
            ahead: ahead.data,
            due: due.data,
            today: today.data,
            mistakes: mistakes.ok
              ? recallsBy(mistakes.data.mistakes, lastDay)
              : null,
            sampleOnly: me.ok && me.data.lessons === false,
          },
          began,
        );
      }
      return parts;
    };
    const loaded = await within(sync(), await onlineLimit(userId), null);
    if (mine !== run.current) return;
    if (!loaded) {
      await showOffline(mine);
      return;
    }
    const [content, due, today, jobs, me, record] = loaded;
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
      else await showOffline(mine);
      return;
    }
    const { waiting, pending } = await heldReviews(userId, due.data);
    if (mine !== run.current) return;
    staleAt.current = Date.parse(due.data.dayEndsAt);
    checkDropped();
    setLoad({
      state: "ready",
      content: content.content,
      due: due.data,
      today: today.data,
      record: record.ok ? record.data : null,
      pending,
      waiting,
    });
  }, [userId, endSession, showOffline, checkDropped]);

  // Runs again on the way back from a sitting and when the connection comes or
  // goes, so the counts are current
  useFocusEffect(
    useCallback(() => {
      void refresh();
      // The day can end while the app waits in the background
      const returned = AppState.addEventListener("change", (state) => {
        if (state === "active" && Date.now() >= staleAt.current) void refresh();
      });
      return () => returned.remove();
    }, [refresh, online]),
  );

  const ready = load.state === "ready" ? load : null;
  const waiting = load.state === "loading" ? 0 : load.waiting;
  const offlineText =
    load.state === "offline" ? offlineLine(load.connected, waiting) : null;
  useAnnounced(offlineText ?? (waiting > 0 ? waitingLine(waiting) : null));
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
      <DroppedNotice dropped={dropped} waiting={waiting} />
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

      {load.state === "offline" && (
        <>
          <View style={styles.tight}>
            {offlineText && (
              <Alert tone="info" text={offlineText} live={false} />
            )}
            {/* With no connection, Today loads by itself once there is one */}
            {load.connected && (
              <View style={styles.links}>
                <TextLink label="Try again" onPress={() => void refresh()} />
              </View>
            )}
          </View>
          <View style={[styles.rule, { borderTopColor: theme.borderSubtle }]}>
            <OfflineToday
              day={load.day}
              chapters={allChapters(load.content)}
              connected={load.connected}
              onStart={() => router.push("/recall")}
              onMistakes={() => router.push("/mistake-recall")}
            />
          </View>
          <View style={[styles.rule, { borderTopColor: theme.borderSubtle }]}>
            <Chapters content={load.content} due={load.day} />
          </View>
        </>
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
