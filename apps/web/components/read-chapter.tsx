import Link from "next/link";
import { linkClass } from "./button";

export interface ChapterLink {
  title: string;
  href: string;
}

/** Opens the lesson beside what the learner is doing, so nothing typed is lost */
export function ReadChapter({ chapter }: { chapter: ChapterLink }) {
  return (
    <Link
      href={chapter.href}
      target="_blank"
      rel="noopener"
      className={`${linkClass} flex min-h-control items-center self-start`}
    >
      Read {chapter.title} in a new tab
    </Link>
  );
}
