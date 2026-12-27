import { isCurrent, plainUrlProblem } from "@meritory/content";
import { dayAndYear, plural } from "@meritory/recall-client";
import type { Track } from "./content";
import type { ChapterView } from "./skill-map";

/** The skills of one chapter that a certification matches */
export interface CertificationMatch {
  /** The chapter, with how many of its skills when that's all of them */
  line: string;
  /** Named only when the certification matches some of the chapter */
  skills: string[];
}

export interface CertificationRow {
  label: string;
  text: string;
  strong?: boolean;
}

export interface CertificationView {
  id: string;
  name: string;
  provider: string;
  /** Every matching skill is Independent or Retained */
  ready: boolean;
  solid: number;
  total: number;
  countWords: string;
  matches: CertificationMatch[];
  rows: CertificationRow[];
  /** What to know before opening a test that allows one attempt */
  warning: { lead: string | null; text: string } | null;
  link: { text: string; href: string };
}

export const FURTHER_INTRO =
  "Free certificates and badges from other providers that test what this track covers. One is ready when every skill it matches is Independent or Retained.";

export const FURTHER_EMPTY =
  "Nothing to suggest for this track yet. We haven't found a free certificate or badge from another provider that tests what it covers. We look again when we recheck the list.";

/** For a track whose entries are all hidden, which isn't the same as having none */
export const FURTHER_HIDDEN =
  "Nothing to suggest for this track right now. Its certificates and badges are hidden until we check each provider's page again.";

export const FURTHER_FOOTNOTE =
  "Each provider runs its own test and sets its own rules. Meritory isn't connected to any of them.";

const NO_RETAKE = "You can't retake this test after you submit it.";

function everySkill(count: number): string {
  if (count === 1) return "";
  return count === 2 ? ", both skills" : `, all ${count} skills`;
}

function waitFor(count: number): string {
  if (count === 1) return "Wait until this skill is ready.";
  if (count === 2) return "Wait until both skills are ready.";
  return `Wait until all ${count} skills are ready.`;
}

/**
 * A track's certifications as the Skill map lists them, in the file's order.
 * An entry past its recheck date is left out, and so is one whose link
 * fails the build's own check, whatever the bundle says.
 */
export function certificationViews(
  track: Pick<Track, "certifications">,
  chapters: ChapterView[],
  today: string,
): CertificationView[] {
  const solidIds = new Set(
    chapters.flatMap((chapter) =>
      chapter.skills
        .filter(
          (skill) =>
            skill.level === "independent" || skill.level === "retained",
        )
        .map((skill) => skill.id),
    ),
  );
  return (track.certifications ?? [])
    .filter(
      (entry) =>
        isCurrent(entry, today) && plainUrlProblem(entry.link.url) === null,
    )
    .map((entry) => {
      const wanted = new Set(entry.skills);
      const total = wanted.size;
      const solid = [...wanted].filter((id) => solidIds.has(id)).length;
      // A skill the track doesn't have is never solid, so it can't mark an entry ready
      const ready = solid === total;
      const matches = chapters.flatMap((chapter): CertificationMatch[] => {
        const matched = chapter.skills.filter((skill) => wanted.has(skill.id));
        if (matched.length === 0) return [];
        return matched.length === chapter.skills.length
          ? [
              {
                line: `${chapter.title}${everySkill(matched.length)}`,
                skills: [],
              },
            ]
          : [
              {
                line: `${chapter.title}:`,
                skills: matched.map((skill) => skill.name),
              },
            ];
      });
      const retakes = entry.oneAttempt
        ? { label: "Retakes", text: "One attempt only", strong: true }
        : entry.retakes !== undefined
          ? { label: "Retakes", text: entry.retakes }
          : null;
      return {
        id: entry.id,
        name: entry.name,
        provider: entry.provider,
        ready,
        solid,
        total,
        countWords: `${solid} of ${plural(total, "skill")} ready`,
        matches,
        rows: [
          { label: "Takes", text: entry.time },
          retakes,
          entry.studyToo !== undefined
            ? { label: "Study too", text: entry.studyToo }
            : null,
          { label: "Checked", text: dayAndYear(entry.checkedOn) },
        ].filter((row) => row !== null),
        warning: entry.oneAttempt
          ? { lead: ready ? null : waitFor(total), text: NO_RETAKE }
          : null,
        link: { text: entry.link.text, href: entry.link.url },
      };
    });
}
