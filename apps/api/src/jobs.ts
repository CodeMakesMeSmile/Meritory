import { randomUUID } from "node:crypto";
import rateLimit from "@fastify/rate-limit";
import {
  checkedRequirements,
  quotedFrom,
  type ReadRequirement,
  type SkillChoice,
} from "@meritory/ai";
import {
  ConfirmMatchBody,
  CreateJobBody,
  type ErrorResponse,
  JOB_ERRORS,
  JobInterviewBody,
  JobParams,
  type JobRequirement,
  JobResponse,
  type JobSkillChoice,
  type JobSummary,
  JobsResponse,
  MergeRequestBody,
  PlanResponse,
  RequestSkillBody,
  SetRequestBody,
  type SkillProgress,
  SkillRequestParams,
  SkillRequestsResponse,
} from "@meritory/contracts";
import { recallDate } from "@meritory/learning";
import type {
  AiService,
  AiStatus,
  CompanyStore,
  JobCounts,
  JobSkill,
  JobStore,
  RecallStore,
  SkillRequestStore,
  StoredJob,
  StoredRequirement,
} from "@meritory/server";
import type { FastifyInstance, FastifyReply } from "fastify";
import { registerCompanyRoutes } from "./company.ts";
import type { ServedChapter } from "./content.ts";
import { daysBetween, planNext, planSkills } from "./plan.ts";
import type { CurrentSession } from "./session.ts";
import type { SkillLevels } from "./skills.ts";

export interface JobDependencies {
  store: JobStore;
  chapters: ServedChapter[];
  /** Unset when the server has no AI queue, which reads as off */
  ai?: Pick<
    AiService,
    "status" | "requestRequirements" | "requestCompany" | "result" | "forget"
  >;
  now: () => Date;
  /** The learner's own calendar day, as YYYY-MM-DD */
  today: (userId: string) => Promise<string>;
  /** The skill map's levels, so the plan and the skill map agree */
  skillLevels: SkillLevels;
  /** Which chapters the learner has started, and their day */
  recall: Pick<RecallStore, "cards" | "settings" | "start">;
  requests: SkillRequestStore;
  /** Unset leaves out the company look-up routes */
  company?: CompanyStore;
  /** Whether an email is the owner's, who alone sees the requests list */
  isOwner?: (email: string) => boolean;
}

/** The chapters the learner has started, as track/chapter */
export async function startedChapters(
  recall: Pick<RecallStore, "cards">,
  userId: string,
): Promise<Set<string>> {
  const cards = await recall.cards(userId);
  return new Set(
    cards.map(({ trackId, chapterId }) => `${trackId}/${chapterId}`),
  );
}

/** The active job's plan, or null with no active job */
export async function activePlan(
  deps: Pick<JobDependencies, "store" | "chapters" | "skillLevels" | "recall">,
  userId: string,
): Promise<{ job: StoredJob; plan: ReturnType<typeof planSkills> } | null> {
  const job = await deps.store.active(userId);
  if (!job) return null;
  return { job, plan: await planFor(deps, userId, job) };
}

async function planFor(
  deps: Pick<JobDependencies, "store" | "chapters" | "skillLevels">,
  userId: string,
  job: StoredJob,
) {
  const match = await deps.store.requirements(job.id);
  const tracks = [
    ...new Set(match.flatMap(({ skill }) => (skill ? [skill.trackId] : []))),
  ];
  const levels = new Map<string, SkillProgress["level"]>();
  for (const trackId of tracks) {
    const { skills } = await deps.skillLevels(userId, trackId);
    for (const skill of skills) {
      levels.set(`${trackId}/${skill.chapterId}/${skill.skillId}`, skill.level);
    }
  }
  return planSkills({ match, choices: skillChoices(deps.chapters), levels });
}

/** Requests each user may make in a minute. Reading a posting costs money, so it's the lowest. */
export const JOB_LIMITS = { reads: 60, writes: 30, postings: 10 } as const;

/** A read with no answer by then is treated as failed, past the queue's last retry */
export const READ_TIMEOUT_MS = 30 * 60 * 1000;

type User = CurrentSession["user"];

const keyOf = ({ trackId, chapterId, skillId }: JobSkill) =>
  `${trackId}/${chapterId}/${skillId}`;

/** Every skill in the lessons, in the bundle's order */
export function skillChoices(chapters: ServedChapter[]): JobSkillChoice[] {
  return chapters.flatMap((chapter) =>
    (chapter.skills ?? []).map((skill) => ({
      trackId: chapter.trackId,
      chapterId: chapter.chapterId,
      skillId: skill.id,
      name: skill.name ?? skill.id,
      track: chapter.trackTitle ?? chapter.trackId,
    })),
  );
}

/** The reply's requirements, or null for a reply of another shape */
function readOf(result: unknown): ReadRequirement[] | null {
  const list = (result as { requirements?: unknown } | null)?.requirements;
  if (!Array.isArray(list)) return null;
  const read: ReadRequirement[] = [];
  for (const item of list) {
    const { quote, required, skill } = (item ?? {}) as Record<string, unknown>;
    if (typeof quote !== "string" || typeof required !== "boolean") {
      return null;
    }
    read.push({
      quote,
      required,
      skill: typeof skill === "string" ? skill : null,
    });
  }
  return read;
}

const AI_REFUSALS: Record<
  Exclude<AiStatus, "ready">,
  { status: number; body: ErrorResponse }
> = {
  off: {
    status: 403,
    body: {
      code: JOB_ERRORS.aiOff,
      message: "AI isn't set up on this server, so postings can't be read.",
    },
  },
  not_allowed: {
    status: 403,
    body: {
      code: JOB_ERRORS.aiNotAllowed,
      message: "Job prep isn't open to your account yet.",
    },
  },
  cap_reached: {
    status: 409,
    body: {
      code: JOB_ERRORS.aiCapReached,
      message:
        "This month's AI budget is used up, so the posting wasn't sent. It resets on the 1st.",
    },
  },
};

const QUEUE_DOWN: ErrorResponse = {
  code: JOB_ERRORS.queueDown,
  message:
    "The posting couldn't be read just now. Your text is still here, so try again in a minute.",
};

const NOT_FOUND: ErrorResponse = {
  code: "not_found",
  message: "That job doesn't exist.",
};

function refuse(reply: FastifyReply, status: number, body: ErrorResponse) {
  return reply.code(status).send(body);
}

const perMinute = (max: number, groupId: string) => ({
  rateLimit: { max, timeWindow: "1 minute", groupId },
});

export async function registerJobRoutes(
  scope: FastifyInstance,
  deps: JobDependencies,
) {
  const { store, chapters, ai, now, today, recall, requests, company } = deps;
  const choices = skillChoices(chapters);
  const byKey = new Map(choices.map((choice) => [keyOf(choice), choice]));
  const offered: SkillChoice[] = choices.map((choice) => ({
    key: keyOf(choice),
    name: choice.name,
    track: choice.track,
  }));

  /** Copies a finished read into the job, or marks it failed, before it's shown */
  async function settle(user: User, job: StoredJob): Promise<StoredJob> {
    if (job.status !== "reading") return job;
    const outcome = ai ? await ai.result(user, job.requestId) : null;
    let found: StoredRequirement[] | null;
    if (outcome?.final) {
      const read = outcome.outcome === "done" ? readOf(outcome.result) : null;
      // Each quote is checked against the posting, and each skill against the lessons
      found = read
        ? checkedRequirements(job.posting, read, new Set(byKey.keys())).map(
            (item) => {
              const choice = item.skill ? byKey.get(item.skill) : undefined;
              return {
                quote: item.quote,
                required: item.required,
                skill: choice
                  ? {
                      trackId: choice.trackId,
                      chapterId: choice.chapterId,
                      skillId: choice.skillId,
                    }
                  : null,
                added: false,
              };
            },
          )
        : null;
    } else if (
      now().getTime() - job.readStartedAt.getTime() >
      READ_TIMEOUT_MS
    ) {
      found = null;
    } else {
      return job;
    }
    if (await store.settleRead(job.id, job.requestId, found)) {
      // The reply holds lines of the posting, which now live only in the job
      await ai?.forget(job.requestId);
    }
    return (await store.get(user.id, job.id)) ?? job;
  }

  /** Queues a read of the posting, and says why when it can't */
  async function queueRead(
    user: User,
    requestId: string,
    posting: string,
  ): Promise<{ status: number; body: ErrorResponse } | null> {
    try {
      const sent = ai
        ? await ai.requestRequirements(user, {
            requestId,
            posting,
            skills: offered,
          })
        : { status: "off" as const };
      return sent.status === "ready" ? null : AI_REFUSALS[sent.status];
    } catch {
      return { status: 503, body: QUEUE_DOWN };
    }
  }

  const summary = (job: StoredJob, counts: JobCounts): JobSummary => ({
    id: job.id,
    title: job.title,
    company: job.company,
    interviewOn: job.interviewOn,
    status: job.status,
    active: job.active,
    ...counts,
  });

  async function full(job: StoredJob): Promise<JobResponse> {
    const stored = await store.requirements(job.id);
    const requirements: JobRequirement[] = stored.map((item) => ({
      quote: item.quote,
      required: item.required,
      skill: item.skill ? (byKey.get(keyOf(item.skill)) ?? null) : null,
      added: item.added,
    }));
    return {
      ...summary(job, {
        total: requirements.length,
        covered: requirements.filter((item) => item.skill !== null).length,
      }),
      requirements,
      choices: job.status === "reading" ? [] : choices,
    };
  }

  await scope.register(rateLimit, {
    global: false,
    // After the session check, so each user has their own count
    hook: "preHandler",
    keyGenerator: (request) => request.user?.id ?? request.ip,
    errorResponseBuilder: (_request, context) => ({
      statusCode: 429,
      message: `Too many requests. Try again in ${context.after}.`,
    }),
  });

  scope.get(
    "/jobs",
    {
      schema: {
        summary: "Your saved jobs, newest first",
        tags: ["jobs"],
        response: { 200: JobsResponse },
      },
      config: perMinute(JOB_LIMITS.reads, "job-reads"),
    },
    async (request) => {
      const { user } = request.current as CurrentSession;
      const listed = await store.list(user.id);
      const jobs = await Promise.all(
        listed.map(async (job) => {
          if (job.status !== "reading") return summary(job, job);
          const after = await settle(user, job);
          if (after.status === "reading") return summary(after, job);
          const { total, covered } = await full(after);
          return summary(after, { total, covered });
        }),
      );
      return {
        jobs,
      } satisfies JobsResponse;
    },
  );

  scope.post<{ Body: CreateJobBody }>(
    "/jobs",
    {
      bodyLimit: 128 * 1024,
      schema: {
        summary:
          "Save a job and send its posting to be read. A retry with the same id is stored once.",
        tags: ["jobs"],
        body: CreateJobBody,
        response: { 201: JobResponse, 200: JobResponse },
      },
      config: perMinute(JOB_LIMITS.postings, "job-postings"),
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      const { id, title, company, interviewOn } = request.body;
      const posting = request.body.posting.trim();
      if (posting === "" || title.trim() === "" || company.trim() === "") {
        return refuse(reply, 422, {
          code: JOB_ERRORS.emptyPosting,
          message: "Add the job title, the company, and the posting text.",
        });
      }

      const existing = await store.get(user.id, id);
      if (existing) return full(await settle(user, existing));

      const status = ai ? await ai.status(user) : "off";
      if (status !== "ready") {
        const { status: code, body } = AI_REFUSALS[status];
        return refuse(reply, code, body);
      }
      const requestId = randomUUID();
      const made = await store.create({
        id,
        userId: user.id,
        title: title.trim(),
        company: company.trim(),
        interviewOn,
        posting,
        requestId,
        at: now(),
      });
      if (made === "taken") {
        return refuse(reply, 422, {
          code: JOB_ERRORS.idReused,
          message: "That job id was already used.",
        });
      }
      const refused = await queueRead(user, requestId, posting);
      if (refused) {
        // Nothing was sent, so the job isn't kept
        await store.remove(user.id, id);
        return refuse(reply, refused.status, refused.body);
      }
      const job = await store.get(user.id, id);
      if (!job) return refuse(reply, 404, NOT_FOUND);
      return reply.code(201).send(await full(job));
    },
  );

  scope.get<{ Params: JobParams }>(
    "/jobs/:id",
    {
      schema: {
        summary:
          "One job with its requirements, and the skills each can match. 404 for anyone else's.",
        tags: ["jobs"],
        params: JobParams,
        response: { 200: JobResponse },
      },
      config: perMinute(JOB_LIMITS.reads, "job-reads"),
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      const job = await store.get(user.id, request.params.id);
      if (!job) return refuse(reply, 404, NOT_FOUND);
      return full(await settle(user, job));
    },
  );

  scope.post<{ Params: JobParams }>(
    "/jobs/:id/read",
    {
      bodyLimit: 1024,
      schema: {
        summary: "Send a posting whose read failed to be read again",
        tags: ["jobs"],
        params: JobParams,
        response: { 200: JobResponse },
      },
      config: perMinute(JOB_LIMITS.postings, "job-postings"),
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      const job = await store.get(user.id, request.params.id);
      if (!job) return refuse(reply, 404, NOT_FOUND);
      if (job.status !== "read_failed") {
        return refuse(reply, 409, {
          code: JOB_ERRORS.notReadFailed,
          message: "That posting is already read, or being read.",
        });
      }
      const status = ai ? await ai.status(user) : "off";
      if (status !== "ready") {
        const { status: code, body } = AI_REFUSALS[status];
        return refuse(reply, code, body);
      }
      const requestId = randomUUID();
      if (!(await store.restartRead(user.id, job.id, requestId, now()))) {
        return refuse(reply, 409, {
          code: JOB_ERRORS.notReadFailed,
          message: "That posting is already read, or being read.",
        });
      }
      const refused = await queueRead(user, requestId, job.posting);
      if (refused) {
        await store.failRead(job.id, requestId);
        return refuse(reply, refused.status, refused.body);
      }
      const after = await store.get(user.id, job.id);
      return after ? full(after) : refuse(reply, 404, NOT_FOUND);
    },
  );

  scope.put<{ Params: JobParams; Body: ConfirmMatchBody }>(
    "/jobs/:id/requirements",
    {
      bodyLimit: 64 * 1024,
      schema: {
        summary:
          "Save the learner's checked match. Nothing is planned from a job until this.",
        tags: ["jobs"],
        params: JobParams,
        body: ConfirmMatchBody,
        response: { 200: JobResponse },
      },
      config: perMinute(JOB_LIMITS.writes, "job-writes"),
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      const found = await store.get(user.id, request.params.id);
      if (!found) return refuse(reply, 404, NOT_FOUND);
      const job = await settle(user, found);
      if (job.status !== "checking" && job.status !== "confirmed") {
        return refuse(reply, 409, {
          code: JOB_ERRORS.notChecking,
          message: "The posting isn't read yet, so there's no match to save.",
        });
      }
      const match: StoredRequirement[] = [];
      for (const item of request.body.requirements) {
        if (item.skill && !byKey.has(keyOf(item.skill))) {
          return refuse(reply, 422, {
            code: JOB_ERRORS.unknownSkill,
            message: "One of those skills isn't in the lessons. Pick another.",
          });
        }
        const quote = item.quote.replace(/\s+/g, " ").trim();
        match.push({
          quote,
          required: item.required,
          skill: item.skill,
          // Only words really in the posting are shown as a quote from it
          added: !quotedFrom(job.posting, quote),
        });
      }
      if (!(await store.confirm(user.id, job.id, match, now()))) {
        return refuse(reply, 404, NOT_FOUND);
      }
      const after = await store.get(user.id, job.id);
      return after ? full(after) : refuse(reply, 404, NOT_FOUND);
    },
  );

  scope.post<{ Params: JobParams }>(
    "/jobs/:id/active",
    {
      bodyLimit: 1024,
      schema: {
        summary:
          "Make a confirmed job the one that sets the order of new lessons",
        tags: ["jobs"],
        params: JobParams,
        response: { 204: { type: "null" } },
      },
      config: perMinute(JOB_LIMITS.writes, "job-writes"),
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      const job = await store.get(user.id, request.params.id);
      if (!job) return refuse(reply, 404, NOT_FOUND);
      if (!(await store.activate(user.id, job.id))) {
        return refuse(reply, 409, {
          code: JOB_ERRORS.notConfirmed,
          message: "Check the match before making this job active.",
        });
      }
      return reply.code(204).send();
    },
  );

  scope.get<{ Params: JobParams }>(
    "/jobs/:id/plan",
    {
      schema: {
        summary:
          "A confirmed job's plan: the skills to learn first, what no lesson covers, and the chapter to start next",
        tags: ["jobs"],
        params: JobParams,
        response: { 200: PlanResponse },
      },
      config: perMinute(JOB_LIMITS.reads, "job-reads"),
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      const job = await store.get(user.id, request.params.id);
      if (!job) return refuse(reply, 404, NOT_FOUND);
      if (job.status !== "confirmed") {
        return refuse(reply, 409, {
          code: JOB_ERRORS.notConfirmed,
          message: "Check the match before seeing the plan.",
        });
      }
      const [plan, day, started, stored, asked, settings] = await Promise.all([
        planFor(deps, user.id, job),
        today(user.id),
        recall.cards(user.id),
        store.requirements(job.id),
        requests.forJob(job.id),
        recall.settings(user.id),
      ]);
      const askedFor = new Map(asked.map((line) => [line.quote, line]));
      const dayOf = (time: Date) =>
        recallDate(time, settings.timeZone, settings.learner.dayStartsAt);
      const startedKeys = new Set(
        started.map(({ trackId, chapterId }) => `${trackId}/${chapterId}`),
      );
      return {
        job: summary(job, {
          total: stored.length,
          covered: stored.filter((item) => item.skill !== null).length,
        }),
        daysLeft: job.interviewOn ? daysBetween(day, job.interviewOn) : null,
        learnFirst: plan.learnFirst,
        notCovered: plan.notCovered.map(({ quote, required }) => {
          const line = askedFor.get(quote);
          return {
            quote,
            required,
            request: line
              ? { status: line.status, requestedOn: dayOf(line.requestedAt) }
              : null,
          };
        }),
        next: job.active
          ? planNext(plan.learnFirst, chapters, startedKeys)
          : null,
      } satisfies PlanResponse;
    },
  );

  scope.put<{ Params: JobParams; Body: JobInterviewBody }>(
    "/jobs/:id/interview",
    {
      bodyLimit: 1024,
      schema: {
        summary:
          "Set or clear a job's interview date. The active job's date is the one recall uses.",
        tags: ["jobs"],
        params: JobParams,
        body: JobInterviewBody,
        response: { 204: { type: "null" } },
      },
      config: perMinute(JOB_LIMITS.writes, "job-writes"),
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      const saved = await store.setInterviewDate(
        user.id,
        request.params.id,
        request.body.interviewOn,
      );
      if (!saved) return refuse(reply, 404, NOT_FOUND);
      return reply.code(204).send();
    },
  );

  scope.post<{ Params: JobParams; Body: RequestSkillBody }>(
    "/jobs/:id/requests",
    {
      bodyLimit: 4096,
      schema: {
        summary:
          "Ask for a skill a line of the job's match isn't covered by. Asking again changes nothing.",
        tags: ["jobs"],
        params: JobParams,
        body: RequestSkillBody,
        response: { 204: { type: "null" } },
      },
      config: perMinute(JOB_LIMITS.writes, "job-writes"),
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      const asked = await requests.request(
        user.id,
        request.params.id,
        request.body.quote,
      );
      if (asked === "not_found") return refuse(reply, 404, NOT_FOUND);
      if (asked === "covered") {
        return refuse(reply, 409, {
          code: JOB_ERRORS.lineCovered,
          message: "A lesson already covers that line.",
        });
      }
      return reply.code(204).send();
    },
  );

  const ownerOnly = (reply: FastifyReply) =>
    refuse(reply, 403, {
      code: JOB_ERRORS.ownerOnly,
      message: "Only the owner can see requested skills.",
    });
  const isOwner = (user: User) => deps.isOwner?.(user.email) ?? false;

  scope.get(
    "/skill-requests",
    {
      schema: {
        summary:
          "Requested skills with how many postings and people asked, for the owner only. Never names a posting, company, or person.",
        tags: ["jobs"],
        response: { 200: SkillRequestsResponse },
      },
      config: perMinute(JOB_LIMITS.reads, "job-reads"),
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      if (!isOwner(user)) return ownerOnly(reply);
      const listed = await requests.list(await today(user.id));
      return {
        requests: listed.map((item) => ({
          ...item,
          skill: item.skill ? (byKey.get(keyOf(item.skill)) ?? null) : null,
        })),
        choices,
      } satisfies SkillRequestsResponse;
    },
  );

  scope.put<{ Params: SkillRequestParams; Body: SetRequestBody }>(
    "/skill-requests/:id",
    {
      bodyLimit: 1024,
      schema: {
        summary:
          "Change where a request stands. Added names the lesson skill, which the lines that asked for it then match.",
        tags: ["jobs"],
        params: SkillRequestParams,
        body: SetRequestBody,
        response: { 204: { type: "null" } },
      },
      config: perMinute(JOB_LIMITS.writes, "job-writes"),
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      if (!isOwner(user)) return ownerOnly(reply);
      const { status, skill } = request.body;
      if ((status === "added") !== (skill !== null)) {
        return refuse(reply, 422, {
          code: JOB_ERRORS.addedNeedsSkill,
          message: "Pick the lesson skill when, and only when, it's added.",
        });
      }
      if (skill && !byKey.has(keyOf(skill))) {
        return refuse(reply, 422, {
          code: JOB_ERRORS.unknownSkill,
          message: "That skill isn't in the lessons.",
        });
      }
      const saved = await requests.setStatus(request.params.id, status, skill);
      if (!saved) return refuse(reply, 404, NOT_FOUND);
      return reply.code(204).send();
    },
  );

  scope.post<{ Params: SkillRequestParams; Body: MergeRequestBody }>(
    "/skill-requests/:id/merge",
    {
      bodyLimit: 1024,
      schema: {
        summary:
          "Fold one request into another that names the same skill, keeping everyone who asked",
        tags: ["jobs"],
        params: SkillRequestParams,
        body: MergeRequestBody,
        response: { 204: { type: "null" } },
      },
      config: perMinute(JOB_LIMITS.writes, "job-writes"),
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      if (!isOwner(user)) return ownerOnly(reply);
      if (request.params.id === request.body.into) {
        return refuse(reply, 409, {
          code: JOB_ERRORS.cantMerge,
          message: "Pick a different request to merge it into.",
        });
      }
      const merged = await requests.merge(request.params.id, request.body.into);
      if (!merged) return refuse(reply, 404, NOT_FOUND);
      return reply.code(204).send();
    },
  );

  scope.delete<{ Params: JobParams }>(
    "/jobs/:id",
    {
      schema: {
        summary: "Delete a job, its posting, and everything made from it",
        tags: ["jobs"],
        params: JobParams,
        response: { 204: { type: "null" } },
      },
      config: perMinute(JOB_LIMITS.writes, "job-writes"),
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      const lookup = await company?.lookup(request.params.id);
      const gone = await store.remove(user.id, request.params.id);
      if (!gone) return refuse(reply, 404, NOT_FOUND);
      // A queued read still holds the posting
      await ai?.forget(gone.requestId);
      if (lookup) await ai?.forget(lookup.requestId);
      // Company cards are kept by their recall key, so they're taken out here
      await company?.removeJobCards(user.id, request.params.id);
      return reply.code(204).send();
    },
  );

  if (company) {
    await registerCompanyRoutes(scope, {
      jobs: store,
      company,
      recall,
      ai,
      now,
      today,
      limits: {
        reads: perMinute(JOB_LIMITS.reads, "job-reads"),
        writes: perMinute(JOB_LIMITS.writes, "job-writes"),
        postings: perMinute(JOB_LIMITS.postings, "job-postings"),
      },
    });
  }
}
