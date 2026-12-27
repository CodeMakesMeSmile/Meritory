import type { TodayItem } from "@meritory/contracts";
import { describe, expect, it } from "vitest";
import { onPhone } from "./today";

const items: TodayItem[] = [
  {
    kind: "check",
    id: "c1",
    trackId: "sample",
    chapterId: "splitting-amounts",
    exerciseId: "enough-tiles",
    title: "Enough tiles",
    exerciseKind: "coding",
    forTitle: "Share the bill",
    dueOn: "2026-12-17",
  },
  {
    kind: "mistakes",
    titles: ["Share the bill"],
    missedOn: "2026-12-15",
    severalDays: false,
    dueOn: "2026-12-17",
  },
  {
    kind: "recall",
    trackId: "sample",
    chapterId: "splitting-amounts",
    due: 4,
    offered: 0,
  },
  {
    kind: "company",
    jobId: "j1",
    company: "Larkspur Payments",
    due: 1,
    offered: 0,
  },
  {
    kind: "rehearsal",
    trackId: "sample",
    chapterId: "splitting-amounts",
    exerciseId: "group-trip-costs",
    minutes: 45,
    daysLeft: 12,
  },
  { kind: "mixed", patterns: 2 },
  {
    kind: "priority",
    trackId: "sample",
    chapterId: "splitting-amounts",
    skillId: "shares",
    exerciseId: "share-the-bill",
    exerciseKind: "design",
  },
];

describe("onPhone", () => {
  it("opens recall, company cards, and mistakes, and sends the rest to the website", () => {
    expect(items.filter(onPhone).map((item) => item.kind)).toEqual([
      "mistakes",
      "recall",
      "company",
    ]);
  });
});
