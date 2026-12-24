import Type, { type Static } from "typebox";
import { ID_PATTERN, Source, TEXT_PATTERN } from "./fact.ts";

/** An https link with no user name, query string, or fragment, so it can't carry tracking */
export const PLAIN_URL_PATTERN = "^https://[^/?#@\\s]+(/[^?#\\s]*)?$";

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
