"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Alert } from "@/components/alert";
import { Button } from "@/components/button";
import { TextField } from "@/components/text-field";
import { companyProblem } from "@/lib/jobs";
import { lookUpCompany } from "@/lib/jobs-api";

/** The company's website, which the look-up starts from */
export function LookUpForm({
  id,
  website,
  label,
}: {
  id: string;
  website: string | null;
  label: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState(website ?? "https://");
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const site = value.trim();
    if (!/^https:\/\/\S+\.\S+$/.test(site)) {
      setError("Use the company's own website, like https://example.com.");
      return;
    }
    setError(null);
    setProblem(null);
    setPending(true);
    const outcome = await lookUpCompany(id, site);
    setPending(false);
    if (!outcome.ok) {
      setProblem(companyProblem(outcome));
      return;
    }
    router.refresh();
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
      <TextField
        id="company-website"
        label="Company website"
        type="url"
        inputMode="url"
        autoComplete="url"
        spellCheck={false}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        helper="The company's own site, so a common name finds the right company."
        error={error ?? undefined}
      />
      {problem && <Alert tone="danger">{problem}</Alert>}
      <Button
        type="submit"
        aria-busy={pending}
        disabled={pending}
        className="self-start"
      >
        {pending ? "Starting the look-up" : label}
      </Button>
    </form>
  );
}

/** Tries the same website again after a look-up that didn't finish */
export function LookAgain({ id, website }: { id: string; website: string }) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function again() {
    setPending(true);
    setProblem(null);
    const outcome = await lookUpCompany(id, website);
    setPending(false);
    if (!outcome.ok) {
      setProblem(companyProblem(outcome));
      return;
    }
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3">
      {problem && <Alert tone="danger">{problem}</Alert>}
      <Button
        type="button"
        variant="secondary"
        aria-busy={pending}
        disabled={pending}
        className="self-start"
        onClick={() => void again()}
      >
        {pending ? "Starting the look-up" : "Look it up again"}
      </Button>
    </div>
  );
}
