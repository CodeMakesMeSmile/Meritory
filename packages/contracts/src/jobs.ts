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
    /** What the job asks for that no lesson covers */
    notCovered: Type.Array(
      Type.Object({ quote: Type.String(), required: Type.Boolean() }),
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
} as const;
