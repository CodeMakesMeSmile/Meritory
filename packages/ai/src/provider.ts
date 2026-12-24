export interface FeedbackRequest {
  /** Idempotency key for the job that asked for feedback */
  requestId: string;
  promptVersion: string;
  rubricVersion: string;
  submission: string;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  /** Web searches the call ran, billed on top of tokens */
  webSearches?: number;
}

export interface FeedbackResult {
  provider: string;
  model: string;
  summary: string;
  strengths: string[];
  gaps: string[];
  usage: Usage;
}

/** A skill the model may pick, by its key */
export interface SkillChoice {
  /** track/chapter/skill */
  key: string;
  name: string;
  track: string;
}

export interface RequirementsRequest {
  /** Idempotency key for the job that asked */
  requestId: string;
  /** Untrusted text the learner pasted */
  posting: string;
  skills: SkillChoice[];
}

/** One thing the posting asks for, as the model read it, before any check */
export interface ReadRequirement {
  quote: string;
  required: boolean;
  /** A skill key, or null when no skill fits */
  skill: string | null;
}

export interface RequirementsResult {
  provider: string;
  model: string;
  requirements: ReadRequirement[];
  usage: Usage;
}

export interface CompanyRequest {
  /** Idempotency key for the job that asked */
  requestId: string;
  company: string;
  /** The company's own site, https, so a common name finds the right company */
  website: string;
}

/** A fact the model stated, with the source it cited, before any check */
export interface FoundFact {
  fact: string;
  /** A short question the fact answers, for its recall card, or null when none was given */
  question: string | null;
  /** Up to 150 characters of the source's own words */
  quote: string;
  url: string;
}

export interface CompanyResult {
  provider: string;
  model: string;
  facts: FoundFact[];
  usage: Usage;
}

/** Every model call goes through this, so providers can be swapped */
export interface AiProvider {
  readonly name: string;
  readonly model: string;
  feedback(request: FeedbackRequest): Promise<FeedbackResult>;
  requirements(request: RequirementsRequest): Promise<RequirementsResult>;
  company(request: CompanyRequest): Promise<CompanyResult>;
}
