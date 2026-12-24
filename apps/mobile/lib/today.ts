import type { TodayItem } from "@meritory/contracts";

/** Recall and mistake recalls run on the phone, and the buttons under the list open them */
export const onPhone = (item: TodayItem) =>
  item.kind === "recall" || item.kind === "company" || item.kind === "mistakes";

/** Said under an item the phone can't open */
export const WEB_ONLY = "Do this one on the website.";
