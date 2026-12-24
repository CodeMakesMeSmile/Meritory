"use client";

import { MAX_FACT } from "@meritory/contracts";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Alert } from "@/components/alert";
import { Button } from "@/components/button";
import { TextField } from "@/components/text-field";
import { companyProblem } from "@/lib/jobs";
import { addNote } from "@/lib/jobs-api";

/** A fact the learner knows, kept in the same list and marked as theirs */
export function AddNote({ id }: { id: string }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (value.trim() === "") {
      setError("Write the note first.");
      return;
    }
    setError(null);
    setProblem(null);
    setPending(true);
    const outcome = await addNote(id, value);
    setPending(false);
    if (!outcome.ok) {
      setProblem(companyProblem(outcome));
      return;
    }
    setValue("");
    router.refresh();
  }

  return (
    <form
      aria-labelledby="add-note-title"
      className="flex flex-col gap-4"
      onSubmit={onSubmit}
      noValidate
    >
      <h2 id="add-note-title" className="text-h3">
        Add your own note
      </h2>
      <TextField
        id="company-note"
        label="Something you know about the company"
        value={value}
        maxLength={MAX_FACT}
        onChange={(event) => setValue(event.target.value)}
        helper="From the recruiter, a friend there, or your own reading. It's marked as yours."
        error={error ?? undefined}
      />
      {problem && <Alert tone="danger">{problem}</Alert>}
      <Button
        type="submit"
        variant="secondary"
        aria-busy={pending}
        disabled={pending}
        className="self-start"
      >
        {pending ? "Adding" : "Add note"}
      </Button>
    </form>
  );
}
