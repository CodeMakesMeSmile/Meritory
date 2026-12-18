"use client";

import Link from "next/link";
import { type ReactNode, useId, useState } from "react";
import { linkClass } from "@/components/button";
import { CountSquares } from "@/components/count-squares";
import {
  type ChapterView,
  chapterCountWords,
  type SkillView,
} from "@/lib/skill-map";
import { LevelMeter } from "./parts";

function Caret({ open }: { open: boolean }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      aria-hidden="true"
      className={`shrink-0 text-primary ${open ? "rotate-90" : ""}`}
    >
      <path
        d="M4 2 8 6 4 10"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}

const rowButton =
  "focus-ring flex min-h-control items-center gap-2 py-2 text-left text-body";

/** What the levels mean, closed at the top of the list where there's no room beside it */
export function KeyDisclosure({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className={`${rowButton} self-start ${open ? "font-semibold" : ""}`}
      >
        <Caret open={open} />
        What the levels mean
      </button>
      <div id={id} hidden={!open} className="pb-4 pl-5">
        {children}
      </div>
    </div>
  );
}

function SkillRow({ skill }: { skill: SkillView }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <li className="flex flex-col">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 md:grid-cols-[minmax(0,28rem)_6.75rem_3.25rem] md:gap-x-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className={`${rowButton} ${skill.level === "unseen" ? "text-secondary" : ""} ${open ? "font-semibold" : ""}`}
        >
          <Caret open={open} />
          {skill.name}
        </button>
        <LevelMeter level={skill.level} words={skill.words} />
      </div>
      <div
        id={id}
        hidden={!open}
        className="mb-3 flex flex-col gap-3 border border-border bg-card p-5"
      >
        <dl className="flex flex-col gap-3 text-small">
          {skill.rows.map((row) => (
            <div
              key={row.label}
              className="grid gap-1 md:grid-cols-[10rem_minmax(0,1fr)] md:gap-x-4"
            >
              <dt className="text-secondary">{row.label}</dt>
              <dd className={row.label === "Level" ? "font-semibold" : ""}>
                {row.lines.map((line) => (
                  <span key={line} className="block">
                    {line}
                  </span>
                ))}
              </dd>
            </div>
          ))}
        </dl>
        {skill.link && (
          <Link
            href={skill.link.href}
            className={`${linkClass} flex h-control items-center self-start`}
          >
            {skill.link.text}
          </Link>
        )}
      </div>
    </li>
  );
}

function ChapterRow({ chapter }: { chapter: ChapterView }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <li className="flex flex-col">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 md:grid-cols-[minmax(0,29.25rem)_6.75rem_3.25rem] md:gap-x-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className={`${rowButton} ${open ? "font-semibold" : ""}`}
        >
          <Caret open={open} />
          {chapter.title}
          <span className="sr-only">, {chapterCountWords(chapter)}</span>
        </button>
        <CountSquares filled={chapter.solid} total={chapter.total} />
        {chapter.solid > 0 && (
          <span
            aria-hidden="true"
            className="hidden font-mono text-small text-secondary md:block"
          >
            {chapter.solid} of {chapter.total}
          </span>
        )}
      </div>
      <ul id={id} hidden={!open} className="flex flex-col pb-4 pl-5">
        {chapter.skills.map((skill) => (
          <SkillRow key={skill.id} skill={skill} />
        ))}
      </ul>
    </li>
  );
}

/** Each chapter with its skills, all closed until opened */
export function SkillList({ chapters }: { chapters: ChapterView[] }) {
  return (
    <ul className="flex flex-col">
      {chapters.map((chapter) => (
        <ChapterRow key={chapter.id} chapter={chapter} />
      ))}
    </ul>
  );
}
