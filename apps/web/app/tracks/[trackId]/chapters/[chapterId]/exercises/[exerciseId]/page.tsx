import { briefStanding, todayUtc } from "@meritory/content";
import { namedTracks } from "@meritory/recall-client";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { buttonClass, linkClass } from "@/components/button";
import { Markdown } from "@/components/markdown";
import { ResetWatch } from "@/components/reset-watch";
import { StampNamesProvider } from "@/components/stamp-names";
import { CODING_MINUTES } from "@/lib/code-rehearsal";
import { chapterPath, findChapter, trackLabel } from "@/lib/content";
import { NONCE_HEADER } from "@/lib/csp";
import { factDay } from "@/lib/decision-record";
import { exercisePath, findExercise } from "@/lib/practice";
import { rehearsalMinutes } from "@/lib/rehearsal";
import {
  getCodingRehearsal,
  getContent,
  getSettings,
  getTransferChecks,
  requireMe,
} from "@/lib/server-api";
import { CodePractice } from "./code-practice";
import { CodeRehearsal } from "./code-rehearsal";
import { BriefStrip } from "./decision-record";
import { DesignPractice } from "./design-practice";
import { Rehearsal } from "./rehearsal";

interface Props {
  params: Promise<{ trackId: string; chapterId: string; exerciseId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** Practice and Rehearse, as links so each mode has its own address */
function ModeTabs({ path, rehearsing }: { path: string; rehearsing: boolean }) {
  const tabs = [
    { label: "Practice", href: path, current: !rehearsing },
    { label: "Rehearse", href: `${path}?mode=rehearse`, current: rehearsing },
  ];
  return (
    <nav aria-label="Answer mode" className="border-b border-border">
      <ul className="flex">
        {tabs.map((tab) => (
          <li key={tab.label}>
            <Link
              href={tab.href}
              scroll={false}
              aria-current={tab.current ? "page" : undefined}
              className={`focus-ring -mb-px flex h-control items-center border-b-2 px-4 text-body font-semibold ${
                tab.current
                  ? "border-gold text-gold"
                  : "border-transparent text-secondary hover:text-primary"
              }`}
            >
              {tab.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

async function load(params: Props["params"]) {
  const { trackId, chapterId, exerciseId } = await params;
  const path = exercisePath(trackId, chapterId, exerciseId);
  const content = await getContent(path);
  const found = findChapter(content, trackId, chapterId);
  const practice = found
    ? findExercise(found.track, found.chapter, exerciseId)
    : null;
  return { path, found: found && practice ? { ...found, ...practice } : null };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { found } = await load(params);
  return { title: found ? `${found.exercise.title} · Meritory` : "Meritory" };
}

const DIFFICULTY = { easy: "Easy", medium: "Medium", hard: "Hard" } as const;

export default async function ExercisePage({ params, searchParams }: Props) {
  const { trackId, chapterId, exerciseId } = await params;
  const here = exercisePath(trackId, chapterId, exerciseId);
  const [{ path, found }, query, me, settings, requestHeaders, checks] =
    await Promise.all([
      load(params),
      searchParams,
      requireMe(here),
      // Suggested clocks and language stand in when Settings doesn't load
      getSettings(here).catch((error: unknown) => {
        unstable_rethrow(error);
        return null;
      }),
      headers(),
      // Only adds a line, so a failed read leaves it out
      getTransferChecks(here).catch((error: unknown) => {
        unstable_rethrow(error);
        return null;
      }),
    ]);
  if (!found) notFound();
  const { track, chapter, exercise, rubric } = found;
  const coding = exercise.kind === "coding";
  const brief = exercise.kind === "design" ? exercise.brief : undefined;
  const standing = brief
    ? briefStanding(brief, track.facts ?? [], todayUtc())
    : null;
  // A decision record isn't rehearsed against the clock
  const minutes =
    !rubric || brief
      ? null
      : coding
        ? CODING_MINUTES
        : rehearsalMinutes(rubric.id, settings?.settings.rehearsalMinutes);
  const rehearsing = minutes !== null && query.mode === "rehearse";
  // The server decides again at the start, so a failed read only hides the reason
  const check =
    rehearsing && coding
      ? await getCodingRehearsal(here, {
          trackId: track.id,
          chapterId: chapter.id,
          exerciseId: exercise.id,
        }).catch((error: unknown) => {
          unstable_rethrow(error);
          return null;
        })
      : null;
  const chapterLink = {
    title: chapter.title,
    href: chapterPath(track.id, chapter.id),
  };
  const checking = checks?.checks.find(
    (check) => check.trackId === track.id && check.exerciseId === exercise.id,
  );
  const statement = (
    <article className="border border-border bg-card p-5 md:p-8">
      <Markdown text={exercise.statement} />
    </article>
  );

  return (
    <AppShell page="chapter" user={me}>
      <ResetWatch trackId={track.id} />
      <StampNamesProvider tracks={namedTracks([track])} timeZone={me.timeZone}>
        <div
          className={`mx-auto flex flex-col gap-8 ${brief && !standing?.paused ? "max-w-280" : "max-w-170"}`}
        >
          <header className="flex flex-col gap-2">
            <nav aria-label="Breadcrumb">
              <ol className="flex flex-wrap items-center gap-2 text-small text-secondary">
                <li>
                  <Link
                    href="/"
                    className={`${linkClass} flex h-control items-center`}
                  >
                    Home
                  </Link>
                </li>
                <li aria-hidden="true">/</li>
                <li className="text-gold">{trackLabel(track)}</li>
                <li aria-hidden="true">/</li>
                <li>
                  <Link
                    href={chapterLink.href}
                    className={`${linkClass} flex h-control items-center`}
                  >
                    {chapterLink.title}
                  </Link>
                </li>
              </ol>
            </nav>
            <h1 className="text-display">{exercise.title}</h1>
            <p className="text-small text-secondary">
              {brief
                ? "Decision record"
                : exercise.kind === "design"
                  ? "Written answer"
                  : "Coding"}
              , {DIFFICULTY[exercise.difficulty].toLowerCase()}
            </p>
            {checking && (
              <p className="text-small text-secondary">
                Transfer check for {checking.forTitle}
              </p>
            )}
          </header>
          {standing?.paused ? (
            <section
              aria-label="Paused"
              className="flex flex-col gap-4 border border-border bg-card p-5 md:p-6"
            >
              <p className="w-fit border border-border px-1 font-mono text-tag uppercase">
                Paused for recheck
              </p>
              <p>
                One of its facts is past its 6-month check, so this scenario is
                off until it's checked again.
                {standing.checkedOn &&
                  ` Facts last checked on ${factDay(standing.checkedOn)}.`}
              </p>
              <p className="text-small text-secondary">
                Records you've already finished are kept.
              </p>
              <Link
                href={chapterLink.href}
                className={`${buttonClass("secondary")} w-full sm:w-fit`}
              >
                Pick another scenario
              </Link>
            </section>
          ) : exercise.kind === "design" && rubric ? (
            rehearsing && minutes !== null ? (
              <Rehearsal
                trackId={track.id}
                chapterId={chapter.id}
                exerciseId={exercise.id}
                version={exercise.version}
                minutes={minutes}
                rubric={rubric}
                requires={exercise.requires ?? []}
                answer={exercise.answer}
                chapter={chapterLink}
                intro={
                  <>
                    {statement}
                    <ModeTabs path={path} rehearsing={rehearsing} />
                  </>
                }
              />
            ) : (
              <DesignPractice
                trackId={track.id}
                chapterId={chapter.id}
                exerciseId={exercise.id}
                version={exercise.version}
                rubric={rubric}
                requires={exercise.requires ?? []}
                answer={exercise.answer}
                chapter={chapterLink}
                patterns={brief?.patterns}
                intro={
                  <>
                    {statement}
                    {brief && standing && (
                      <BriefStrip
                        brief={brief}
                        facts={standing.facts}
                        checkedOn={standing.checkedOn}
                      />
                    )}
                    {minutes !== null && (
                      <ModeTabs path={path} rehearsing={rehearsing} />
                    )}
                  </>
                }
              />
            )
          ) : exercise.kind === "coding" && rubric ? (
            rehearsing ? (
              <CodeRehearsal
                trackId={track.id}
                chapterId={chapter.id}
                exerciseId={exercise.id}
                signature={exercise.signature}
                languages={exercise.languages}
                preferred={settings?.settings.codeLanguage ?? "typescript"}
                nonce={requestHeaders.get(NONCE_HEADER) ?? undefined}
                minutes={check?.minutes ?? CODING_MINUTES}
                blocked={check?.blocked}
                rubric={rubric}
                requires={exercise.requires ?? []}
                chapter={chapterLink}
                intro={
                  <>
                    {statement}
                    <ModeTabs path={path} rehearsing />
                  </>
                }
              />
            ) : (
              <CodePractice
                trackId={track.id}
                chapterId={chapter.id}
                exerciseId={exercise.id}
                signature={exercise.signature}
                languages={exercise.languages}
                preferred={settings?.settings.codeLanguage ?? "typescript"}
                nonce={requestHeaders.get(NONCE_HEADER) ?? undefined}
                rubric={rubric}
                requires={exercise.requires ?? []}
                chapter={chapterLink}
                intro={
                  <>
                    {statement}
                    <ModeTabs path={path} rehearsing={false} />
                  </>
                }
              />
            )
          ) : (
            statement
          )}
        </div>
      </StampNamesProvider>
    </AppShell>
  );
}
