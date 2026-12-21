/** A day in words, with the year only when it isn't this one */
export function dayText(day: string, thisYear: string): string {
  const [year = "", month = "1", date = "1"] = day.split("-");
  const time = new Date(
    Date.UTC(Number(year), Number(month) - 1, Number(date)),
  );
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    ...(year === thisYear ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(time);
}

/** The year it is for the learner */
export function yearIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone }).format(
    now,
  );
}
