import { fetchContent, recallApi } from "./api";
import { recallsBy } from "./saved-mistakes";
import { savedWeek } from "./saved-week-files";
import { sendHeld } from "./waiting-files";

/** Loads what Today needs, and keeps the next 7 days on the phone */
export async function syncWeek(
  userId: string,
  /** Read before the held answers were sent */
  began: ReturnType<typeof savedWeek.began>,
) {
  const [content, due, today, me, ahead, mistakes] = await Promise.all([
    fetchContent(),
    recallApi.loadDue(),
    recallApi.loadToday(),
    recallApi.loadMe(),
    recallApi.loadAhead(),
    recallApi.loadMistakes(),
  ]);
  // All from one sync, so Today and the cards never disagree offline
  if (content.ok && due.ok && today.ok && ahead.ok) {
    const lastDay = ahead.data.days.at(-1)?.date ?? "";
    const parts: Parameters<typeof savedWeek.save>[1] = {
      ahead: ahead.data,
      due: due.data,
      today: today.data,
      mistakes: mistakes.ok ? recallsBy(mistakes.data.mistakes, lastDay) : null,
      sampleOnly: me.ok && me.data.lessons === false,
    };
    await savedWeek.save(userId, parts, began);
  }
  return { content, due, today, me };
}

/** The same with no screen waiting on it, once held answers have gone */
export async function resyncWeek(userId: string): Promise<void> {
  const began = savedWeek.began();
  if ((await sendHeld(userId)).state === "signed_out") return;
  await syncWeek(userId, began);
}
