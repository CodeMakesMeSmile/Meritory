import { Directory, Paths } from "expo-file-system";
import type { RecordingDisk } from "./recordings";

export const recordingFiles: RecordingDisk = {
  remove(folder) {
    const kept = new Directory(Paths.cache, folder);
    // The recorder makes the folder again for the next take
    if (kept.exists) kept.delete();
  },
};
