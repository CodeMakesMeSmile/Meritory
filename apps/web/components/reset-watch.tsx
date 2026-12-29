"use client";

import { useEffect } from "react";
import { watchResets } from "@/lib/device-storage";

/** Sits before a practice page. When another tab resets its track, the page loads again without the old answer. */
export function ResetWatch({ trackId }: { trackId: string }) {
  useEffect(
    () => watchResets(trackId, () => window.location.reload()),
    [trackId],
  );
  return null;
}
