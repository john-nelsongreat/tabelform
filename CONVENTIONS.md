# CONVENTIONS — CleanSheet (private codename)

Read this file first, before any other action.

## Product guardrails
- Browser-only CSV tool. No backend, database, accounts, paid or AI services, or new dependencies without approval.
- Never execute imported data. No eval/new Function/innerHTML/dangerouslySetInnerHTML. No network calls.
- Cells are strings; missing = "". No type inference. Leading zeros and long IDs must survive.
- No silent transformations. Preview never mutates the working dataset. Original file stays separate.
- Never claim universal formula-injection safety or byte-identical export.

## Architecture
- src/core/ (pure TS: parse, operations, recipes, compatibility, export, safety) has no React imports.
- src/ui/ (React) only calls core. Zod schemas live in src/core/schemas.
- fixtures/ is read-only reference data. docs/BEHAVIOR.md defines behavior; tests assert it.

## Workflow
- One branch per prompt (name given in the prompt). Tag pre-<id> before starting.
- One commit per verified prompt. Never commit to main. Never merge.
- Push rule: after the verification is fully green and the single commit exists, push ONLY the prompt branch with `git push -u origin <branch>`, with GIT_TERMINAL_PROMPT=0 set for that command (so it fails instead of waiting for a login). Never push main. Never push tags. Never force-push. If the push fails, retry once, then stop and report the exact error; no loops. If there is no origin remote, skip the push and report that. Never print a remote URL that contains credentials.
- If verification is red: do not commit and do not push.
- The human merges to main, pushes main and tags, and creates the baseline tags.
- If the branch or partial work exists: inspect, do not recreate or reset. Do only PARTIAL/TODO.
- Never rewrite a DONE file. Respect the prompt's FEATURE FREEZE list.

## Testing honesty
- Never weaken, skip, .only, or delete a test to make it pass. Never update snapshots silently.
- Report real output (counts of passed/failed/skipped). Report every deviation.
- Tests use isolated storage; never touch fixtures/ or docs/ destructively.

## Running
- Stop dev server -> build -> restart. Start in background, record PID, curl for 200, then stop.
- Secrets: none expected. Never print or commit .env values; report presence yes/no only.

## Run-time rules
- No single command may run longer than 25 minutes.
- Never wrap a command in a retry loop: one retry per failed command, then STOP and report the exact command, its duration, and the likely cause.
- A dirty `main` at the start of a prompt means STOP and ask the human.

## Report must include
What was done; how to run/stop; how to revert (git) and push (human); deviations and decisions; files touched;
not verifiable and why; README delta; found-but-not-fixed; questions for planner.

## Verification commands (all must exist as npm scripts after Prompt 0)
- npm run typecheck | lint | test | build | test:e2e
- npm run test:e2e builds the production bundle and serves it with vite preview (strict port 4173) so end-to-end tests never run against the dev server. npm run dev is for development only. A failing e2e test is never accepted as "flaky" without a reproduction attempt (repeat run with traces) and a documented root cause or an explicit planner decision.
- npm run check:scope   (scans src/ for banned patterns: eval, new Function, innerHTML, dangerouslySetInnerHTML, fetch(, XMLHttpRequest, WebSocket, sendBeacon, analytics)
- npm run check:dist    (scans dist/ for .env values, localhost URLs, leftover debug logs)
- npm run dev:check     (starts dev server in background, waits for HTTP 200, stops it; OS-neutral)
- npm run verify        (typecheck, lint, test, build, check:scope, check:dist, dev:check; test:e2e is separate)
- Skipped tests must be 0. Report exact counts.
