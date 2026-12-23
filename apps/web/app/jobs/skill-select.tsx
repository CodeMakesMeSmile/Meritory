"use client";

import type { JobSkillChoice, JobSkillRef } from "@meritory/contracts";
import { useEffect, useMemo, useRef } from "react";

const NONE = "none";

export const keyOf = (skill: JobSkillRef) =>
  `${skill.trackId}/${skill.chapterId}/${skill.skillId}`;

/** Picks a skill from the lessons, grouped by track, or none */
export function SkillSelect({
  id,
  label,
  choices,
  value,
  onChange,
  autoFocus,
  showLabel,
  noneLabel = "Not covered yet",
}: {
  id: string;
  label: string;
  choices: JobSkillChoice[];
  value: JobSkillChoice | null;
  onChange: (skill: JobSkillChoice | null) => void;
  autoFocus?: boolean;
  showLabel?: boolean;
  /** What picking no skill is called */
  noneLabel?: string;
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
          <option value={NONE}>{noneLabel}</option>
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
