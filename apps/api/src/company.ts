import { randomUUID } from "node:crypto";
import { fromCompany, httpsHost, MAX_FACTS, SKIPPED_SITES } from "@meritory/ai";
import {
  AddNoteBody,
  COMPANY_TRACK,
  CompanyCardsResponse,
  type CompanyFact,
  CompanyLookupBody,
  CompanyResponse,
  type ErrorResponse,
  FactParams,
  JOB_ERRORS,
  JobParams,
  MAX_FACT,
  SaveCardsBody,
  SaveFactsBody,
} from "@meritory/contracts";
import type {
  AiService,
  AiStatus,
  CompanyStore,
  FoundCompanyFact,
  JobStore,
  RecallStore,
  StoredJob,
  StoredLookup,
} from "@meritory/server";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { CurrentSession } from "./session.ts";

export interface CompanyDependencies {
  jobs: JobStore;
  company: CompanyStore;
  /** Where kept facts go once they're cards */
  recall: Pick<RecallStore, "start">;
  ai?: Pick<AiService, "status" | "requestCompany" | "result" | "forget">;
  now: () => Date;
  today: (userId: string) => Promise<string>;
  limits: { reads: object; writes: object; postings: object };
}

/** A look-up with no answer by then is treated as failed, past the queue's last retry */
export const LOOKUP_TIMEOUT_MS = 30 * 60 * 1000;

type User = CurrentSession["user"];

const NOT_FOUND: ErrorResponse = {
  code: "not_found",
  message: "That job doesn't exist.",
};

const REFUSALS: Record<
  Exclude<AiStatus, "ready">,
  { status: number; body: ErrorResponse }
> = {
  off: {
    status: 403,
    body: {
      code: JOB_ERRORS.aiOff,
      message:
        "AI isn't set up on this server, so companies can't be looked up.",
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
        "This month's AI budget is used up, so nothing was looked up. It resets on the 1st.",
    },
  },
};

const QUEUE_DOWN: ErrorResponse = {
  code: JOB_ERRORS.queueDown,
  message: "The company couldn't be looked up just now. Try again in a minute.",
};

// Control characters become spaces, so stored text always passes the text pattern
const visible = (text: string) =>
  [...text]
    .map((char) => {
      const code = char.charCodeAt(0);
      return code < 32 || code === 127 ? " " : char;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();

/** The company's site as https://host, or null for anything that isn't a public https site */
export function websiteOf(input: string): string | null {
  const host = httpsHost(input.trim());
  if (!host?.includes(".")) return null;
  // An address or a name with no letters isn't a company's site
  if (host.endsWith(".") || /^[\d.]+$/.test(host) || host.startsWith("[")) {
    return null;
  }
  if (
    SKIPPED_SITES.some((site) => host === site || host.endsWith(`.${site}`))
  ) {
    return null;
  }
  return `https://${host}`;
}

/** The reply's facts, checked again, or null for a reply of another shape */
export function factsOf(
  result: unknown,
  website: string,
): FoundCompanyFact[] | null {
  const list = (result as { facts?: unknown } | null)?.facts;
  if (!Array.isArray(list)) return null;
  const facts: FoundCompanyFact[] = [];
  for (const item of list) {
    const { fact, quote, url, question } = (item ?? {}) as Record<
      string,
      unknown
    >;
    if (
      typeof fact !== "string" ||
      typeof quote !== "string" ||
      typeof url !== "string" ||
      (question !== null &&
        question !== undefined &&
        typeof question !== "string")
    ) {
      return null;
    }
    const text = visible(fact).slice(0, MAX_FACT);
    const said = visible(quote).slice(0, 150);
    const host = httpsHost(url);
    // A fact with no source is never shown
    if (!text || !said || !host) continue;
    if (
      SKIPPED_SITES.some((site) => host === site || host.endsWith(`.${site}`))
    ) {
      continue;
    }
    facts.push({
      fact: text,
      question:
        typeof question === "string"
          ? visible(question).slice(0, MAX_FACT) || null
          : null,
      quote: said,
      url,
      fromCompany: fromCompany(url, website),
    });
  }
  return facts.slice(0, MAX_FACTS);
}

function refuse(reply: FastifyReply, status: number, body: ErrorResponse) {
  return reply.code(status).send(body);
}

export async function registerCompanyRoutes(
  scope: FastifyInstance,
  deps: CompanyDependencies,
) {
  const { jobs, company, recall, ai, now, today, limits } = deps;

  /** Copies a finished look-up into the job's facts, or marks it failed */
  async function settle(user: User, job: StoredJob, lookup: StoredLookup) {
    if (lookup.status !== "looking") return;
    const outcome = ai ? await ai.result(user, lookup.requestId) : null;
    let found: FoundCompanyFact[] | null;
    if (outcome?.final) {
      found =
        outcome.outcome === "done"
          ? factsOf(outcome.result, lookup.website)
          : null;
    } else if (
      now().getTime() - lookup.startedAt.getTime() >
      LOOKUP_TIMEOUT_MS
    ) {
      found = null;
    } else {
      return;
    }
    const day = await today(user.id);
    if (await company.settleLookup(job.id, lookup.requestId, found, day)) {
      await ai?.forget(lookup.requestId);
    }
  }

  async function answer(user: User, job: StoredJob): Promise<CompanyResponse> {
    const before = await company.lookup(job.id);
    if (before) await settle(user, job, before);
    const lookup = before ? await company.lookup(job.id) : null;
    const facts: CompanyFact[] = await company.facts(job.id);
    return {
      company: job.company,
      status: lookup?.status ?? "none",
      website: lookup?.website ?? null,
      facts,
    };
  }

  scope.get<{ Params: JobParams }>(
    "/jobs/:id/company",
    {
      schema: {
        summary:
          "What was found about the job's company, with each fact's source. Nothing is used until it's kept.",
        tags: ["jobs"],
        params: JobParams,
        response: { 200: CompanyResponse },
      },
      config: limits.reads,
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      const job = await jobs.get(user.id, request.params.id);
      if (!job) return refuse(reply, 404, NOT_FOUND);
      return answer(user, job);
    },
  );

  scope.post<{ Params: JobParams; Body: CompanyLookupBody }>(
    "/jobs/:id/company",
    {
      bodyLimit: 1024,
      schema: {
        summary:
          "Look up the job's company, starting from its own website. Up to 5 searches, within the month's AI budget.",
        tags: ["jobs"],
        params: JobParams,
        body: CompanyLookupBody,
        response: { 202: CompanyResponse },
      },
      config: limits.postings,
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      const job = await jobs.get(user.id, request.params.id);
      if (!job) return refuse(reply, 404, NOT_FOUND);
      const website = websiteOf(request.body.website);
      if (!website) {
        return refuse(reply, 422, {
          code: JOB_ERRORS.badWebsite,
          message:
            "Use the company's own website, starting with https://, like https://example.com.",
        });
      }
      const status = ai ? await ai.status(user) : "off";
      if (!ai || status !== "ready") {
        const refused = REFUSALS[status === "ready" ? "off" : status];
        return refuse(reply, refused.status, refused.body);
      }
      const earlier = await company.lookup(job.id);
      const requestId = randomUUID();
      // Queued before it's stored, so a refusal leaves the earlier look-up as it was
      try {
        const sent = await ai.requestCompany(user, {
          requestId,
          company: job.company,
          website,
        });
        if (sent.status !== "ready") {
          const refused = REFUSALS[sent.status];
          return refuse(reply, refused.status, refused.body);
        }
      } catch {
        return refuse(reply, 503, QUEUE_DOWN);
      }
      await company.startLookup(user.id, job.id, website, requestId, now());
      // The earlier look-up's reply is no longer wanted
      if (earlier?.status === "looking") await ai.forget(earlier.requestId);
      return reply.code(202).send(await answer(user, job));
    },
  );

  scope.put<{ Params: JobParams; Body: SaveFactsBody }>(
    "/jobs/:id/company/facts",
    {
      bodyLimit: 32 * 1024,
      schema: {
        summary: "Save which facts you keep, and your edits to them",
        tags: ["jobs"],
        params: JobParams,
        body: SaveFactsBody,
        response: { 200: CompanyResponse },
      },
      config: limits.writes,
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      const job = await jobs.get(user.id, request.params.id);
      if (!job) return refuse(reply, 404, NOT_FOUND);
      const changes = request.body.facts.map((item) => ({
        ...item,
        fact: visible(item.fact),
      }));
      if (changes.some((item) => item.fact === "")) {
        return refuse(reply, 422, {
          code: JOB_ERRORS.unknownFact,
          message: "A fact can't be empty. Drop it instead.",
        });
      }
      if (!(await company.save(user.id, job.id, changes))) {
        return refuse(reply, 422, {
          code: JOB_ERRORS.unknownFact,
          message: "One of those facts isn't on this job any more.",
        });
      }
      return answer(user, job);
    },
  );

  scope.post<{ Params: JobParams; Body: AddNoteBody }>(
    "/jobs/:id/company/notes",
    {
      bodyLimit: 4 * 1024,
      schema: {
        summary: "Add your own note about the company, marked as yours",
        tags: ["jobs"],
        params: JobParams,
        body: AddNoteBody,
        response: { 201: CompanyResponse },
      },
      config: limits.writes,
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      const job = await jobs.get(user.id, request.params.id);
      if (!job) return refuse(reply, 404, NOT_FOUND);
      const fact = visible(request.body.fact);
      if (fact === "") {
        return refuse(reply, 422, {
          code: JOB_ERRORS.unknownFact,
          message: "Write the note first.",
        });
      }
      const added = await company.addNote(user.id, job.id, fact);
      if (added === "not_found") return refuse(reply, 404, NOT_FOUND);
      if (added === "full") {
        return refuse(reply, 409, {
          code: JOB_ERRORS.notesFull,
          message: "This job has 20 notes already. Drop one to add another.",
        });
      }
      return reply.code(201).send(await answer(user, job));
    },
  );

  scope.delete<{ Params: FactParams }>(
    "/jobs/:id/company/facts/:factId",
    {
      schema: {
        summary: "Drop a fact or note",
        tags: ["jobs"],
        params: FactParams,
        response: { 204: { type: "null" } },
      },
      config: limits.writes,
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      const { id, factId } = request.params;
      if (!(await company.drop(user.id, id, factId))) {
        return refuse(reply, 404, {
          code: "not_found",
          message: "That fact doesn't exist.",
        });
      }
      return reply.code(204).send();
    },
  );

  async function cardsOf(job: StoredJob): Promise<CompanyCardsResponse> {
    return {
      company: job.company,
      interviewOn: job.interviewOn,
      cards: await company.cards(job.id),
    };
  }

  scope.get<{ Params: JobParams }>(
    "/jobs/:id/company/cards",
    {
      schema: {
        summary:
          "Kept facts as recall cards, each with its question and whether it's in recall",
        tags: ["jobs"],
        params: JobParams,
        response: { 200: CompanyCardsResponse },
      },
      config: limits.reads,
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      const job = await jobs.get(user.id, request.params.id);
      if (!job) return refuse(reply, 404, NOT_FOUND);
      return cardsOf(job);
    },
  );

  scope.put<{ Params: JobParams; Body: SaveCardsBody }>(
    "/jobs/:id/company/cards",
    {
      bodyLimit: 32 * 1024,
      schema: {
        summary:
          "Add kept facts to recall as cards, or change cards already added. A card keeps its schedule when its words change.",
        tags: ["jobs"],
        params: JobParams,
        body: SaveCardsBody,
        response: { 200: CompanyCardsResponse },
      },
      config: limits.writes,
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      const job = await jobs.get(user.id, request.params.id);
      if (!job) return refuse(reply, 404, NOT_FOUND);
      const changes = request.body.cards.map((card) => ({
        id: card.id,
        question: visible(card.question),
        answer: visible(card.answer),
      }));
      if (changes.some((card) => card.question === "" || card.answer === "")) {
        return refuse(reply, 422, {
          code: "validation_failed",
          message: "A card needs a question and an answer.",
        });
      }
      const added = await company.saveCards(user.id, job.id, changes);
      if (added === "not_found") return refuse(reply, 404, NOT_FOUND);
      if (added === "not_kept") {
        return refuse(reply, 422, {
          code: JOB_ERRORS.notKept,
          message: "Only a kept fact can be a card. Keep it first.",
        });
      }
      // Cards already in recall are skipped, so they keep their schedule
      await recall.start(
        user.id,
        { trackId: COMPANY_TRACK, chapterId: job.id, cards: added },
        now(),
      );
      return cardsOf(job);
    },
  );

  scope.delete<{ Params: FactParams }>(
    "/jobs/:id/company/cards/:factId",
    {
      schema: {
        summary: "Take a card out of recall. The fact stays kept.",
        tags: ["jobs"],
        params: FactParams,
        response: { 204: { type: "null" } },
      },
      config: limits.writes,
    },
    async (request, reply) => {
      const { user } = request.current as CurrentSession;
      const { id, factId } = request.params;
      if (!(await company.removeCard(user.id, id, factId))) {
        return refuse(reply, 404, {
          code: "not_found",
          message: "That card isn't in recall.",
        });
      }
      return reply.code(204).send();
    },
  );
}
