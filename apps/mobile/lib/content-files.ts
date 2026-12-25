import { Directory, File, Paths } from "expo-file-system";
import { type ContentStore, forgetParsedCopy } from "./content-copy";

// The document folder, because the system may empty the cache folder
const file = () => new File(Paths.document, "content.json");

export const contentFiles: ContentStore = {
  async read() {
    const copy = file();
    return copy.exists ? copy.text() : null;
  },
  async write(text) {
    const copy = file();
    if (!copy.exists) copy.create({ intermediates: true });
    await copy.write(text);
  },
  async clear() {
    forgetParsedCopy(contentFiles);
    const copy = file();
    if (copy.exists) copy.delete();
    // The HTTP cache can hold the same download, so it goes with the copy
    const cached = new Directory(Paths.cache, "http-cache");
    if (cached.exists) cached.delete();
  },
};
