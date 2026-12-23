"use client";

import type {
  JobResponse,
  JobSkillChoice,
  JobSkillRef,
} from "@meritory/contracts";
import { MAX_JOB_REQUIREMENTS, MAX_REQUIREMENT } from "@meritory/contracts";
import { useRouter } from "next/navigation";
import {
  type FormEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Alert } from "@/components/alert";
import { Button, linkClass } from "@/components/button";
import { StepsLoader } from "@/components/steps-loader";
import { TextField } from "@/components/text-field";
import { foundLine, jobProblem } from "@/lib/jobs";
import { confirmMatch, getJob, readJobAgain } from "@/lib/jobs-api";

const POLL_MS = 2000;
const NONE = "none";

const actionClass = `${linkClass} flex min-h-control items-center`;

interface Line {
  key: string;
  quote: string;
  required: boolean;
  skill: JobSkillChoice | null;
  added: boolean;
}

const keyOf = (skill: JobSkillRef) =>
  `${skill.trackId}/${skill.chapterId}/${skill.skillId}`;

/** Picks a skill from the lessons, grouped by track, or none */
function SkillSelect({
  id,
  label,
  choices,
  value,
  onChange,
  autoFocus,
  showLabel,
}: {
  id: string;
  label: string;
  choices: JobSkillChoice[];
  value: JobSkillChoice | null;
  onChange: (skill: JobSkillChoice | null) => void;
  autoFocus?: boolean;
  showLabel?: boolean;
}) {
  const select = useRef<HTMLSelectElement>(null);
  // Opened by Change, so focus follows the person's own click
  useEffect(() => {
    if (autoFocus) select.current?.focus();
  }, [autoFocus]);
  const tracks = useMemo(() => {
    const grouped = new Map<string, JobSkillChoice[]>();
    for (const choice of choices) {
      grouped.set(choice.track, [...(grouped.get(choice.track) ?? []), choice]);
    }
    return [...grouped];
  }, [choices]);
  const byKey = useMemo(
    () => new Map(choices.map((choice) => [keyOf(choice), choice])),
    [choices],
  );
  return (
    <div className="flex flex-col gap-2">
      <label
        htmlFor={id}
        className={showLabel ? "text-small font-semibold" : "sr-only"}
      >
        {label}
      </label>
      <div className="field-box">
        <select
          id={id}
          value={value ? keyOf(value) : NONE}
          ref={select}
          onChange={(event) => onChange(byKey.get(event.target.value) ?? null)}
          className="text-body text-primary"
        >
          <option value={NONE}>Not covered yet</option>
          {tracks.map(([track, skills]) => (
            <optgroup key={track} label={track}>
              {skills.map((skill) => (
                <option key={keyOf(skill)} value={keyOf(skill)}>
                  {skill.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
    </div>
  );
}

function Match({ skill }: { skill: JobSkillChoice | null }) {
  if (!skill) {
    return (
      <>
        <span className="block text-body font-semibold text-secondary">
          Not covered yet
        </span>
        <span className="mt-1 block text-small text-secondary">
          Meritory has no lesson for this.
        </span>
      </>
    );
  }
  return (
    <>
      <span className="block text-body font-semibold wrap-break-word">
        {skill.name}
      </span>
      <span className="mt-1 block text-small font-semibold text-gold">
        {skill.track}
      </span>
    </>
  );
}

function Quote({ line }: { line: Line }) {
  return (
    <>
      <span className="block wrap-break-word text-secondary">
        {line.added ? line.quote : `"${line.quote}"`}
      </span>
      {(line.added || !line.required) && (
        <span className="mt-1 block text-small text-secondary">
          {line.added ? "Added by you" : "Nice to have"}
        </span>
      )}
    </>
  );
}

/** One line from the posting, with its match and what can be done to it */
function Row({
  line,
  choices,
  onChange,
  onRemove,
}: {
  line: Line;
  choices: JobSkillChoice[];
  onChange: (skill: JobSkillChoice | null) => void;
  onRemove: () => void;
}) {
  const [changing, setChanging] = useState(false);
  const selectId = useId();
  return (
    <li className="grid gap-3 border-b border-border-subtle py-4 text-small @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] @3xl:gap-8">
      <div>
        <Quote line={line} />
      </div>
      <div>
        {changing ? (
          <SkillSelect
            id={selectId}
            label={`Skill for ${line.quote}`}
            choices={choices}
            value={line.skill}
            autoFocus
            onChange={(skill) => {
              onChange(skill);
              setChanging(false);
            }}
          />
        ) : (
          <Match skill={line.skill} />
        )}
      </div>
      <div className="flex gap-4 @3xl:w-48 @3xl:-mt-2.5">
        <button
          type="button"
          className={actionClass}
          aria-expanded={changing}
          onClick={() => setChanging((open) => !open)}
        >
          {changing ? "Keep it" : "Change"}
          <span className="sr-only"> the match for {line.quote}</span>
        </button>
        <button type="button" className={actionClass} onClick={onRemove}>
          Remove<span className="sr-only"> {line.quote}</span>
        </button>
      </div>
    </li>
  );
}

function AddLine({
  choices,
  onAdd,
  onCancel,
}: {
  choices: JobSkillChoice[];
  onAdd: (quote: string, skill: JobSkillChoice | null) => void;
  onCancel: () => void;
}) {
  const [quote, setQuote] = useState("");
  const [skill, setSkill] = useState<JobSkillChoice | null>(null);
  const [error, setError] = useState<string | undefined>();
  const skillId = useId();

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (quote.trim() === "") {
      setError("Write what the job asks for.");
      return;
    }
    onAdd(quote.trim(), skill);
  }

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      className="flex max-w-140 flex-col gap-4"
      aria-label="Add a requirement it missed"
    >
      <TextField
        id="missed-requirement"
        label="What the job asks for"
        value={quote}
        onChange={(event) => setQuote(event.target.value)}
        maxLength={MAX_REQUIREMENT}
        error={error}
        autoFocus
      />
      <SkillSelect
        id={skillId}
        label="The skill it needs"
        showLabel
        choices={choices}
        value={skill}
        onChange={setSkill}
      />
      <div className="flex items-center gap-6">
        <Button type="submit" variant="secondary">
          Add it
        </Button>
        <button type="button" className={actionClass} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Waits for a read that's still going, and offers another try after a failed one */
function NotRead({ job }: { job: JobResponse }) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const [trying, setTrying] = useState(false);
  const reading = job.status === "reading";

  useEffect(() => {
    if (!reading) return;
    const timer = setInterval(async () => {
      const now = await getJob(job.id);
      if (now.ok && now.value.status !== "reading") router.refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [reading, job.id, router]);

  async function tryAgain() {
    setTrying(true);
    const again = await readJobAgain(job.id);
    setTrying(false);
    if (again.ok) router.refresh();
    else setProblem(jobProblem(again));
  }

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-display">Check the match</h1>
        <p className="text-small text-secondary">
          {job.title} at {job.company}
        </p>
      </div>
      {reading ? (
        <StepsLoader label="Reading the posting. This takes about 20 seconds." />
      ) : (
        <div className="flex max-w-140 flex-col gap-4">
          {problem ? (
            <Alert tone="danger">{problem}</Alert>
          ) : (
            <Alert tone="danger">
              The posting couldn't be read just now. It's still saved, so try
              again in a minute.
            </Alert>
          )}
          <Button
            type="button"
            className="self-start"
            onClick={tryAgain}
            disabled={trying}
          >
            Try again
          </Button>
        </div>
      )}
    </>
  );
}

export function CheckMatch({ job }: { job: JobResponse }) {
  const router = useRouter();
  const [lines, setLines] = useState<Line[]>(() =>
    job.requirements.map((item, index) => ({ ...item, key: `read-${index}` })),
  );
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (job.status === "reading" || job.status === "read_failed") {
    return <NotRead job={job} />;
  }

  const covered = lines.filter((line) => line.skill !== null).length;
  const full = lines.length >= MAX_JOB_REQUIREMENTS;

  const update = (key: string, change: Partial<Line> | null) =>
    setLines((now) =>
      change === null
        ? now.filter((line) => line.key !== key)
        : now.map((line) => (line.key === key ? { ...line, ...change } : line)),
    );

  async function save() {
    setSaving(true);
    setProblem(null);
    const saved = await confirmMatch(job.id, {
      requirements: lines.map(({ quote, required, skill }) => ({
        quote,
        required,
        skill: skill
          ? {
              trackId: skill.trackId,
              chapterId: skill.chapterId,
              skillId: skill.skillId,
            }
          : null,
      })),
    });
    if (saved.ok) {
      router.push(`/jobs/${encodeURIComponent(job.id)}/plan`);
      router.refresh();
      return;
    }
    setSaving(false);
    setProblem(
      saved.reason === "failed" && !saved.code
        ? "The match didn't save. Your changes are still here, so try again."
        : jobProblem(saved),
    );
  }

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-display">Check the match</h1>
          <p className="text-small text-secondary">
            {job.title} at {job.company}. Fix anything that's wrong before it's
            used.
          </p>
        </div>
        <Button
          type="button"
          onClick={save}
          disabled={saving}
          className="w-full sm:w-auto"
        >
          Save the match
        </Button>
      </header>
      {problem && <Alert tone="danger">{problem}</Alert>}
      <div className="@container">
        <div className="hidden h-8 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-8 border-b border-border-subtle text-small text-secondary @3xl:grid">
          <span>From the posting</span>
          <span>Matches</span>
          <span className="w-48" />
        </div>
        <ul aria-label="Requirements from the posting">
          {lines.map((line) => (
            <Row
              key={line.key}
              line={line}
              choices={job.choices}
              onChange={(skill) => update(line.key, { skill })}
              onRemove={() => update(line.key, null)}
            />
          ))}
        </ul>
      </div>
      {adding ? (
        <AddLine
          choices={job.choices}
          onCancel={() => setAdding(false)}
          onAdd={(quote, skill) => {
            setLines((now) => [
              ...now,
              {
                key: `added-${crypto.randomUUID()}`,
                quote,
                required: true,
                skill,
                added: true,
              },
            ]);
            setAdding(false);
          }}
        />
      ) : (
        !full && (
          <button
            type="button"
            className={`${actionClass} self-start`}
            onClick={() => setAdding(true)}
          >
            Add a requirement it missed
          </button>
        )
      )}
      <p className="text-small text-secondary" aria-live="polite">
        {foundLine(lines.length, covered)}
      </p>
    </>
  );
}
