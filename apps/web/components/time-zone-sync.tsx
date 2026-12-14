"use client";

import { useEffect, useRef } from "react";
import { saveTimeZone } from "@/lib/recall-api";

/** The browser's own IANA name, as it reports it */
export function browserTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

// Zones the server refused, so they aren't sent again on every return to the tab
const refused = new Set<string>();

// The zone the server held when each zone was sent. It still holding that one
// on a later page means the learner picked their own, so sending again does nothing.
const ignored = new Map<string, string>();

/**
 * Sends the browser's zone when it differs from the one the server holds, and
 * returns the zone the server holds afterwards. Another device may have changed it.
 */
export async function syncTimeZone(saved: string): Promise<string> {
  const timeZone = browserTimeZone();
  // The server took this zone, so a later change back to it is sent again
  if (timeZone === saved) ignored.delete(timeZone);
  if (!timeZone || timeZone === saved || refused.has(timeZone)) return saved;
  if (ignored.get(timeZone) === saved) return saved;
  const result = await saveTimeZone(timeZone);
  if (result.ok) {
    ignored.set(timeZone, saved);
    return timeZone;
  }
  if (
    result.reason === "failed" &&
    result.code &&
    result.code !== "rate_limited"
  ) {
    refused.add(timeZone);
  }
  return saved;
}

/** A recall day starts at 4 a.m. where the learner is, so the API needs their zone */
export function TimeZoneSync({ timeZone }: { timeZone: string }) {
  const saved = useRef(timeZone);
  useEffect(() => {
    saved.current = timeZone;
    const sync = () => {
      if (document.visibilityState !== "visible") return;
      void syncTimeZone(saved.current).then((now) => {
        saved.current = now;
      });
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [timeZone]);
  return null;
}
