import type { Metadata } from "next";
import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { linkClass } from "@/components/button";
import { Markdown, markdownHeadings } from "@/components/markdown";
import { chapterPath, findChapter, trackLabel } from "@/lib/content";
import { exercisePath, practiceOrder } from "@/lib/practice";
import { getContent, getDue, requireMe } from "@/lib/server-api";
import { StartRecallButton } from "./start-recall-button";

interface Props {
  params: Promise<{ trackId: string; chapterId: string }>;
}

async function load(params: Props["params"]) {
  const { trackId, chapterId } = await params;
  const path = chapterPath(trackId, chapterId);
  const content = await getContent(path);
  return { path, found: findChapter(content, trackId, chapterId) };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { found } = await load(params);
  return { title: found ? `${found.chapter.title} · Meritory` : "Meritory" };
}

function plural(count: number, one: string) {
  return `${count} ${count === 1 ? one : `${one}s`}`;
}

export default async function ChapterPage({ params }: Props) {
  const { trackId, chapterId } = await params;
  const [{ path, found }, me, due] = await Promise.all([
    load(params),
    requireMe(chapterPath(trackId, chapterId)),
    // Only for the new cards a day, so the page still shows without it
    getDue(chapterPath(trackId, chapterId)).catch((error: unknown) => {
      unstable_rethrow(error);
      return null;
    }),
  ]);
  if (!found) notFound();
  const { track, chapter } = found;
  const headings = markdownHeadings(chapter.explanation);
  const start = (className?: string) => (
    <StartRecallButton
      trackId={track.id}
      chapterId={chapter.id}
      signInPath={path}
      className={className}
    />
  );

  return (
    <AppShell page="chapter" user={me}>
      <div className="mx-auto flex max-w-281 flex-col gap-6">
        <header className="flex flex-col gap-2">
          <nav aria-label="Breadcrumb">
            <ol className="flex items-center gap-2 text-small text-secondary">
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
            </ol>
          </nav>
          <h1 className="text-display">{chapter.title}</h1>
          <p className="text-small text-secondary">
            {plural(chapter.cards.length, "card")},{" "}
            {plural(chapter.skills.length, "skill")}
            {chapter.exercises.length > 0 &&
              `, ${plural(chapter.exercises.length, "exercise")}`}
          </p>
        </header>
        <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,42.5rem)_20rem]">
          {/* First, so keyboards and phones reach the contents before the text */}
          <aside className="flex flex-col gap-4 lg:sticky lg:top-9 lg:col-start-2 lg:row-start-1">
            <div className="hidden lg:block">{start("w-50 self-end")}</div>
            {headings.length > 0 && (
              <nav
                aria-labelledby="contents-heading"
                className="flex flex-col gap-3 border border-border bg-card p-5"
              >
                <h2 id="contents-heading" className="text-h3">
                  On this page
                </h2>
                <ul className="flex flex-col">
                  {headings.map((heading) => (
                    <li
                      key={heading.id}
                      className={heading.depth > 2 ? "pl-4" : undefined}
                    >
                      <a
                        href={`#${heading.id}`}
                        className={`${linkClass} flex min-h-control items-center`}
                      >
                        {heading.text}
                      </a>
                    </li>
                  ))}
                </ul>
                <p className="text-small text-secondary">
                  {plural(chapter.skills.length, "skill")}, each with a why or
                  when card.
                  {due &&
                    (due.newCardsPerDay > 0
                      ? ` Recall starts with up to ${due.newCardsPerDay} new cards a day.`
                      : " New cards are off in Settings.")}
                </p>
              </nav>
            )}
            {chapter.exercises.length > 0 && (
              <nav
                aria-labelledby="practice-heading"
                className="flex flex-col gap-3 border border-border bg-card p-5"
              >
                <h2 id="practice-heading" className="text-h3">
                  Practice
                </h2>
                <ul className="flex flex-col gap-2">
                  {practiceOrder(chapter.exercises).map((exercise) => (
                    <li key={exercise.id} className="flex flex-col">
                      <Link
                        href={exercisePath(track.id, chapter.id, exercise.id)}
                        className={`${linkClass} flex min-h-control items-center`}
                      >
                        {exercise.title}
                      </Link>
                      <span className="text-small text-secondary">
                        {exercise.kind === "design"
                          ? "Written answer"
                          : "Coding"}
                        , {exercise.difficulty}
                      </span>
                    </li>
                  ))}
                </ul>
              </nav>
            )}
          </aside>
          <article className="flex min-w-0 flex-col gap-8 border border-border bg-card p-5 md:p-10 lg:col-start-1 lg:row-start-1">
            <Markdown text={chapter.explanation} />
            <div className="border-t border-border pt-6 sm:w-60">{start()}</div>
          </article>
        </div>
      </div>
    </AppShell>
  );
}
