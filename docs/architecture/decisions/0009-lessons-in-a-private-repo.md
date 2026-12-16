# 0009: Lessons in a private repo

**Status:** Accepted, 2026-12-14. Supersedes [0004](0004-split-license.md).

## Decision

Everything in this repo is under the GNU AGPL v3 (`LICENSE`), including a small sample track in `content/sample`. AI code stays in `packages/ai` so its license can change on its own later.

The lessons are all rights reserved and live in a private repo. Staging downloads them as one checked file, with a deploy key that can only read that repo.

## Why

The reasons for the AGPL are the same as in 0004. Open code makes the project easy to show and review, and anyone who runs a modified copy as a public service has to publish their changes.

A license says how published lessons may be used, but it can't stop them being copied. The lessons are where most of the effort and value is, so they aren't published.

The sample track lets the code, its tests, and CI run without the lessons.

## Consequences

CI here checks the code against the sample track. The lessons repo runs its own checks against this repo's code, including the reference solutions in the sandbox.

Git ignores every folder in `content/` except the sample. A hook before each push and a test in CI refuse a commit that adds files there.

Outside pull requests still wait for a contributor agreement, as in 0004.
