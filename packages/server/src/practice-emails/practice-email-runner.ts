import { reminderDue, summaryDue } from "@meritory/learning";
import { goalReminder, weeklySummary } from "../mail/emails.ts";
import type { Mailer } from "../mail/mailer.ts";
import type { RecordStore } from "../record/record-store.ts";
import type { PracticeEmailStore } from "./practice-email-store.ts";
import type { UnsubscribeLinks } from "./unsubscribe-link.ts";

/** How often the worker looks for emails that have come due */
export const PRACTICE_EMAIL_INTERVAL_MS = 15 * 60 * 1000;

// Reaches back past the start of last week, whatever the time zone
const LOOKBACK_MS = 16 * 24 * 60 * 60 * 1000;

export interface PracticeEmailLog {
  info(details: object, message: string): void;
  error(details: object, message: string): void;
}

export interface PracticeEmailDeps {
  store: PracticeEmailStore;
  record: Pick<RecordStore, "inputs">;
  mailer: Mailer;
  /** The website, for links back to it */
  origin: string;
  /** Makes each email's one-click unsubscribe link */
  unsubscribe: Pick<UnsubscribeLinks, "url">;
  now: () => Date;
  log: PracticeEmailLog;
}

/** Queues every Monday summary and goal reminder that's due, and counts them */
export async function sendPracticeEmails(deps: PracticeEmailDeps) {
  const now = deps.now();
  const since = new Date(now.getTime() - LOOKBACK_MS);
  const queued = { summaries: 0, reminders: 0 };
  for (const learner of await deps.store.recipients()) {
    const { userId, email } = learner;
    try {
      const record = await deps.record.inputs(userId, since);
      const input = {
        ...record,
        emails: learner.emails,
        sent: learner.sent,
        now,
      };
      const summary = summaryDue(input);
      if (summary) {
        const marks = await deps.store.marksBetween(
          userId,
          summary.start,
          summary.end,
        );
        const mail = weeklySummary(
          email,
          { ...summary, marks },
          deps.origin,
          deps.unsubscribe.url({ userId, kind: "summary" }),
        );
        const sent = await deps.store.sendOnce(
          userId,
          "summary",
          summary.week,
          () => deps.mailer.send(mail, { kind: "weekly-summary", userId }),
        );
        if (sent) queued.summaries++;
      }
      const reminder = reminderDue(input);
      if (reminder) {
        const mail = goalReminder(
          email,
          reminder,
          deps.origin,
          deps.unsubscribe.url({ userId, kind: "reminder" }),
        );
        const sent = await deps.store.sendOnce(
          userId,
          "reminder",
          reminder.week,
          () => deps.mailer.send(mail, { kind: "goal-reminder", userId }),
        );
        if (sent) queued.reminders++;
      }
    } catch (err) {
      // One learner's failure leaves the rest to go, and the next run tries again
      deps.log.error({ err, userId }, "practice email failed");
    }
  }
  return queued;
}

/** Runs now and then on an interval, never two at once. Stopping waits for a run in progress. */
export function startPracticeEmails(
  deps: PracticeEmailDeps,
  intervalMs = PRACTICE_EMAIL_INTERVAL_MS,
) {
  let current: Promise<void> | null = null;
  async function run() {
    try {
      const queued = await sendPracticeEmails(deps);
      if (queued.summaries + queued.reminders > 0)
        deps.log.info(queued, "practice emails queued");
    } catch (err) {
      deps.log.error({ err }, "practice emails failed");
    } finally {
      current = null;
    }
  }
  const tick = () => {
    current ??= run();
  };
  tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await current;
  };
}

/** The website's address, which must be public https in production */
export function readWebOrigin(env: Record<string, string | undefined>) {
  const production = env.NODE_ENV === "production";
  const value =
    env.WEB_ORIGIN ?? (production ? undefined : "http://localhost:3000");
  if (!value) throw new Error("WEB_ORIGIN is not set.");
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (production && (local || url.protocol !== "https:")) {
    throw new Error("WEB_ORIGIN must be a public https origin in production.");
  }
  return url.origin;
}

/** Where browsers, the phone, and mail clients reach the API, which sits under the website */
export function publicApiUrl(webOrigin: string) {
  return `${webOrigin}/api`;
}
