import { ID_PATTERN, TEXT_PATTERN } from "@meritory/content";
import Type, { type Static } from "typebox";
import { CheckDate, Nullable, UUID } from "./practice.ts";

/** The longest posting kept, about 3,000 words */
export const MAX_POSTING = 20000;
/** The most requirements one job keeps */
export const MAX_JOB_REQUIREMENTS = 40;
/** The longest requirement, quoted or written by the learner */
export const MAX_REQUIREMENT = 300;

const Text = (maxLength: number) =>
  Type.String({ minLength: 1, maxLength, pattern: TEXT_PATTERN });
const ContentId = Type.String({ pattern: ID_PATTERN, maxLength: 80 });

export const JobStatus = Type.Union([
  /** The posting is with the AI provider */
  Type.Literal("reading"),
  Type.Literal("read_failed"),
  /** Read, and waiting for the learner to check the match */
  Type.Literal("checking"),
  Type.Literal("confirmed"),
]);
export type JobStatus = Static<typeof JobStatus>;

export const CreateJobBody = Type.Object(
  {
    /** Made by the app, so a retried save is stored once */
    id: Type.String({ pattern: UUID }),
    title: Text(120),
    company: Text(120),
    interviewOn: Nullable(CheckDate),
    /** Pasted text, kept as plain text and never shown as HTML */
    posting: Text(MAX_POSTING),
  },
  { additionalProperties: false },
);
export type CreateJobBody = Static<typeof CreateJobBody>;

export const JobSummary = Type.Object({
  id: Type.String(),
  title: Type.String(),
  company: Type.String(),
  interviewOn: Nullable(CheckDate),
  status: JobStatus,
  /** The job that sets the order of new lessons */
  active: Type.Boolean(),
  /** Requirements found or confirmed, and how many match a lesson */
  total: Type.Integer({ minimum: 0 }),
  covered: Type.Integer({ minimum: 0 }),
});
export type JobSummary = Static<typeof JobSummary>;

export const JobsResponse = Type.Object(
  { jobs: Type.Array(JobSummary) },
  { $id: "JobsResponse" },
);
export type JobsResponse = Static<typeof JobsResponse>;

export const JobSkillRef = Type.Object({
  trackId: ContentId,
  chapterId: ContentId,
  skillId: ContentId,
});
export type JobSkillRef = Static<typeof JobSkillRef>;

/** A skill a requirement can match, named for the learner */
export const JobSkillChoice = Type.Object({
  ...JobSkillRef.properties,
  name: Type.String(),
  track: Type.String(),
});
export type JobSkillChoice = Static<typeof JobSkillChoice>;

export const JobRequirement = Type.Object({
  /** Words from the posting, or the learner's own when added is true */
  quote: Type.String(),
  required: Type.Boolean(),
  /** Null when Meritory has no lesson for it */
  skill: Nullable(JobSkillChoice),
  added: Type.Boolean(),
});
export type JobRequirement = Static<typeof JobRequirement>;

export const JobResponse = Type.Object(
  {
    ...JobSummary.properties,
    requirements: Type.Array(JobRequirement),
    /** Every skill a requirement can be changed to */
    choices: Type.Array(JobSkillChoice),
  },
  { $id: "JobResponse" },
);
export type JobResponse = Static<typeof JobResponse>;

export const JobParams = Type.Object({
  id: Type.String({ pattern: UUID }),
});
export type JobParams = Static<typeof JobParams>;

export const ConfirmMatchBody = Type.Object(
  {
    requirements: Type.Array(
      Type.Object(
        {
          quote: Text(MAX_REQUIREMENT),
          required: Type.Boolean(),
          skill: Nullable(JobSkillRef),
        },
        { additionalProperties: false },
      ),
      { maxItems: MAX_JOB_REQUIREMENTS },
    ),
  },
  { additionalProperties: false },
);
export type ConfirmMatchBody = Static<typeof ConfirmMatchBody>;

export const RequestStatus = Type.Union([
  Type.Literal("requested"),
  Type.Literal("planned"),
  Type.Literal("added"),
  Type.Literal("not_planned"),
]);
export type RequestStatus = Static<typeof RequestStatus>;

/** Asks for a skill a line of the job's match isn't covered by */
export const RequestSkillBody = Type.Object(
  { quote: Text(MAX_REQUIREMENT) },
  { additionalProperties: false },
);
export type RequestSkillBody = Static<typeof RequestSkillBody>;

/** A request in the owner's list, which never names a posting, company, or person */
export const SkillRequestSummary = Type.Object({
  id: Type.String(),
  name: Type.String(),
  status: RequestStatus,
  /** The lesson skill it became, once added */
  skill: Nullable(JobSkillChoice),
  postings: Type.Integer({ minimum: 0 }),
  people: Type.Integer({ minimum: 0 }),
  /** The soonest interview still to come among the jobs that asked */
  soonest: Nullable(CheckDate),
});
export type SkillRequestSummary = Static<typeof SkillRequestSummary>;

export const SkillRequestsResponse = Type.Object(
  {
    requests: Type.Array(SkillRequestSummary),
    /** Every lesson skill, for marking a request added */
    choices: Type.Array(JobSkillChoice),
  },
  { $id: "SkillRequestsResponse" },
);
export type SkillRequestsResponse = Static<typeof SkillRequestsResponse>;

export const SkillRequestParams = Type.Object({
  id: Type.String({ pattern: UUID }),
});
export type SkillRequestParams = Static<typeof SkillRequestParams>;

/** Where a request stands. Added needs the lesson skill it became. */
export const SetRequestBody = Type.Object(
  { status: RequestStatus, skill: Nullable(JobSkillRef) },
  { additionalProperties: false },
);
export type SetRequestBody = Static<typeof SetRequestBody>;

export const MergeRequestBody = Type.Object(
  { into: Type.String({ pattern: UUID }) },
  { additionalProperties: false },
);
export type MergeRequestBody = Static<typeof MergeRequestBody>;

export const JobInterviewBody = Type.Object(
  { interviewOn: Nullable(CheckDate) },
  { additionalProperties: false },
);
export type JobInterviewBody = Static<typeof JobInterviewBody>;

export const SkillLevelName = Type.Union([
  Type.Literal("unseen"),
  Type.Literal("learning"),
  Type.Literal("independent"),
  Type.Literal("retained"),
]);

/** A skill the job asks for, in the order the plan teaches it */
export const PlanSkill = Type.Object({
  ...JobSkillChoice.properties,
  level: SkillLevelName,
  /** Requirements in the job that match it */
  asked: Type.Integer({ minimum: 1 }),
  /** At least one of them is required rather than nice to have */
  required: Type.Boolean(),
});
export type PlanSkill = Static<typeof PlanSkill>;

export const PlanResponse = Type.Object(
  {
    job: JobSummary,
    /** Days from the learner's today to the interview, or null with no date */
    daysLeft: Nullable(Type.Integer()),
    /** Skills not yet Independent first, the most asked for at the top */
    learnFirst: Type.Array(PlanSkill),
    /** What the job asks for that no lesson covers, and where any request for it stands */
    notCovered: Type.Array(
      Type.Object({
        quote: Type.String(),
        required: Type.Boolean(),
        request: Nullable(
          Type.Object({
            status: RequestStatus,
            /** The learner's own day it was asked for */
            requestedOn: CheckDate,
          }),
        ),
      }),
    ),
    /** The chapter to start next for this job, once it's the active one */
    next: Nullable(
      Type.Object({
        trackId: Type.String(),
        chapterId: Type.String(),
      }),
    ),
  },
  { $id: "PlanResponse" },
);
export type PlanResponse = Static<typeof PlanResponse>;

/** The longest company fact, found or written by the learner */
export const MAX_FACT = 300;

/** The company's own site, https only, so a common name finds the right company */
export const CompanyLookupBody = Type.Object(
  {
    website: Type.String({
      minLength: 9,
      maxLength: 200,
      pattern: "^https://[^\\s]+$",
    }),
  },
  { additionalProperties: false },
);
export type CompanyLookupBody = Static<typeof CompanyLookupBody>;

export const CompanyFact = Type.Object({
  id: Type.String({ pattern: UUID }),
  fact: Type.String(),
  /** The source's own words, null for the learner's note */
  quote: Nullable(Type.String()),
  url: Nullable(Type.String()),
  fromCompany: Type.Boolean(),
  foundOn: Nullable(CheckDate),
  kept: Type.Boolean(),
  edited: Type.Boolean(),
  mine: Type.Boolean(),
});
export type CompanyFact = Static<typeof CompanyFact>;

export const CompanyResponse = Type.Object(
  {
    company: Type.String(),
    /** none before the first look-up */
    status: Type.Union([
      Type.Literal("none"),
      Type.Literal("looking"),
      Type.Literal("failed"),
      Type.Literal("found"),
    ]),
    website: Nullable(Type.String()),
    facts: Type.Array(CompanyFact),
  },
  { $id: "CompanyResponse" },
);
export type CompanyResponse = Static<typeof CompanyResponse>;

/** Ticks and edits, saved together */
export const SaveFactsBody = Type.Object(
  {
    facts: Type.Array(
      Type.Object(
        {
          id: Type.String({ pattern: UUID }),
          kept: Type.Boolean(),
          fact: Text(MAX_FACT),
        },
        { additionalProperties: false },
      ),
      { maxItems: 40 },
    ),
  },
  { additionalProperties: false },
);
export type SaveFactsBody = Static<typeof SaveFactsBody>;

export const AddNoteBody = Type.Object(
  { fact: Text(MAX_FACT) },
  { additionalProperties: false },
);
export type AddNoteBody = Static<typeof AddNoteBody>;

export const FactParams = Type.Object({
  id: Type.String({ pattern: UUID }),
  factId: Type.String({ pattern: UUID }),
});
export type FactParams = Static<typeof FactParams>;

/** A kept fact as a recall card, before or after it's added */
export const CompanyCard = Type.Object({
  id: Type.String({ pattern: UUID }),
  /** Null until the lookup or the learner gives one */
  question: Nullable(Type.String()),
  answer: Type.String(),
  url: Nullable(Type.String()),
  foundOn: Nullable(CheckDate),
  fromCompany: Type.Boolean(),
  mine: Type.Boolean(),
  added: Type.Boolean(),
});
export type CompanyCard = Static<typeof CompanyCard>;

export const CompanyCardsResponse = Type.Object(
  {
    company: Type.String(),
    interviewOn: Nullable(CheckDate),
    cards: Type.Array(CompanyCard),
  },
  { $id: "CompanyCardsResponse" },
);
export type CompanyCardsResponse = Static<typeof CompanyCardsResponse>;

/** Adds kept facts as cards, or changes cards already added */
export const SaveCardsBody = Type.Object(
  {
    cards: Type.Array(
      Type.Object(
        {
          id: Type.String({ pattern: UUID }),
          question: Text(MAX_FACT),
          answer: Text(MAX_FACT),
        },
        { additionalProperties: false },
      ),
      { minItems: 1, maxItems: 40 },
    ),
  },
  { additionalProperties: false },
);
export type SaveCardsBody = Static<typeof SaveCardsBody>;

/** Error codes the job routes answer with */
export const JOB_ERRORS = {
  aiOff: "ai_off",
  aiNotAllowed: "ai_not_allowed",
  aiCapReached: "ai_cap_reached",
  queueDown: "job_queue_unavailable",
  idReused: "job_id_reused",
  emptyPosting: "job_posting_empty",
  notChecking: "job_not_checking",
  notReadFailed: "job_not_read_failed",
  notConfirmed: "job_not_confirmed",
  unknownSkill: "job_unknown_skill",
  lineCovered: "job_line_covered",
  ownerOnly: "requests_owner_only",
  addedNeedsSkill: "request_added_needs_skill",
  cantMerge: "request_cant_merge",
  badWebsite: "company_bad_website",
  notesFull: "company_notes_full",
  unknownFact: "company_unknown_fact",
  notKept: "company_fact_not_kept",
} as const;
