import { readdir } from "node:fs/promises";
import path from "node:path";
import {
  type Certification,
  CertificationFile,
  certificationProblems,
} from "./certification.ts";
import { todayUtc } from "./recheck.ts";
import { type Problem, readYamlFile } from "./yaml-file.ts";

export const CERTIFICATIONS_FILE = "certifications.yaml";

/** A certification with where it's written, for reports that point back at it */
export type LoadedCertification = Certification & {
  file: string;
  line: number | null;
};

export type TrackCertifications = {
  certifications: LoadedCertification[];
  problems: Problem[];
};

export type CertificationChecks = {
  today?: string;
  /** Every skill in the track. Left out, the skills aren't checked. */
  skills?: ReadonlySet<string>;
};

// A file that ends in .yml would be left unread, with nothing to say why
async function misnamedFiles(trackDir: string): Promise<Problem[]> {
  let names: string[];
  try {
    names = await readdir(trackDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return names
    .filter(
      (name) =>
        /^certifications\.ya?ml$/i.test(name) && !name.endsWith(".yaml"),
    )
    .map((name) => ({
      file: path.join(trackDir, name),
      line: null,
      message: "must end in .yaml, or it isn't read",
    }));
}

/**
 * Reads a track's `certifications.yaml` and reports each problem with its
 * file and line. A track with no file has no certifications. Entries past
 * their recheck date are kept, for callers to hide.
 */
export async function loadTrackCertifications(
  trackDir: string,
  { today = todayUtc(), skills }: CertificationChecks = {},
): Promise<TrackCertifications> {
  const problems = await misnamedFiles(trackDir);
  const certifications: LoadedCertification[] = [];
  const file = path.join(trackDir, CERTIFICATIONS_FILE);
  const read = await readYamlFile<CertificationFile>(
    CertificationFile,
    file,
    problems,
  );
  if (!read?.value) return { certifications, problems };

  const add = (pointer: string, message: string) =>
    problems.push({ file, line: read.parsed.lineAt(pointer), message });
  const ids = new Set<string>();
  read.value.forEach((certification, index) => {
    const at = `/${index}`;
    const { id } = certification;
    if (ids.has(id)) add(`${at}/id`, `certification ${id} is listed twice`);
    ids.add(id);

    for (const { field, message } of certificationProblems(certification)) {
      add(`${at}/${field}`, `${index}/${field} ${message}`);
    }

    const seen = new Set<string>();
    certification.skills.forEach((skill, place) => {
      const where = `${at}/skills/${place}`;
      if (seen.has(skill)) {
        add(where, `certification ${id} lists skill ${skill} twice`);
      } else if (skills && !skills.has(skill)) {
        add(where, `skill ${skill} is not a skill in this track`);
      }
      seen.add(skill);
    });

    if (certification.oneAttempt && certification.retakes !== undefined) {
      add(
        `${at}/retakes`,
        `certification ${id} allows one attempt, so it can't have retakes`,
      );
    }
    if (certification.checkedOn > today) {
      add(
        `${at}/checkedOn`,
        `certification ${id} was checked on ${certification.checkedOn}, which is after today`,
      );
    }
    certifications.push({
      ...certification,
      file,
      line: read.parsed.lineAt(at),
    });
  });

  return { certifications, problems };
}
