"use client";

import { useId } from "react";

export interface Segment<T extends string> {
  value: T;
  label: string;
  /** A second line under the label, such as the unit */
  detail?: string;
  /** Marks the value we suggest */
  suggested?: boolean;
}

/**
 * Options in a row that work as radio buttons, so arrow keys move between
 * them and the focus ring sits on the option
 */
export function Segmented<T extends string>({
  label,
  segments,
  value,
  onChange,
  hint,
  stretch = false,
  labelHidden = false,
}: {
  label: string;
  /** What the choice does, read out with it */
  hint?: string;
  segments: readonly Segment<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Shares the full width between the options, for a long row of short ones */
  stretch?: boolean;
  /** For a card whose heading already names the choice */
  labelHidden?: boolean;
}) {
  const name = useId();
  const hintId = useId();
  return (
    <fieldset
      className="flex flex-col gap-2"
      aria-describedby={hint ? hintId : undefined}
    >
      <legend
        className={labelHidden ? "sr-only" : "mb-2 text-small font-semibold"}
      >
        {label}
      </legend>
      <div
        className={`flex w-full gap-1 bg-sunken p-1 ${stretch ? "" : "sm:w-fit"}`}
      >
        {segments.map((segment) => {
          const picked = segment.value === value;
          return (
            <label
              key={segment.value}
              className={`flex min-h-control flex-1 cursor-pointer flex-col items-center justify-center py-1 text-center text-small has-focus-visible:shadow-(--focus-ring) ${
                stretch ? "px-1" : "px-4 sm:w-32 sm:flex-none"
              } ${
                picked
                  ? "bg-card font-semibold text-primary"
                  : "text-secondary hover:text-primary"
              }`}
            >
              <input
                type="radio"
                name={name}
                value={segment.value}
                checked={picked}
                onChange={() => onChange(segment.value)}
                className="sr-only"
              />
              <span>{segment.label}</span>
              {segment.detail && (
                <span className="font-normal text-secondary">
                  {segment.detail}
                </span>
              )}
              {segment.suggested && (
                <span className="font-normal text-secondary">suggested</span>
              )}
            </label>
          );
        })}
      </div>
      {hint && (
        <p id={hintId} className="text-small text-secondary">
          {hint}
        </p>
      )}
    </fieldset>
  );
}
