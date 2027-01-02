# 0005: Toolchain and pinned versions

**Status:** Accepted, 2026-11-04. TypeScript moved from 6.0 to 7.1 on 2026-12-30.

## Decision

| Area | Choice |
|---|---|
| Runtime | Node 26.13 LTS, pinned in `package.json` for Volta and for pnpm (`devEngines.runtime`, so scripts use it even if another Node is installed) |
| Packages | pnpm 12 workspace, pinned with `packageManager` |
| Language | TypeScript 7.1 |
| Server code | Run directly by Node's built-in type stripping, no build step |
| Lint and format | Biome |
| Tests | Vitest |
| Web | Next.js 16, React 19, Tailwind CSS 4 |
| Mobile | Expo SDK 58, Expo Router, React Native 0.88 |
| API | Fastify 5 with TypeBox 1 schemas and generated OpenAPI |
| Database | PostgreSQL 18, Drizzle ORM |
| Scheduling | ts-fsrs 6, fuzz off |
| Local storage | RustFS (S3-compatible) |
| Local email | Mailpit |

## Why

- **TypeScript 7, ahead of Expo.** Type checks across the repo take about half as long as on 6. Expo SDK 58 still asks for 6.0, but its dev server, Android bundle, and config loading work the same on 7. iOS wasn't checked. `expo-doctor` doesn't report the mismatch, because it only reads the phone app's own `package.json` and TypeScript is in the root one.
- **No server build.** Node runs `.ts` files directly as long as they use only erasable syntax (`erasableSyntaxOnly` enforces that). Workspace packages export their source, so the API and worker deploy without a bundler.
- **Biome.** One fast tool for lint and format instead of ESLint plus Prettier.
- **RustFS instead of MinIO.** MinIO was the first choice, but its images are no longer published on Docker Hub. RustFS speaks the same S3 API and runs from one image. Code only talks to S3, so production on AWS S3 is unaffected.
- **ts-fsrs with fuzz off.** The phone and server must compute identical schedules from the same review. `SCHEDULER_VERSION` in `packages/learning` is recorded with each review and bumped when the parameters change.

## Consequences

pnpm holds back releases younger than a day, so a brand-new Expo patch needs a temporary entry in `minimumReleaseAgeExclude`. Dependabot groups Expo packages, but major SDK upgrades are done by hand with `expo install`.

Each new Expo SDK needs the same checks on TypeScript 7, and TypeScript goes back to 6 if one fails. The Next.js editor plugin uses the older TypeScript API, so its hints may not show.
