import type {
  InterviewDateResponse,
  RecallDueResponse,
  TodayItem,
  TodayResponse,
  WeekHoursResponse,
} from "@meritory/contracts";
import {
  cappedLine,
  isDue,
  moreToday,
  nothingLeftLine,
  plural,
  queueNote,
  SAMPLE_NOTE,
  todayMeta,
  todayReason,
  todayTitle,
} from "@meritory/recall-client";
import type { Metadata } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { Suspense, use } from "react";
import { AppShell } from "@/components/app-shell";
import { buttonClass, linkClass } from "@/components/button";
import { CountSquares } from "@/components/count-squares";
import { DueTag } from "@/components/due-tag";
import { LinkedNotice } from "@/components/linked-notice";
import { StepsLoader } from "@/components/steps-loader";
import {
  allChapters,
  type Chapter,
  chapterPath,
  type Track,
  trackLabel,
} from "@/lib/content";
import { hoursText, weekMinutes } from "@/lib/hours";
import { dayName } from "@/lib/interview";
import { exercisePath, rehearsePath } from "@/lib/practice";
import {
  getContent,
  getDue,
  getInterviewDate,
  getToday,
  getWeekHours,
  requireMe,
} from "@/lib/server-api";
import {
  LocalDate,
  MoreInProgress,
  QueueNote,
  RecallButton,
} from "./home-parts";

export const metadata: Metadata = { title: "Today · Meritory" };

type Chapters = { track: Track; chapter: Chapter }[];
type DueLoad = Promise<RecallDueResponse | null>;
type InterviewLoad = Promise<InterviewDateResponse | null>;
type HoursLoad = Promise<WeekHoursResponse | null>;
type TodayLoad = Promise<TodayResponse | null>;

/** Where an item opens when it opens on its own */
function hrefOf(item: TodayItem): string | undefined {
  switch (item.kind) {
    case "check":
    case "priority":
      return exercisePath(item.trackId, item.chapterId, item.exerciseId);
    case "rehearsal":
      return rehearsePath(item.trackId, item.chapterId, item.exerciseId);
    case "mistakes":
      return "/mistakes/recall";
    case "mixed":
      return "/practice/mixed";
    case "recall":
    case "company":
      // Start recall covers every chapter's cards, so a chapter doesn't open alone
      return undefined;
  }
}

const ENTRY =
  "flex flex-wrap items-center justify-between gap-4 border border-border bg-card px-5 py-4 sm:flex-nowrap";

/** One thing to do today, with its one plain reason */
function TodayEntry({
  item,
  today,
  chapters,
}: {
  item: TodayItem;
  today: string;
  chapters: Chapters;
}) {
  const { title, track } = todayTitle(item, chapters);
  const href = hrefOf(item);
  const meta = todayMeta(item);
  const body = (
    <>
      <span className="flex min-w-0 flex-col gap-1">
        <span
          className={`text-body font-semibold ${href ? "group-hover:underline" : ""}`}
        >
          {title}
        </span>
        {/* Inline, so a long reason wraps under the track instead of below it */}
        <span className="text-small">
          {track && (
            <span className="mr-3 whitespace-nowrap text-gold">
              {trackLabel(track)}
            </span>
          )}
          <span className="text-secondary">{todayReason(item, today)}</span>
        </span>
      </span>
      {(isDue(item) || meta) && (
        <span className="flex shrink-0 items-center gap-4">
          {isDue(item) && <DueTag />}
          {meta && (
            <span className="font-mono text-small text-secondary">{meta}</span>
          )}
        </span>
      )}
    </>
  );
  return (
    <li>
      {href ? (
        <Link href={href} className={`focus-ring group ${ENTRY}`}>
          {body}
        </Link>
      ) : (
        <div className={ENTRY}>{body}</div>
      )}
    </li>
  );
}

const keyOf = (item: TodayItem) => {
  switch (item.kind) {
    case "check":
      return `check/${item.id}`;
    case "recall":
      return `recall/${item.trackId}/${item.chapterId}`;
    case "company":
      return `company/${item.jobId}`;
    case "priority":
      return `priority/${item.trackId}/${item.skillId}`;
    default:
      return item.kind;
  }
};

type Counts = RecallDueResponse["chapters"][number];

/** At most this many chapters in progress sit above the tracks */
const IN_PROGRESS_SHOWN = 4;

function countsFor(
  due: RecallDueResponse | null | undefined,
  track: Track,
  chapter: Chapter,
): Counts | undefined {
  return due?.chapters.find(
    (c) => c.trackId === track.id && c.chapterId === chapter.id,
  );
}

function trackDetailsId(track: Track) {
  return `track-${track.id}`;
}

/** A chapter link, with its learned cards as squares once it's started */
function ChapterRow({
  track,
  chapter,
  counts,
}: {
  track: Track;
  chapter: Chapter;
  counts: Counts | undefined;
}) {
  return (
    <li className={`flex flex-col ${counts ? "gap-2 pb-3" : ""}`}>
      <Link
        href={chapterPath(track.id, chapter.id)}
        className={`${linkClass} flex min-h-control items-center py-2`}
      >
        {chapter.title}
      </Link>
      {counts && (
        <>
          <CountSquares filled={counts.learned} total={counts.total} />
          <span className="text-small text-secondary">
            {counts.learned} of {plural(counts.total, "card")} learned
          </span>
        </>
      )}
    </li>
  );
}

function ChaptersCard({
  chapters,
  due,
}: {
  chapters: Chapters;
  /** Undefined while the counts load, so nothing shows a false 0 */
  due: RecallDueResponse | null | undefined;
}) {
  const tracks = [...new Set(chapters.map(({ track }) => track))];
  const inProgress = chapters.flatMap(({ track, chapter }) => {
    const counts = countsFor(due, track, chapter);
    return counts && counts.learned < counts.total
      ? [{ track, chapter, counts }]
      : [];
  });
  const shown = inProgress.slice(0, IN_PROGRESS_SHOWN);
  const rest = inProgress.slice(IN_PROGRESS_SHOWN);
  return (
    <section
      aria-labelledby="chapters-heading"
      className="flex flex-col border border-border bg-card p-5"
    >
      <h2 id="chapters-heading" className="mb-3 text-h3">
        Chapters
      </h2>
      {shown.length > 0 && (
        <div className="flex flex-col pb-2">
          <ul className="flex flex-col">
            {shown.map(({ track, chapter, counts }) => (
              <ChapterRow
                key={`${track.id}/${chapter.id}`}
                track={track}
                chapter={chapter}
                counts={counts}
              />
            ))}
          </ul>
          {rest.length > 0 && (
            <MoreInProgress
              count={rest.length}
              detailsIds={[
                ...new Set(rest.map(({ track }) => trackDetailsId(track))),
              ]}
            />
          )}
        </div>
      )}
      {tracks.map((track) => {
        const inTrack = chapters.filter((c) => c.track === track);
        return (
          <details key={track.id} id={trackDetailsId(track)} className="group">
            <summary className="focus-ring flex h-control cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
              <svg
                width="12"
                height="12"
                viewBox="0 0 12 12"
                aria-hidden="true"
                className="shrink-0 text-primary group-open:rotate-90"
              >
                <path
                  d="M4 2 8 6 4 10"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
              </svg>
              <span className="flex-1 text-small font-semibold text-gold">
                {trackLabel(track)}
              </span>
              <span className="text-small text-secondary">
                {plural(inTrack.length, "chapter")}
              </span>
            </summary>
            <ul className="flex flex-col pl-5">
              {inTrack.map(({ chapter }) => (
                <ChapterRow
                  key={chapter.id}
                  track={track}
                  chapter={chapter}
                  counts={countsFor(due, track, chapter)}
                />
              ))}
            </ul>
          </details>
        );
      })}
    </section>
  );
}

/** What the counts say, worked out the same way for the header and the list */
function homeState(
  due: RecallDueResponse | null,
  chapters: Chapters,
  today?: TodayResponse | null,
) {
  const started = (due?.chapters.length ?? 0) > 0;
  // The active job can pick the next chapter, and Today says which
  const picked = today?.next
    ? chapters.find(
        ({ track, chapter }) =>
          track.id === today.next?.trackId &&
          chapter.id === today.next?.chapterId,
      )
    : undefined;
  const next =
    picked ??
    chapters.find(({ track, chapter }) => !countsFor(due, track, chapter));
  // A new learner starts where the active job's plan does
  return { started, first: picked ?? chapters[0], next };
}

const hasKind = (today: TodayResponse, kind: TodayItem["kind"]) =>
  [...today.top, ...today.more].some((item) => item.kind === kind);

const hasRecall = (today: TodayResponse) =>
  hasKind(today, "recall") || hasKind(today, "company");

/** Start recall when cards are due, since Start here holds the first chapter's button */
function HomeAction({
  load,
  todayLoad,
  chapters,
}: {
  load: DueLoad;
  todayLoad: TodayLoad;
  chapters: Chapters;
}) {
  const due = use(load);
  const today = use(todayLoad);
  if (!due || !today) return null;
  // Company cards can be due before any chapter is started
  if (hasKind(today, "company")) return <RecallButton />;
  if (!homeState(due, chapters).started) return null;
  return hasRecall(today) ? <RecallButton /> : null;
}

/** The first chapter for a new learner, with what it teaches */
function StartHere({
  track,
  chapter,
  newCardsPerDay,
}: {
  track: Track;
  chapter: Chapter;
  newCardsPerDay: number;
}) {
  return (
    <section
      aria-labelledby="start-heading"
      className="flex flex-col gap-4 border border-border bg-card p-6"
    >
      <div className="flex flex-col gap-2">
        <h2 id="start-heading" className="text-h2">
          Start with {chapter.title}
        </h2>
        <p className="flex gap-3 text-small">
          <span className="font-semibold text-gold">{trackLabel(track)}</span>
          <span className="text-secondary">
            {plural(chapter.cards.length, "card")}
          </span>
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <p>You'll learn to:</p>
        <ul className="flex list-disc flex-col gap-2 pl-6">
          {chapter.skills.map((skill) => (
            <li key={skill.id}>{skill.name}</li>
          ))}
        </ul>
      </div>
      <Link
        href={chapterPath(track.id, chapter.id)}
        className={`${buttonClass()} w-full sm:w-auto sm:min-w-50 sm:self-start`}
      >
        Read {chapter.title}
      </Link>
      <p className="text-small text-secondary">
        {newCardsPerDay > 0
          ? `Start a chapter and its cards join recall, up to ${newCardsPerDay} new a day.`
          : "Start a chapter and its cards join recall once new cards are back on in Settings."}
      </p>
    </section>
  );
}

/** The first chapter not started yet, offered under the queue */
function NextUp({ track, chapter }: { track: Track; chapter: Chapter }) {
  return (
    <section
      aria-labelledby="next-heading"
      className="flex flex-col gap-1 pt-5"
    >
      <h2 id="next-heading" className="pb-1 text-h3">
        Next up
      </h2>
      <span className="text-body font-semibold">{chapter.title}</span>
      <p className="flex gap-3 text-small">
        <span className="font-semibold text-gold">{trackLabel(track)}</span>
        <span className="text-secondary">
          {plural(chapter.cards.length, "card")}
        </span>
      </p>
      <Link
        href={chapterPath(track.id, chapter.id)}
        className={`${linkClass} flex h-control items-center self-start`}
      >
        Read {chapter.title}
      </Link>
    </section>
  );
}

/** Practice and recall time since Monday, under Next up */
function ThisWeek({ load }: { load: HoursLoad }) {
  const hours = use(load);
  const minutes = hours && weekMinutes(hours);
  return (
    <section
      aria-labelledby="week-heading"
      className="flex flex-col gap-1 pt-5"
    >
      <h2 id="week-heading" className="pb-1 text-h3">
        This week
      </h2>
      {!minutes ? (
        <p className="text-small text-secondary">
          This week's hours didn't load. Reload to try again.
        </p>
      ) : minutes.total === 0 ? (
        <p className="text-small text-secondary">
          {minutes.underMinute
            ? "Less than a minute so far this week."
            : "No practice or recall yet this week."}
        </p>
      ) : (
        <>
          <span className="text-body font-semibold">
            {hoursText(minutes.total)}
          </span>
          {minutes.practice + minutes.recall > 0 && (
            <p className="flex flex-wrap gap-x-3 text-small text-secondary">
              <span>Practice {hoursText(minutes.practice)}</span>
              <span>Recall {hoursText(minutes.recall)}</span>
            </p>
          )}
        </>
      )}
      {minutes && (
        <p className="pt-1 text-small text-secondary">
          Since Monday. Time counts only while a practice or recall page is open
          and you are typing or clicking.
        </p>
      )}
    </section>
  );
}

function HomeBody({
  load,
  todayLoad,
  chapters,
}: {
  load: DueLoad;
  todayLoad: TodayLoad;
  chapters: Chapters;
}) {
  const due = use(load);
  const today = use(todayLoad);
  const { started, first, next } = homeState(due, chapters, today);
  if (!due || !today) {
    return (
      <div role="alert" className="flex flex-col gap-3">
        <h2 className="text-body font-semibold">Today didn't load</h2>
        <p className="text-small text-secondary">
          Check your connection, then try again. Nothing you've done is lost.
        </p>
        <Link href="/" className={`${buttonClass("secondary")} self-start`}>
          Try again
        </Link>
      </div>
    );
  }
  if (!started) {
    if (!first) return null;
    // A check or a mistake can come before any chapter's cards
    return (
      <div className="flex flex-col gap-3">
        {today.top.length > 0 && (
          <TodayList today={today} due={due} chapters={chapters} />
        )}
        <StartHere
          track={first.track}
          chapter={first.chapter}
          newCardsPerDay={due.newCardsPerDay}
        />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <TodayList today={today} due={due} chapters={chapters} />
      {next && <NextUp track={next.track} chapter={next.chapter} />}
    </div>
  );
}

/** Today's three, the rest folded under "N more today", or why there's nothing */
function TodayList({
  today,
  due,
  chapters,
}: {
  today: TodayResponse;
  due: RecallDueResponse;
  chapters: Chapters;
}) {
  if (today.top.length === 0) {
    const capped = cappedLine(due);
    return (
      <div className="flex flex-col gap-1">
        <h2 className="text-body font-semibold">
          {capped ? "Done for today" : "That's everything for today"}
        </h2>
        <p className="text-small text-secondary">
          {capped ?? nothingLeftLine(due)}
        </p>
      </div>
    );
  }
  const entries = (items: TodayItem[]) =>
    items.map((item) => (
      <TodayEntry
        key={keyOf(item)}
        item={item}
        today={today.today}
        chapters={chapters}
      />
    ));
  return (
    <div className="flex flex-col gap-3">
      <ul aria-label="Today" className="flex flex-col gap-3">
        {entries(today.top)}
      </ul>
      <p className="text-small text-secondary">
        Any checked work counts toward this week.
      </p>
      {today.more.length > 0 && (
        <details className="group">
          <summary className="focus-ring flex h-control w-fit cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
            <svg
              width="12"
              height="12"
              viewBox="0 0 12 12"
              aria-hidden="true"
              className="shrink-0 text-primary group-open:rotate-90"
            >
              <path
                d="M4 2 8 6 4 10"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              />
            </svg>
            <span className="text-small font-semibold text-gold">
              {moreToday(today.more.length)}
            </span>
          </summary>
          <ul aria-label="More today" className="flex flex-col gap-3 pt-1">
            {entries(today.more)}
          </ul>
        </details>
      )}
      {hasRecall(today) && <QueueNote fallback={queueNote(due)} />}
    </div>
  );
}

function ChaptersWithCounts({
  load,
  chapters,
}: {
  load: DueLoad;
  chapters: Chapters;
}) {
  return <ChaptersCard chapters={chapters} due={use(load)} />;
}

/** Under Chapters while a date is coming up, linking to Settings where it changes */
function InterviewLink({ load }: { load: InterviewLoad }) {
  const interview = use(load);
  if (!interview?.date) return null;
  if (interview.status !== "on" && interview.status !== "later") return null;
  return (
    <Link
      href="/settings"
      className={`${linkClass} flex h-control items-center self-start`}
    >
      Interview on {dayName(interview.date)}
    </Link>
  );
}

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [me, content, { linked }] = await Promise.all([
    requireMe("/"),
    getContent("/"),
    searchParams,
  ]);
  const chapters = allChapters(content);
  // Not awaited, so the page shows while the counts load
  const load: DueLoad = getDue("/").catch((error: unknown) => {
    unstable_rethrow(error);
    return null;
  });
  // The ranked list, which says when it didn't load
  const todayLoad: TodayLoad = getToday("/").catch((error: unknown) => {
    unstable_rethrow(error);
    return null;
  });
  // Its own section says when it didn't load
  const hours: HoursLoad = getWeekHours("/").catch((error: unknown) => {
    unstable_rethrow(error);
    return null;
  });
  // The date is extra, so a failed read only hides its line
  const interview: InterviewLoad = getInterviewDate("/").catch(
    (error: unknown) => {
      unstable_rethrow(error);
      return null;
    },
  );

  return (
    <AppShell page="home" user={me}>
      <div className="mx-auto flex max-w-281 flex-col gap-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-display">Today</h1>
            <LocalDate />
            {me.lessons === false && (
              <p className="text-small text-secondary">{SAMPLE_NOTE}</p>
            )}
          </div>
          <Suspense fallback={null}>
            <HomeAction load={load} todayLoad={todayLoad} chapters={chapters} />
          </Suspense>
        </header>
        <LinkedNotice linked={linked} />
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_23rem]">
          <div className="flex min-w-0 flex-col gap-3">
            <Suspense fallback={<StepsLoader label="Loading today's work" />}>
              <HomeBody load={load} todayLoad={todayLoad} chapters={chapters} />
            </Suspense>
            <Suspense fallback={null}>
              <ThisWeek load={hours} />
            </Suspense>
          </div>
          <aside className="flex flex-col gap-4">
            <Suspense
              fallback={<ChaptersCard chapters={chapters} due={undefined} />}
            >
              <ChaptersWithCounts load={load} chapters={chapters} />
            </Suspense>
            <Suspense fallback={null}>
              <InterviewLink load={interview} />
            </Suspense>
          </aside>
        </div>
      </div>
    </AppShell>
  );
}
