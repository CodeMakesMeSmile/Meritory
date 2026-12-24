import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import type { PracticeEmailKind } from "./practice-email-store.ts";

/** Under the public API URL. The token is the last part of the path. */
export const UNSUBSCRIBE_PATH = "/v1/practice-emails/unsubscribe";

// Names this one use of the mail key, so a link's key can't open queued mail
const KEY_INFO = "meritory unsubscribe link v1";
const KEY_BYTES = 32;
const SIGNED =
  /^v1\.(summary|reminder)\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
// Longer than any token we make, so junk is never worth signing
const MAX_TOKEN = 128;

/** The one email a link turns off, and whose */
export interface UnsubscribeTarget {
  userId: string;
  kind: PracticeEmailKind;
}

export interface UnsubscribeLinks {
  /** The address a mail client POSTs to, which works without signing in */
  url(target: UnsubscribeTarget): string;
  /** Who a token is for, or null for anything this server didn't sign */
  read(token: string): UnsubscribeTarget | null;
}

/**
 * A link carries the user id and which email, signed with HMAC-SHA256, and never the address.
 * It doesn't expire, since people unsubscribe from old mail and it can only turn one email off.
 */
export function createUnsubscribeLinks(
  mailKey: Buffer,
  publicApiUrl: string,
): UnsubscribeLinks {
  const key = Buffer.from(
    hkdfSync("sha256", mailKey, Buffer.alloc(0), KEY_INFO, KEY_BYTES),
  );
  const tokenFor = (signed: string) =>
    `${signed}.${createHmac("sha256", key).update(signed).digest("base64url")}`;

  return {
    url({ userId, kind }) {
      const signed = `v1.${kind}.${userId}`;
      if (!SIGNED.test(signed)) throw new Error("Not a user id.");
      return `${publicApiUrl}${UNSUBSCRIBE_PATH}/${tokenFor(signed)}`;
    },
    read(token) {
      if (token.length > MAX_TOKEN) return null;
      const signed = token.slice(0, Math.max(token.lastIndexOf("."), 0));
      const given = Buffer.from(token);
      const expected = Buffer.from(tokenFor(signed));
      // In constant time, and nothing in the token is believed before it matches
      if (given.length !== expected.length) return null;
      if (!timingSafeEqual(given, expected)) return null;
      const match = SIGNED.exec(signed);
      if (!match) return null;
      return {
        kind: match[1] as PracticeEmailKind,
        userId: match[2] as string,
      };
    },
  };
}
