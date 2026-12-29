"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { downloadData } from "@/lib/account-api";
import { Card } from "../account/card";
import { TextButton } from "./parts";

export const DATA_DESCRIPTION =
  "Download a copy of your practice, recall history, marks, and account details as a JSON file.";
export const DATA_TOO_OFTEN =
  "You've downloaded a few copies just now. Try again in a minute.";
export const DATA_FAILED = "Your data didn't download. Try again in a moment.";

/** Hands the file to the browser, which saves it like any download */
function save(file: Blob, name: string) {
  const href = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  link.click();
  // After the click, so the browser has started reading it
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

/** The button for a copy of the learner's data, and the line when it didn't come */
export function DownloadData({ label }: { label: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function download() {
    setPending(true);
    setProblem(null);
    const result = await downloadData();
    setPending(false);
    if (result.ok) {
      save(result.data.file, result.data.name);
    } else if (result.reason === "signed_out") {
      router.replace("/sign-in?next=/settings");
    } else {
      setProblem(
        result.reason === "rate_limited" ? DATA_TOO_OFTEN : DATA_FAILED,
      );
    }
  }

  return (
    <>
      <TextButton pending={pending} onClick={() => void download()}>
        {pending ? "Downloading" : label}
      </TextButton>
      {problem && (
        <p role="alert" className="text-small text-danger">
          {problem}
        </p>
      )}
    </>
  );
}

/** A copy of the learner's own work, as one file */
export function DataCard() {
  return (
    <Card title="Your data" description={DATA_DESCRIPTION}>
      <DownloadData label="Download your data" />
    </Card>
  );
}
