"use client";

import type { ResetCountsResponse } from "@meritory/contracts";
import { useState } from "react";
import { setShortcutsOn } from "@/lib/device-storage";
import type { SettingsResponse } from "@/lib/recall-api";
import { setTheme, type Theme } from "@/lib/theme";
import { DailyCard, type TrackName } from "./daily-card";
import { DataCard } from "./data-card";
import { DeviceCard } from "./device-card";
import { InterviewCard } from "./interview-card";
import { PracticeCard } from "./practice-card";
import { ResetCard } from "./reset-card";
import { type ResetAccount, ResetProgressCard } from "./reset-progress-card";

/** The cards share the saved settings, so a reset reaches every one */
export function SettingsCards({
  initial,
  tracks,
  theme: initialTheme,
  account,
  counts,
  confirmed,
}: {
  initial: SettingsResponse;
  tracks: TrackName[];
  theme: Theme;
  account: ResetAccount;
  /** What a reset would clear, or null when that didn't load */
  counts: ResetCountsResponse | null;
  /** Back from signing in again as this same account */
  confirmed: boolean;
}) {
  const [data, setData] = useState(initial);
  const [theme, setThemeState] = useState(initialTheme);
  // A reset starts every card again from what was saved
  const [version, setVersion] = useState(0);

  return (
    <>
      <DailyCard
        key={`daily-${version}`}
        data={data}
        tracks={tracks}
        onSaved={setData}
      />
      <InterviewCard
        key={`interview-${version}`}
        data={data}
        onSaved={setData}
      />
      <PracticeCard key={`practice-${version}`} data={data} onSaved={setData} />
      <DeviceCard
        key={`device-${version}`}
        theme={theme}
        onTheme={setThemeState}
      />
      <DataCard />
      <ResetCard
        data={data}
        onReset={(next) => {
          setShortcutsOn(true);
          setTheme("system");
          setThemeState("system");
          setData(next);
          setVersion((now) => now + 1);
        }}
      />
      <ResetProgressCard
        account={account}
        tracks={tracks}
        initial={counts}
        confirmed={confirmed}
      />
    </>
  );
}
