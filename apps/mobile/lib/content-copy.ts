import type { ContentResponse } from "@meritory/contracts";

/** Where the phone keeps the bundle's text between launches */
export interface ContentStore {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
  clear(): Promise<void>;
}

export type ContentResult =
  | { ok: true; content: ContentResponse }
  | { ok: false; reason: "signed_out" | "failed" };

export interface ContentRequest {
  /** The full address of GET /v1/content */
  url: string;
  headers: () => Record<string, string> | Promise<Record<string, string>>;
  store: ContentStore;
  /** Told the account's tracks each time the server answers, so nothing else on the phone outlives them */
  onTracks?: (trackIds: string[]) => Promise<void>;
}

const idsOf = (content: ContentResponse) => content.tracks.map(({ id }) => id);

/** A light check, since the API already checked the bundle against its schema */
export function parseContent(text: string): ContentResponse | null {
  try {
    const value = JSON.parse(text) as Partial<ContentResponse> | null;
    const fits =
      value !== null &&
      typeof value === "object" &&
      typeof value.hash === "string" &&
      /^[0-9a-f]{64}$/.test(value.hash) &&
      Array.isArray(value.tracks);
    return fits ? (value as ContentResponse) : null;
  } catch {
    return null;
  }
}

// The parsed copy, so each screen doesn't read and parse the whole file again
const parsed = new WeakMap<ContentStore, ContentResponse>();
// Counts clears, so a read that began before one can't put the old copy back
let cleared = 0;

/** Call when the store is cleared, so the old copy isn't served from memory */
export function forgetParsedCopy(store: ContentStore) {
  cleared += 1;
  parsed.delete(store);
}

/** The copy on the phone, with nothing asked of the server */
export async function keptContent(
  store: ContentStore,
): Promise<ContentResponse | null> {
  const remembered = parsed.get(store);
  if (remembered) return remembered;
  const began = cleared;
  const text = await store.read().catch(() => null);
  if (text === null) return null;
  const content = parseContent(text);
  // A copy that can't be read is thrown away, so the next fetch replaces it
  if (!content) await store.clear().catch(() => {});
  else if (began === cleared) parsed.set(store, content);
  return content;
}

/**
 * The content bundle, downloaded only when it changed. The bundle's hash is its
 * ETag, so the kept copy needs no separate tag. When the API can't be reached
 * or sends something else, the kept copy still answers.
 */
export async function loadContent(
  request: ContentRequest,
): Promise<ContentResult> {
  const copy = await keptContent(request.store);
  // Counted from here, since throwing away an unreadable copy is a clear too
  let began = cleared;
  const fallBack = (): ContentResult =>
    copy ? { ok: true, content: copy } : { ok: false, reason: "failed" };
  let res: Response;
  try {
    res = await fetch(request.url, {
      credentials: "omit",
      headers: {
        ...(await request.headers()),
        // Sent as a header, since the phone's fetch drops the cache option
        "Cache-Control": "no-store",
        ...(copy ? { "If-None-Match": `"${copy.hash}"` } : {}),
      },
    });
  } catch {
    return fallBack();
  }
  if (res.status === 401) return { ok: false, reason: "signed_out" };
  if (res.status === 304 && copy) await request.onTracks?.(idsOf(copy));
  if (!res.ok) return fallBack();
  const text = await res.text().catch(() => null);
  const content = text === null ? null : parseContent(text);
  if (text === null || !content) return fallBack();
  // Signed out while this loaded, so the copy isn't kept for the next account
  if (began !== cleared) return { ok: true, content };
  const tracks = idsOf(content);
  if (copy && idsOf(copy).some((id) => !tracks.includes(id))) {
    // Deleted first, so lessons that were taken back go even when the new copy can't be saved
    const clearing = request.store.clear();
    // This clear is our own, and only a sign-out stops the save
    began = cleared;
    await clearing.catch(() => {});
  }
  await request.onTracks?.(tracks);
  // A failed save only costs another download next time
  await request.store.write(text).catch(() => {});
  // Signed out while it saved, so what was just written goes too
  if (began !== cleared) {
    await request.store.clear().catch(() => {});
    return { ok: true, content };
  }
  parsed.set(request.store, content);
  return { ok: true, content };
}
