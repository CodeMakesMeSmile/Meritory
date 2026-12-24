"use client";

import { type JobResponse, MAX_POSTING } from "@meritory/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Alert } from "@/components/alert";
import { Button, linkClass } from "@/components/button";
import { TextField } from "@/components/text-field";
import { jobProblem } from "@/lib/jobs";
import {
  createJob,
  deleteJob,
  getJob,
  type JobOutcome,
  readJobAgain,
} from "@/lib/jobs-api";

/** How often the page asks whether the read is done */
const POLL_MS = 2000;

interface Fields {
  title: string;
  company: string;
  interviewOn: string;
  posting: string;
}

type Errors = Partial<Record<keyof Fields, string>>;

// Tabs and line breaks stay, and any other control character goes
const isControl = (char: string) => {
  const code = char.charCodeAt(0);
  return (code < 32 && char !== "\t" && char !== "\n") || code === 127;
};

// Pasted text can carry Windows line ends and stray control characters
const plainText = (text: string) =>
  [...text.replace(/\r\n?/g, "\n")]
    .filter((char) => !isControl(char))
    .join("")
    .trim();

function check(fields: Fields): Errors {
  const errors: Errors = {};
  if (fields.title.trim() === "") errors.title = "Add the job title.";
  if (fields.company.trim() === "") errors.company = "Add the company.";
  if (plainText(fields.posting) === "") {
    errors.posting = "Paste the posting text.";
  } else if (plainText(fields.posting).length > MAX_POSTING) {
    errors.posting =
      "That's longer than a posting usually is. Paste only the job's own text.";
  }
  return errors;
}

const same = (a: Fields, b: Fields) =>
  a.title === b.title &&
  a.company === b.company &&
  a.interviewOn === b.interviewOn &&
  a.posting === b.posting;

export function AddJobForm() {
  const router = useRouter();
  const [fields, setFields] = useState<Fields>({
    title: "",
    company: "",
    interviewOn: "",
    posting: "",
  });
  const [errors, setErrors] = useState<Errors>({});
  const [phase, setPhase] = useState<"editing" | "reading" | "failed">(
    "editing",
  );
  const [problem, setProblem] = useState<string | null>(null);
  // The job this text was saved as, so a retry of the same text reuses it
  const sent = useRef<{ id: string; fields: Fields; saved: boolean } | null>(
    null,
  );
  const alertRef = useRef<HTMLDivElement>(null);

  const set = (key: keyof Fields) => (value: string) =>
    setFields((now) => ({ ...now, [key]: value }));

  function fail(outcome: Extract<JobOutcome<unknown>, { ok: false }>) {
    setProblem(jobProblem(outcome));
    setPhase("failed");
  }

  // Waits for the read, then opens the match to check
  useEffect(() => {
    if (phase !== "reading") return;
    const id = sent.current?.id;
    if (!id) return;
    let stopped = false;
    const timer = setInterval(async () => {
      const job = await getJob(id);
      if (stopped) return;
      if (!job.ok) return;
      if (job.value.status === "checking" || job.value.status === "confirmed") {
        stopped = true;
        router.push(`/jobs/${encodeURIComponent(id)}`);
      } else if (job.value.status === "read_failed") {
        fail({ ok: false, reason: "failed" });
      }
    }, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [phase, router]);

  useEffect(() => {
    if (phase === "failed") alertRef.current?.focus();
  }, [phase]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const found = check(fields);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setProblem(null);
    setPhase("reading");

    const previous = sent.current;
    let saved: JobOutcome<JobResponse>;
    if (previous?.saved && same(previous.fields, fields)) {
      // The same text again: read the saved job once more
      saved = await readJobAgain(previous.id);
      if (!saved.ok && saved.code === "job_not_read_failed") {
        saved = await getJob(previous.id);
      }
    } else {
      if (previous?.saved) await deleteJob(previous.id);
      const id =
        previous && !previous.saved && same(previous.fields, fields)
          ? previous.id
          : crypto.randomUUID();
      sent.current = { id, fields, saved: false };
      saved = await createJob({
        id,
        title: fields.title.trim(),
        company: fields.company.trim(),
        interviewOn: fields.interviewOn === "" ? null : fields.interviewOn,
        posting: plainText(fields.posting),
      });
      if (saved.ok) sent.current = { id, fields, saved: true };
    }
    if (!saved.ok) {
      fail(saved);
      return;
    }
    if (saved.value.status === "read_failed") {
      fail({ ok: false, reason: "failed" });
    } else if (saved.value.status !== "reading") {
      router.push(`/jobs/${encodeURIComponent(saved.value.id)}`);
    }
  }

  const reading = phase === "reading";

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-6">
      {problem && (
        <div ref={alertRef} tabIndex={-1} className="outline-none">
          <Alert tone="danger">{problem}</Alert>
        </div>
      )}
      <TextField
        id="job-title"
        label="Job title"
        value={fields.title}
        onChange={(event) => set("title")(event.target.value)}
        maxLength={120}
        autoComplete="off"
        error={errors.title}
        disabled={reading}
      />
      <TextField
        id="job-company"
        label="Company"
        value={fields.company}
        onChange={(event) => set("company")(event.target.value)}
        maxLength={120}
        autoComplete="organization"
        error={errors.company}
        disabled={reading}
      />
      <TextField
        id="job-interview"
        type="date"
        label="Interview date (optional)"
        value={fields.interviewOn}
        onChange={(event) => set("interviewOn")(event.target.value)}
        helper="You can add it later."
        disabled={reading}
      />
      <div className="flex flex-col gap-2">
        <label htmlFor="job-posting" className="text-small font-semibold">
          Job posting
        </label>
        <textarea
          id="job-posting"
          value={fields.posting}
          onChange={(event) => set("posting")(event.target.value)}
          rows={10}
          aria-invalid={errors.posting ? true : undefined}
          aria-describedby="job-posting-helper"
          disabled={reading}
          className={`focus-ring min-h-60 resize-y border bg-card p-3 text-body ${
            errors.posting ? "border-danger" : "border-border"
          }`}
        />
        <p
          id="job-posting-helper"
          className={`text-small ${errors.posting ? "text-danger" : "text-secondary"}`}
        >
          {errors.posting ?? "Paste the text. Links and PDFs aren't read."}
        </p>
      </div>
      <section
        aria-labelledby="posting-sent"
        className="flex flex-col gap-2 bg-sunken p-4"
      >
        <h2 id="posting-sent" className="text-small font-semibold">
          What happens to the posting
        </h2>
        <p className="text-small text-secondary">
          The posting text goes to an AI provider to pick out what the job asks
          for. Your name and email aren't sent with it, so leave out any names
          or contact details in the text too.
        </p>
      </section>
      <div className="flex flex-wrap items-center gap-6">
        {reading ? (
          <>
            <Button type="button" waiting>
              Reading the posting
            </Button>
            <p role="status" className="text-small text-secondary">
              This takes about 20 seconds.
            </p>
          </>
        ) : (
          <>
            <Button type="submit">
              {phase === "failed" ? "Try again" : "Read the posting"}
            </Button>
            <Link
              href="/jobs"
              className={`${linkClass} flex min-h-control items-center`}
            >
              Cancel
            </Link>
          </>
        )}
      </div>
    </form>
  );
}
