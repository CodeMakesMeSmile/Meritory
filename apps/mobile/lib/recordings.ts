/** The folders the recorder writes in, under the cache folder: the first on Android, the second on iOS */
export const RECORDING_FOLDERS = ["Audio", "ExpoAudio"] as const;

export interface RecordingDisk {
  /** Deletes a folder under the cache folder, with everything in it */
  remove(folder: string): void;
}

/**
 * Removes every recording left on the phone. A take is deleted as soon as
 * it's replaced, dropped, or done, so anything still here is from a run that
 * was killed first, and it's the voice of whoever was signed in then.
 */
export function forgetRecordings(disk: RecordingDisk): void {
  for (const folder of RECORDING_FOLDERS) {
    try {
      disk.remove(folder);
    } catch {
      // One folder that won't go mustn't keep the other
    }
  }
}
