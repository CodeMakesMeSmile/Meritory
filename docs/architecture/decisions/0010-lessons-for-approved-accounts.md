# 0010: Lessons for approved accounts

**Status:** Accepted, 2026-12-23

## Decision

Where `LESSONS_FOR=approved` is set, only two kinds of account get the lessons: the owner (`OWNER_EMAIL`), and any account whose email address the owner has approved in Settings. Every other account gets the sample track.

The API loads two bundles, the lessons and the sample. Each request is served from one of them, chosen from the signed-in account when the request arrives. Content, recall, practice, code runs, mistakes, the skill map, Progress, and Today all read the chosen bundle. Job prep is refused for an account without the lessons, since it's built from them.

Unset, `LESSONS_FOR` is `everyone`, and every account gets the one bundle.

## Why

Sign-up is open, and the lessons are the part of the project that isn't published (decision 0009). Without this, any new account could download all of them in one request.

Serving a whole request from one bundle means a route can't leak a lesson by its address or id. An account that isn't approved is in the same position as a copy of the app with no lessons installed, which the code already handles. A check on each route would have to be remembered for every new route.

Approval is by email address because it needs no invite links that could be passed on or expire, and the owner never needs a list of everyone who signed up. An address can be approved before it signs up. Sign-in already requires a verified email, and the check for the lessons asks for one again, so an approval never counts for an address its account hasn't confirmed.

## Consequences

Approval is read from the database on every signed-in request, so approving an address shows the lessons on that account's next request, with no new sign-in.

Taking approval back deletes nothing. The account's saved recall and practice stay, the lessons stop being served, and approving again brings everything back. The phone replaces its copy of the lessons the next time it loads content, because the sample bundle has a different hash. It deletes the old copy first, and any week of recall saved for offline use that leans on a track the account no longer gets. A phone that never connects again stops opening both 7 days after its last sync.

Deleting an account removes its address from the approved list.

`pnpm content:build` writes the sample track to `packages/content/dist/sample.json` beside the main bundle, and the API image carries both.

A new route that reads content has to take it from the request's bundle. The route modules take their content this way, so a route added to one of them gets it right by default.
