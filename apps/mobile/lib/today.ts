import type { TodayItem } from "@meritory/contracts";

/** Only recall runs on the phone so far, and Start recall covers its cards */
export const onPhone = (item: TodayItem) => item.kind === "recall";

/** Said under an item the phone can't open */
export const WEB_ONLY = "Do this one on the website.";
