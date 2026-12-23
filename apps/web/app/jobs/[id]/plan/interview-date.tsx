"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Alert } from "@/components/alert";
import { Button, linkClass } from "@/components/button";
import { TextField } from "@/components/text-field";
import { interviewDay, jobProblem } from "@/lib/jobs";
import { setInterviewDate } from "@/lib/jobs-api";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The job's interview date, which recall uses while the job is active */
export function InterviewDate({
  id,
  date,
}: {
  id: string;
  date: string | null;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(date ?? "");
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function save(next: string | null) {
    setPending(true);
    setProblem(null);
    const outcome = await setInterviewDate(id, next);
    setPending(false);
    if (!outcome.ok) {
      setProblem(
        outcome.reason === "failed"
          ? "The date wasn't saved. Try again in a minute."
          : jobProblem(outcome),
      );
      return;
    }
    setEditing(false);
    router.refresh();
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (value !== "" && !DATE.test(value)) {
      setError("Enter a date, such as 2027-01-12.");
      return;
    }
    setError(null);
    void save(value === "" ? null : value);
  }

  return (
    <section
      aria-labelledby="interview-date-title"
      className="flex flex-col gap-3 border border-border bg-card p-5"
    >
      <h2 id="interview-date-title" className="text-h3">
        Interview date
      </h2>
      {editing ? (
        <form noValidate onSubmit={onSubmit} className="flex flex-col gap-3">
          <TextField
            id="job-interview-date"
            type="date"
            label="Date of the interview"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            error={error ?? undefined}
          />
          {problem && <Alert tone="danger">{problem}</Alert>}
          <div className="flex flex-wrap gap-3">
            <Button type="submit" aria-busy={pending} disabled={pending}>
              {pending ? "Saving" : "Save the date"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() => {
                setEditing(false);
                setValue(date ?? "");
                setError(null);
                setProblem(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <>
          <p className={date ? "text-body" : "text-body text-secondary"}>
            {interviewDay(date)}
          </p>
          <button
            type="button"
            className={`${linkClass} flex min-h-control items-center self-start`}
            onClick={() => setEditing(true)}
          >
            {date ? "Change the date" : "Add the date"}
          </button>
        </>
      )}
    </section>
  );
}
