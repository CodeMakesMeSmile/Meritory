export { dayText } from "@meritory/recall-client";

/** The year it is for the learner */
export function yearIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone }).format(
    now,
  );
}
