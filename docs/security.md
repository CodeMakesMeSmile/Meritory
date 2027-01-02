# Secure coding

Every change follows these rules. CI checks what a tool can catch, a pull request can't merge until those checks pass, and the pull request checklist covers the rest. To report a vulnerability, see [SECURITY.md](../SECURITY.md).

Untrusted data is anything the code didn't create itself: form fields, URL parameters, headers, cookies, rows people wrote, emails, and responses from other services.

## Rules

### 1. Let React escape output

React escapes every value it renders as text or as an attribute. Keep it that way.

- No `dangerouslySetInnerHTML`, `innerHTML`, or `document.write`. If people ever need to write HTML, sanitize it with DOMPurify first.
- No `eval`, `new Function`, or strings passed to `setTimeout` or `setInterval`.
- No `javascript:` URLs. A URL from outside goes into `href` or `src` only after it's checked against the schemes and hosts we allow.
- Build query strings with `URLSearchParams` or `encodeURIComponent`, never by joining strings.
- Don't put untrusted data into `<script>`, `<style>`, inline style strings, or event handler attributes.
- HTML emails are built only with `renderEmail` in `packages/server/src/mail/email-layout.ts`. It HTML-encodes every value and refuses links that aren't http or https.
- A certification's link is checked when the content is built, when the API loads the bundle, and again on the page. It must start with `https://` and have no user name, query string, or fragment. `plainUrlProblem` in `packages/content/src/certification.ts` then parses it the way a browser does, and refuses one that isn't written as the browser reads it, one whose host is an IP address or `localhost`, and one with a semicolon, an equals sign, or an ampersand in its path. That catches a backslash, letters that aren't ASCII, and hidden characters. Its name, its provider, and its link text need a letter or a digit, and can't hold zero width or text direction characters. It opens in a new tab with `rel="noopener noreferrer"` and `referrerpolicy="no-referrer"`, so the provider's site isn't told where the learner came from. Its other fields are plain text.
- Chapter explanations, recall card text, exercise statements, model answers, and rubric level descriptions are checked by `markdownProblems` in `packages/content/src/explanation.ts`. It parses them as CommonMark and refuses raw HTML, plus links and images that don't start with `https://` or `#`.

### 2. Bind every SQL value

- Use Drizzle's query builder, or the `sql` template, which turns each `${value}` into a bound parameter.
- Never use `sql.raw()` or a driver's `unsafe()` with anything from outside. Lint fails on both.
- Table names, column names, and sort order come from a fixed map in code. User input picks a key, never the text.
- Escape `%` and `_` before putting user text into a `like` pattern.
- The app's database account gets only the privileges it needs.

### 3. Validate input where it arrives

- Every API route declares a TypeBox schema for its body, query, and params. Fastify rejects anything that doesn't match.
- Check length, format, and allowed values. Validation is a first filter. It never makes a value safe to join into SQL or HTML.
- Names and other short text refuse control characters. Postgres can't store a null byte, and line breaks could forge email headers.
- Send back only the fields the client needs. Build the response object by hand instead of returning a database row.
- Server-only modules import `server-only`, so they can't end up in browser code.
- A design exercise's checklist stays on the server. `serveContent` in `apps/api/src/content.ts` takes it out of what `/v1/content` sends, then checks what's left against the response schema, which refuses any field it doesn't know. The hash and ETag it sends are made from what's left, and an exercise's hash and version leave the checklist out, so nothing sent shows that a checklist exists or changed.
- Files that untrusted code could write are untrusted input too, such as anything in a code runner box. Open them without following links, only if they're regular files, and read no more than a set size.

### 4. Redirect only to our own pages

- Redirect to fixed paths, or pass a return path through `nextPath` in `apps/web/lib/next-path.ts`.
- Never redirect to a URL taken straight from a request.
- The phone app's return address is built on the server from its trusted scheme, never from the request body.
- The link back to the phone app carries only a one-time code. It lasts 1 minute, is stored hashed, and is traded for the session only with the verifier the app made for that sign-in (PKCE, RFC 7636).

### 5. Protect state changes

- GET never changes anything. An emailed link that confirms or approves something opens a page with a button, and only the button's POST does it, so a mail scanner that opens the link changes nothing.
- Every API route that changes data checks the `Origin` and `Sec-Fetch-Site` headers and rejects other sites.
- Every protected route checks the session on the server. The proxy's cookie check only decides where to send people.
- Check that the signed-in person owns the record they're reading or changing, not only that they're signed in.
- A request someone else's record would answer gets the same 404 as one that doesn't exist.
- Where lessons are for approved accounts, each request is served from one bundle chosen from the signed-in account, so a lesson can't be reached by its address or id. A route that reads content takes it from the request's bundle, never from the server's own copy. See [decision 0010](architecture/decisions/0010-lessons-for-approved-accounts.md).
- Writes the app may retry carry an id the app made, such as a recall review's UUID. The server stores it once, answers a retry the same way, and refuses the id with a different body.
- Recall routes have a per-user rate limit from `@fastify/rate-limit`. It counts in memory, which only works while one API server runs.
- Session cookies stay HttpOnly, SameSite=Lax, and Secure on https.
- A sign-in that has expired is removed within the hour, with the IP address and user agent it held.
- An account that never confirms its email is removed 7 days after it was made, with its name and address. One with a GitHub or Google sign-in, a passkey, an open sign-in, any study, or a saved job posting is never removed this way.
- A passkey answer counts only for our own web address and the one challenge it was asked for, which is taken once and lasts 5 minutes. The device has to say it checked a fingerprint, a face, or the screen lock, and the server refuses an answer that doesn't. The database keeps the public key, never anything that could sign in.
- Adding or deleting a passkey needs a sign-in, or a password typed again, from the last day. An account holds at most 20, can't delete its only way in, and gets an email about each one added or deleted. The limit and the sign-in are checked again once the passkey is saved, under the same lock that deleting one takes. While someone is signed in, a passkey from another account is refused. See [decision 0011](architecture/decisions/0011-passkeys.md).
- Replacing a password from an emailed link, or joining by a confirmed GitHub or Google email, ends every session and removes every passkey when the account had a password, because whoever knew it could have added one. An account without a password keeps its passkeys, and the email says they still work.
- Resetting progress only ever clears the signed-in account, and needs a sign-in, or a password typed again, from the last day. Everyone but the owner also types the words, which the server checks. It clears everything it names or nothing, and an answer given before a reset is never saved after it, because each answer carries the time its card joined recall. The browser and the phone drop their own drafts and waiting answers only once the reset is known to have gone through, and coming back from "Confirm it's you" asks again rather than running it.
- An action waiting on "Confirm it's you" runs only for the account whose page asked. After a passkey, or a trip to GitHub or Google, the page compares accounts and drops the action if they differ.
- Better Auth refuses requests from other sites on its own routes. Its check is set on explicitly, because Better Auth turns it off under tests by default.
- The API passes on only the Better Auth routes our apps use, from a fixed list. A route that a library update adds stays closed until it's added to that list.

### 6. Send security headers

- Web pages: a Content Security Policy with a new nonce on every request, `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and HSTS. Every response also sends `X-Frame-Options: DENY`, for the files the policy doesn't cover.
- API: `nosniff` on every response, and `Cache-Control: no-store` on anything personal. Signed-in routes get `no-store` unless they set their own rule, and only `/v1/content`, which holds no personal data, does: `private, no-cache`, so only the user's own device keeps a copy and checks its ETag first.
- Web pages also send `Permissions-Policy: microphone=(self), camera=()`. Only our own pages can ask for the microphone, for spoken recall answers, and nothing can ask for the camera. The policy's `media-src 'self' blob:` lets a recording play back from the page's own memory. A recording is never stored or sent, and a test proves the recorder makes no request.
- Phone app: the microphone is asked for only when Record is pressed, and the app declares no background recording or playback. A recording is a file in the app's own cache, deleted when it's recorded over, deleted by hand, or the card closes, with tests for each.
- Phone app: an Android backup, to the cloud or to a new phone, holds the app's settings only. Lessons, saved cards and mistakes, held answers, and the sign-in are left out, and a test checks the rules the built app uses.
- Phone app: the week of recall kept for offline use, with the learner's own lines for the mistakes due that week, belongs to one account and is never shown to another. It stops opening once its 7th day ends, which signs the phone out, and signing out removes it with or without a connection. When an approval is taken back, the phone deletes its lessons and that week the next time it loads the lessons. Tests cover each.
- Nothing sends `X-Powered-By`.

### 7. Keep secrets out of code

- Secrets come from the environment and never appear in code, logs, error messages, or tests.
- Only values meant to be public get the `NEXT_PUBLIC_` prefix.
- Logs never include passwords, tokens, or full email links. The API request log writes the path alone, with no query string, and masks the token in a reset path. Both loggers pass errors through `loggedError`, which leaves out the values bound to a failed query. Better Auth logs through the API's logger, never straight to the console.
- Staging keeps its logs for no more than 30 days, set in `infra/staging/journald.conf`.
- Queued emails are sealed with AES-256-GCM under `MAIL_JOB_KEY`. Their logs and stored failures carry codes, never the address, text, or link.
- Only the worker reads `ANTHROPIC_API_KEY`. AI job logs carry the job id, token counts, cost, and a failure name, never the submission or the reply. The learner's text is sent to the model inside `<submission>` tags, and the system prompt says to treat it as text, never as instructions. Any of a prompt's own block tags inside text from outside is rewritten with `&lt;` and `&gt;` first, so the text can't end its block or open another, with tests from `PROMPT_ATTACKS`.
- An AI reply is read after its stop reason is checked, so a reply that was cut off or isn't valid JSON is still recorded with its tokens and cost, and the month's cap counts it.
- AI is open only to the account whose verified email matches `OWNER_EMAIL`, and the API checks that before it queues anything.
- A pasted job posting is untrusted text. It's limited to 20,000 characters with no control characters, sent inside `<posting>` tags with any closing tag in it broken up, and only ever shown as text. The API keeps a quote only when it's really in the posting and a match only when the skill is in the lessons.
- An AI reply that holds lines of a posting is cleared once the job has its copy, when the job is deleted, and when the account is deleted. The spend row stays, so the month's cap still counts it. Deleting a job also removes its queued request, including the copy the queue keeps when a request gives up.

### 8. Prove it with tests

Every change that handles input adds tests for what must fail, not only for what must work:

- Attack strings for each field, taken from `@meritory/security-testing`: SQL, HTML, attribute, URL, `javascript:`, and control character payloads.
- For anything shown on a page, a render test that finds only the escaped form.
- For anything stored, a Postgres test that the value is saved exactly and matches nothing else.
- Requests with no session, someone else's session, and another site's `Origin`.
- Each new header or redirect rule.

### 9. Keep unfixed weaknesses private

The code is public, so how a defense works is public too, and that's fine. Security must not depend on hiding it. What stays private is where a defense is missing.

- A weakness that isn't fixed yet goes in a draft security advisory on GitHub. Discuss it and fix it in the advisory's private fork. If you aren't a maintainer, report it through [SECURITY.md](../SECURITY.md) instead.
- Until the fix ships, don't describe the weakness in a pull request, commit message, issue, code comment, or doc, including the exceptions table below.
- Once the fix ships, publish the advisory. The fix's pull request can link to it from then on.
- The same goes for incidents, and for a check that's turned off with no replacement.

## What CI checks

| Check | What it catches |
|---|---|
| Biome security rules | `dangerouslySetInnerHTML`, `eval` and its lookalikes, `javascript:` URLs, `target="_blank"` without `rel`, writing `document.cookie`, and secrets in code |
| `tools/biome/no-raw-sql.grit` | `sql.raw()` and `unsafe()` |
| `tools/biome/security-rules.test.ts` | Any of the rules above being turned off |
| CodeQL (security-extended) | Untrusted data reaching SQL, HTML, redirects, the file system, or a shell, plus unsafe GitHub Actions workflows |
| Tests | The failing-path tests from rule 8 |
| Sandbox tests (`apps/runner/src/isolate.test.ts`) | Hostile answers getting past the runner's limits inside a real Isolate box |

## Exceptions

An exception needs a `biome-ignore` comment with the reason, a test that shows why it's safe, and the maintainer's sign-off. An exception someone could exploit is a weakness, so it follows rule 9 instead of going here. These are the current ones:

| Where | Why it's safe |
|---|---|
| `apps/web/app/layout.tsx` uses `dangerouslySetInnerHTML` | It writes the theme CSS built from our own design tokens. No outside data reaches it, and a test proves the CSS can't close its style tag. |
| `packages/server/drizzle.config.ts` has a database URL | It's the local Docker database from `docker-compose.yml`. Real environments set `DATABASE_URL`. |
| `packages/contracts/src/me.ts` has the schema name `SignInMethods` | `noSecrets` reads the long name as random text. It's a fixed `$id` that names the schema and holds no secret. |
| `noSecrets` is off in test files and `@meritory/security-testing` | Test data and attack strings look random. Neither ever holds a real secret. |
| `packages/server/src/auth/breached-passwords.ts` hashes a password with SHA-1 (CodeQL alert dismissed) | Have I Been Pwned's range API looks passwords up by SHA-1. Only the first 5 characters leave the server, and the hash is never stored. Stored passwords use Better Auth's scrypt. A test proves only the 5 characters are sent. |

## Sources

- [NIST SP 800-123, Guide to General Server Security](https://doi.org/10.6028/NIST.SP.800-123), section 2.4, Open Design
- [GitHub repository security advisories](https://docs.github.com/en/code-security/security-advisories/working-with-repository-security-advisories/about-repository-security-advisories)
- [OWASP Cross Site Scripting Prevention](https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html)
- [OWASP SQL Injection Prevention](https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html)
- [OWASP Next.js Security](https://cheatsheetseries.owasp.org/cheatsheets/Nextjs_Security_Cheat_Sheet.html)
- [OWASP Unvalidated Redirects and Forwards](https://cheatsheetseries.owasp.org/cheatsheets/Unvalidated_Redirects_and_Forwards_Cheat_Sheet.html)
- [OWASP Cross-Site Request Forgery Prevention](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)
- [OWASP HTTP Headers](https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html)
- [Next.js Content Security Policy guide](https://nextjs.org/docs/app/guides/content-security-policy)
- [Drizzle `sql` operator](https://orm.drizzle.team/docs/sql)
- [React `dangerouslySetInnerHTML`](https://react.dev/reference/react-dom/components/common)
- [Biome rules](https://biomejs.dev/linter/javascript/rules/) and [Biome plugins](https://biomejs.dev/linter/plugins/)
- [GitHub CodeQL](https://docs.github.com/en/code-security/code-scanning/introduction-to-code-scanning/about-code-scanning-with-codeql)
