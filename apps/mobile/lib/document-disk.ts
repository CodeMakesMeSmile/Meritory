import { File, Paths } from "expo-file-system";
import type { WaitingDisk } from "./waiting-reviews";

// The document folder, because the system may empty the cache folder
const file = (name: string) => new File(Paths.document, name);

export const documentDisk: WaitingDisk = {
  exists: (name) => file(name).exists,
  text: (name) => file(name).text(),
  async write(name, text) {
    const next = file(name);
    if (!next.exists) next.create({ intermediates: true });
    await next.write(text);
  },
  move: (from, to) => file(from).move(file(to), { overwrite: true }),
  delete: (name) => file(name).delete(),
};
