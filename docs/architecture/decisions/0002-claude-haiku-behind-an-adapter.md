# 0002: Claude Haiku behind a provider adapter

**Status:** Accepted, 2026-11-03

## Decision

Use Anthropic's Claude Haiku 5.5 (`claude-haiku-5-5`) for AI feedback to start. The model ID comes from the `AI_MODEL` setting, never from code. All model calls go through the `AiProvider` interface in `packages/ai`. Locally and in tests the provider is `mock`, which is deterministic and needs no key.

## As built (2026-12-23, MER-243)

- `packages/ai` has an Anthropic adapter on the official SDK (`@anthropic-ai/sdk`, pinned). It asks for JSON that matches a feedback schema and checks the reply's shape before using it.
- Only the worker holds `ANTHROPIC_API_KEY`. The API checks access, then adds a job to the `ai` queue in pg-boss (decision 0007) and never calls the model.
- Only the owner may use AI. The owner is the account whose verified email matches `OWNER_EMAIL`. With none set, AI is off for everyone.
- Every try is written to the `ai_calls` table with its tokens and cost. Once the calendar month's spend reaches `AI_MONTHLY_CAP_USD` ($2 by default), `GET /v1/ai` says `cap_reached` and the worker sends nothing more. The worker runs one AI job at a time, so the cap can be passed by at most one reply.
- Each stop reason is handled. A refusal, a cut-off reply, or a reply that doesn't match the schema isn't retried. A paused turn, a timeout, a dropped connection, a rate limit, or a server error is. A job that already has a used reply is never sent again, and the request id is the job id, so a repeated request isn't queued twice.
- Costs come from Anthropic's list prices for Haiku 5.5 ($0.10 in and $0.50 out per million tokens, more past 100,000 prompt tokens), checked 2026-12-23. Another model needs its prices in settings.

## Why

Haiku is the cheapest current Claude model and good enough for rubric-based feedback at the start. Keeping the model in config means trying a bigger model is a settings change. Keeping the provider behind an interface, in its own package, means the AI code can be licensed or swapped separately from the rest.

Moving to Amazon Bedrock later would keep billing inside AWS. It only needs a new adapter.

## Consequences

Calls are billed by use, so the cost grows with how much feedback people ask for.
