import { briefStanding, todayUtc } from "@meritory/content";
import { namedTracks } from "@meritory/recall-client";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { buttonClass, linkClass } from "@/components/button";
import { Markdown } from "@/components/markdown";
import { ResetWatch } from "@/components/reset-watch";
import { StampNamesProvider } from "@/components/stamp-names";
import { chapterPath, findChapter } from "@/lib/content";
import { NONCE_HEADER } from "@/lib/csp";
import { findExercise } from "@/lib/practice";
import {
  getContent,
  getMixedPractice,
  getSettings,
  requireMe,
} from "@/lib/server-api";
import { CodePractice } from "../../tracks/[trackId]/chapters/[chapterId]/exercises/[exerciseId]/code-practice";
import { BriefStrip } from "../../tracks/[trackId]/chapters/[chapterId]/exercises/[exerciseId]/decision-record";
import { DesignPractice } from "../../tracks/[trackId]/chapters/[chapterId]/exercises/[exerciseId]/design-practice";

export const metadata: Metadata = { title: "Mixed practice · Meritory" };

const PATH = "/practice/mixed";

const DIFFICULTY = { easy: "easy", medium: "medium", hard: "hard" } as const;

/** The pick with its content, or null when nothing loads */
async function load() {
  try {
    const [content, { pick }] = await Promise.all([
      getContent(PATH),
      getMixedPractice(PATH),
    ]);
    if (!pick) return { found: null };
    const at = findChapter(content, pick.trackId, pick.chapterId);
    const alike = findChapter(content, pick.trackId, pick.lookAlike.chapterId);
    const practice = at
      ? findExercise(at.track, at.chapter, pick.exerciseId)
      : null;
    if (!at || !alike || !practice?.rubric) return { found: null };
    return {
      found: {
        track: at.track,
        chapter: at.chapter,
        exercise: practice.exercise,
        rubric: practice.rubric,
        lookAlike: alike.chapter.title,
      },
    };
  } catch (error) {
    unstable_rethrow(error);
    return null;
  }
}

function Breadcrumb() {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-2 text-small text-secondary">
        <li>
          <Link href="/" className={`${linkClass} flex h-control items-center`}>
            Home
          </Link>
        </li>
        <li aria-hidden="true">/</li>
        <li>Mixed practice</li>
      </ol>
    </nav>
  );
}

/** One exercise from patterns that look alike, with its chapter hidden until the Debrief */
export default async function MixedPracticePage() {
  const [loaded, me, settings, requestHeaders] = await Promise.all([
    load(),
    requireMe(PATH),
    // The suggested language stands in when Settings doesn't load
    getSettings(PATH).catch((error: unknown) => {
      unstable_rethrow(error);
      return null;
    }),
    headers(),
  ]);

  if (!loaded?.found) {
    return (
      <AppShell page="home" user={me}>
        <div className="mx-auto flex max-w-170 flex-col gap-4">
          <Breadcrumb />
          <h1 className="text-display">Mixed practice</h1>
          {loaded ? (
            <p className="text-body">
              Mixed practice opens once you've solved an exercise in two
              chapters that look alike.
            </p>
          ) : (
            <div role="alert" className="flex flex-col gap-1">
              <h2 className="text-body font-semibold">
                Mixed practice didn't load
              </h2>
              <p className="text-small text-secondary">
                Check your connection, then try again. Nothing you've done is
                lost.
              </p>
            </div>
          )}
          <Link
            href={loaded ? "/" : PATH}
            className={`${buttonClass("secondary")} self-start`}
          >
            {loaded ? "Back to Home" : "Try again"}
          </Link>
        </div>
      </AppShell>
    );
  }

  const { track, chapter, exercise, rubric, lookAlike } = loaded.found;
  const mixed = {
    pattern: {
      title: chapter.title,
      href: chapterPath(track.id, chapter.id),
    },
    lookAlike,
    ...(exercise.whyThisPattern ? { why: exercise.whyThisPattern } : {}),
  };
  const brief = exercise.kind === "design" ? exercise.brief : undefined;
  const standing = brief
    ? briefStanding(brief, track.facts ?? [], todayUtc())
    : null;
  const statement = (
    <>
      <article className="border border-border bg-card p-5 md:p-8">
        <Markdown text={exercise.statement} />
      </article>
      {brief && standing && (
        <BriefStrip
          brief={brief}
          facts={standing.facts}
          checkedOn={standing.checkedOn}
        />
      )}
    </>
  );
  const shared = {
    trackId: track.id,
    chapterId: chapter.id,
    exerciseId: exercise.id,
    rubric,
    requires: exercise.requires ?? [],
    chapter: mixed.pattern,
    intro: statement,
    mixed,
  };

  return (
    <AppShell page="home" user={me}>
      <ResetWatch trackId={track.id} />
      <StampNamesProvider tracks={namedTracks([track])} timeZone={me.timeZone}>
        <div
          className={`mx-auto flex flex-col gap-8 ${brief ? "max-w-280" : "max-w-170"}`}
        >
          <header className="flex flex-col gap-2">
            <Breadcrumb />
            <h1 className="text-display">{exercise.title}</h1>
            <p className="text-small text-secondary">
              {brief
                ? "Decision record"
                : exercise.kind === "design"
                  ? "Written answer"
                  : "Coding"}
              , {DIFFICULTY[exercise.difficulty]}. The chapter stays hidden
              until you finish, so pick the pattern from the problem.
            </p>
          </header>
          {exercise.kind === "design" ? (
            <DesignPractice
              key={exercise.id}
              {...shared}
              version={exercise.version}
              answer={exercise.answer}
              patterns={brief?.patterns}
            />
          ) : (
            <CodePractice
              key={exercise.id}
              {...shared}
              signature={exercise.signature}
              languages={exercise.languages}
              preferred={settings?.settings.codeLanguage ?? "typescript"}
              nonce={requestHeaders.get(NONCE_HEADER) ?? undefined}
            />
          )}
        </div>
      </StampNamesProvider>
    </AppShell>
  );
}
