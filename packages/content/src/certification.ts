import Type, { type Static } from "typebox";
import { ID_PATTERN, Source, TEXT_PATTERN } from "./fact.ts";

/** An https link with no user name, query string, or fragment, so it can't carry tracking */
export const PLAIN_URL_PATTERN = "^https://[^/?#@\\s]+(/[^?#\\s]*)?$";

/** What the pattern refuses, in the words the build prints */
export const PLAIN_URL_MESSAGE =
  "must be an https link with no user name, query string, or fragment";

const PLAIN_URL = new RegExp(PLAIN_URL_PATTERN);
const HOST_NAME = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const IPV4 = /^[\d.]+$/;
const TRACKING = /[;=&]/;
// Zero width characters, and the marks that change which way text reads
const HIDDEN = /[\u061C\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/**
 * Why a link can't be shown, or null when it goes where it reads. A browser
 * reads some addresses differently from how they look, so this asks what it
 * would open.
 */
export function plainUrlProblem(url: string): string | null {
  if (url.length > 2048 || !PLAIN_URL.test(url)) return PLAIN_URL_MESSAGE;
  if (!URL.canParse(url)) return "must be an address a browser can read";
  const read = new URL(url);
  // Only the slash after a bare host may be left out
  if (read.href !== url && read.href !== `${url}/`) {
    return `must be written the way a browser reads it, which is ${read.href}`;
  }
  const host = read.hostname;
  if (!HOST_NAME.test(host) || IPV4.test(host) || host.endsWith(".localhost")) {
    return "must go to a named host like www.example.com, not an IP address or localhost";
  }
  if (TRACKING.test(read.pathname)) {
    return "must not have a semicolon, an equals sign, or an ampersand in its path, where tracking codes can go";
  }
  return null;
}

function shownTextProblem(text: string): string | null {
  if (HIDDEN.test(text)) {
    return "must not hold zero width or text direction characters";
  }
  if (!LETTER_OR_DIGIT.test(text)) {
    return "must have at least one letter or digit";
  }
  return null;
}

const Id = Type.String({ pattern: ID_PATTERN, maxLength: 80 });

const Text = (maxLength: number) =>
  Type.String({ minLength: 1, maxLength, pattern: TEXT_PATTERN });

/** Where learners go, and the words they follow to get there */
export const CertificationLink = Type.Object(
  {
    url: Type.String({
      format: "url",
      pattern: PLAIN_URL_PATTERN,
      maxLength: 2048,
    }),
    text: Text(80),
  },
  { additionalProperties: false },
);
export type CertificationLink = Static<typeof CertificationLink>;

/** A free certificate or badge from another provider that a track's skills prepare for */
export const Certification = Type.Object(
  {
    id: Id,
    name: Text(120),
    provider: Text(80),
    link: CertificationLink,
    /** Skills in the same track that must be Independent before it's marked ready */
    skills: Type.Array(Id, { minItems: 1 }),
    time: Text(200),
    /** Left out when the provider's page gives no rule */
    retakes: Type.Optional(Text(200)),
    /** The test can never be taken again once it's submitted */
    oneAttempt: Type.Optional(Type.Boolean()),
    studyToo: Type.Optional(Text(300)),
    sources: Type.Array(Source, { minItems: 1 }),
    /** The day the link and every source were last read */
    checkedOn: Type.String({ format: "date" }),
  },
  { additionalProperties: false },
);
export type Certification = Static<typeof Certification>;

/** A track's certifications, as written in its file */
export const CertificationFile = Type.Array(Certification);
export type CertificationFile = Static<typeof CertificationFile>;

/** A field of a certification, and why it can't be shown as written */
export type CertificationProblem = { field: string; message: string };

/**
 * What the schema can't see: a link that doesn't go where it reads, and a
 * name or link text with nothing to read.
 */
export function certificationProblems({
  name,
  provider,
  link,
}: Pick<Certification, "name" | "provider" | "link">): CertificationProblem[] {
  const checked = [
    { field: "name", message: shownTextProblem(name) },
    { field: "provider", message: shownTextProblem(provider) },
    { field: "link/url", message: plainUrlProblem(link.url) },
    { field: "link/text", message: shownTextProblem(link.text) },
  ];
  return checked.flatMap(({ field, message }) =>
    message === null ? [] : [{ field, message }],
  );
}
