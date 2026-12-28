import { documentDisk } from "./document-disk";
import { createSavedWeek, WEEK_FILES } from "./saved-week";
import { createWaitingStore } from "./waiting-reviews";

/** The next 7 days of recall, kept from the last sync */
export const savedWeek = createSavedWeek(
  createWaitingStore(documentDisk, WEEK_FILES),
);
