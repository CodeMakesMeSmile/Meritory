"use client";

import type { NamedTrack } from "@meritory/recall-client";
import { createContext, type ReactNode, useContext } from "react";

interface StampNames {
  tracks: NamedTrack[];
  /** The learner's own, for each stamp's date */
  timeZone: string;
}

const Names = createContext<StampNames>({ tracks: [], timeZone: "UTC" });

/** What a stamp earned on this page is named and dated with */
export function StampNamesProvider({
  tracks,
  timeZone,
  children,
}: StampNames & { children: ReactNode }) {
  return <Names value={{ tracks, timeZone }}>{children}</Names>;
}

export function useStampNames(): StampNames {
  return useContext(Names);
}
