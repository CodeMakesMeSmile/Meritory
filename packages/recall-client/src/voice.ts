/** A spoken answer stops by itself here, so one card never holds much */
export const MAX_RECORDING_SECONDS = 180;

/** 67 seconds as 1:07 */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** The same length said in words, for a screen reader */
export function spokenLength(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  const said = (count: number, unit: string) =>
    `${count} ${unit}${count === 1 ? "" : "s"}`;
  if (minutes === 0) return said(rest, "second");
  return rest === 0
    ? said(minutes, "minute")
    : `${said(minutes, "minute")} and ${said(rest, "second")}`;
}

/** Where a recording lives, in the words each app uses for itself */
export type VoicePlace = "device" | "phone";

/** Under the Stop button */
export function recordingNote(place: VoicePlace): string {
  return `It stops by itself at ${MAX_RECORDING_SECONDS / 60} minutes. Recordings stay on this ${place} and are never sent.`;
}

/** Under a finished recording, before the key points show */
export function recordedNote(place: VoicePlace): string {
  return `You can listen once the key points show. It stays on this ${place} and is never sent.`;
}

export const NO_MICROPHONE_NOTE =
  "No microphone could be used, so nothing was recorded. You can still type your answer, or say it out loud.";

/** In place of the typed answer when there is neither */
export const NOTHING_ANSWERED =
  "Nothing typed or recorded. Compare the key points with what you thought.";
