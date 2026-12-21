# Verification — How to prove a feature works

> Golden rule: the agent doesn't say "it works," it proves it. Every feature
> ends with executable evidence, not just claims.

## Current state (read this first)

This project has **no unit test suite** (no `*.spec.ts` under `src/`, no test
builder in `angular.json`). Browser tests run with **Playwright Test**
(`@playwright/test`, specs in `e2e/`) — see "Level 4" below; source-level
checks live in `tests/*.test.mjs` and run with
`node --test tests/*.test.mjs`.
`.harness.json`'s `verify_command` is intentionally left **empty** until a
real test framework is added — `init.sh` will skip verification with a
`[WARN]`, not a failure. Until then, "verified" means Level 0 (lint +
format) + Level 1 (build) + Level 3 (manual smoke test) below, not an
automated pass. Don't claim a feature is fully verified on build success
alone — say explicitly that it was build-checked and manually smoke-tested,
not unit-tested.

## Verification Levels

### Level 0 — Lint and format (mandatory)

```bash
pnpm lint          # angular-eslint: TypeScript + Angular template rules
pnpm format:check  # Prettier: must report every file already formatted
```

`pnpm lint` runs angular-eslint over the whole repo: the TypeScript rules
and the Angular template rules (recommended + accessibility), the inline
`template:` blocks of every component included. It must end with **0
errors**. Warnings are allowed, but only the three warn-level rules listed
in `docs/conventions.md` (the two click/keyboard template rules and
`no-explicit-any`) — any other warning is a new debt and has to be fixed
or, if it is legitimate, promoted to a documented warn-level rule.

`pnpm format:check` must report that every file already uses the Prettier
style; run `pnpm format` to fix it. The formatter settings in force are
single quotes, semicolons, `printWidth: 100` and `trailingComma: "all"`.

Both commands are part of the "final check" below: a change is not ready
while `pnpm lint` reports an error or `pnpm format:check` is dirty.

### Level 1 — Build check (mandatory, stands in for unit tests today)

```bash
pnpm run build
```

This runs `ng build --configuration production` with `strict: true` and
`strictTemplates: true` — it catches type errors, template binding errors,
and unused-import issues across the whole app. It does **not** verify
runtime behavior. Run it after every change before calling a feature done.

If a real unit test suite is added later, set `.harness.json`'s
`verify_command` to that command (e.g. `pnpm test`) and update this section
— it then becomes the mandatory Level 1 check instead of `pnpm run build`.

### Level 2 — Integration check (against the real backend)

**Before assuming Level 2/3 aren't possible, run `docker ps`.** The dev stack
is frequently already up on this same host (the same shell an implementer or
reviewer subagent runs in — not a sandboxed environment without docker) —
look for `frontend` (port 80), `backend` (port 3000), `excel-service`,
`postgres`, and `redis` containers. Don't defer a Level 2/3 task with "no
docker compose in this sandbox" without checking first; that was a real
outcome once (feature `flexible_quarter_admin_ui`'s T17, deferred across 5
review rounds on that assumption before someone actually ran `docker ps`).
If a fresh stack is genuinely needed, `docker compose up --build` from the
repo root (`ai-personal/`) brings it up so `/api/...` calls actually resolve
through nginx to the backend:

```bash
docker compose up --build
```

If the stack is already running, skip straight to exercising it. Playwright
is already a devDependency (`scripts/visual-smoke.mjs` uses it for the
mocked Level 4 check below) — for a Level 3 functional smoke, write a
one-off script in the same style that drives a real headless Chromium
against the **real** running stack (no `page.route()` mocking) instead of
doing the smoke by hand. If existing data would be mutated by the test
(e.g. a real academic year a user is actively reviewing), scope the test to
a disposable record created and torn down within the same run — never
mutate real data without the user's explicit go-ahead.

Then hit `http://localhost` and exercise the feature's actual HTTP calls
(Network tab or backend logs) against a real (or seeded) database — not a
mock. For a change confined to one route/component, at minimum confirm the
request/response shape matches the `core/models/index.ts` interfaces it
depends on.

### Level 3 — Manual Smoke Test (recommended before closing a session)

1. `docker compose up --build` (or point `ng serve` at a already-running
   backend if one is up).
2. Log in at `/login` with a real test account.
3. Navigate to the module the change touched (e.g. `/inspectors/absences`,
   `/students/manage`) and confirm: the guard (`moduleGuard`) allows access
   for a role that has the permission and redirects to `/home` for one that
   doesn't; the page loads data from the backend without a console error;
   any mutation (create/edit/delete) shows a `NotificationService` toast and
   is reflected without a manual page reload.

## Level 4 — Playwright (mandatory for any feature that touches a template)

```bash
pnpm e2e:build          # ng build + mocked specs at 1440x900 and @responsive specs at 1024x768
pnpm e2e                # same, reusing the existing dist/ (run pnpm build after your last change)
pnpm e2e:live           # real backend via docker compose (skips itself if :3000 is down)
npx playwright test e2e/mocked/<feature>.spec.ts   # just one file
```

Layout:

- `e2e/mocked/<feature>.spec.ts` — one spec per UI feature. Import `test`/`expect`
  from `../support/fixtures`. Every `/api/*` call is mocked: shared defaults in
  `e2e/support/data.ts` (auth, years, quarters, courses, permissions), feature data
  with `api.on(method, path|regex, body)` inside the spec. `loginAs({...})` seeds the
  session for any role/module set (use it to test `moduleGuard` both ways).
- `e2e/live/<feature>.spec.ts` — optional, against the real stack. Import from
  `../support/live`. Disposable records only, deleted at the end.
- `e2e/mocked/shell.spec.ts` and `e2e/live/login.spec.ts` are the reference specs.

The fixtures **fail the test** on any `/api` call without a mock and on any
`console.error`/uncaught page error — mock the endpoint or tolerate it explicitly
(`api.allowUnhandled(/re/)`, `consoleErrors.allow(/re/)`) with a comment saying why.

Evidence: every test writes a screenshot to `test-results/<test>/test-finished-1.png`
(and `trace.zip` on failure). The **implementer must open the PNGs with Read**
before reporting ready, and quote the `pnpm e2e` summary line in `--verification`.
The **reviewer re-runs `pnpm e2e`** and opens the screenshots; a reviewer who hasn't
looked at them hasn't finished. Tag a test `@responsive` when the layout must hold
at tablet width.

Write assertions about what the user sees (`getByRole`, `getByText`, URL,
toast text) — not CSS classes or DOM structure.

### Legacy — `scripts/visual-smoke.mjs`

Superseded by the above for new features. Kept only so past features' evidence can
still be re-shot; don't add new `FEATURE === ...` branches to it.

For any change that touches rendered HTML (layout, spacing, colors,
typography, hover/focus states), run the automated visual smoke before
declaring the feature done. The smoke builds the production bundle, serves
it locally, opens a headless Chromium against the relevant page, mocks the
backend with fixture data via route interception, captures a screenshot +
DOM/computed-style report, and exits — the implementer and reviewer both
attach the artifacts to their session logs.

```bash
pnpm run build                                     # one-time per pass
VISUAL_FEATURE=<feature-slug> node scripts/visual-smoke.mjs
# → progress/visual_<feature-slug>.png   (screenshot)
# → progress/visual_<feature-slug>.json   (DOM + computed-style report)
```

The smoke is intentionally **mock-only**: it covers visual / layout
correctness against fake data, not functional correctness against the real
backend. Functional coverage stays in Level 3 (manual smoke against
`docker compose up`) — Level 4 exists so that "does it look right" doesn't
have to wait for a full backend round-trip on every iteration.

When to run it:

- **Implementer**: after the code change, before declaring done. Compare the
  screenshot against the visual direction in `design.md`; if the layout
  reads wrong, fix and re-shoot — don't hand off a screenshot you haven't
  eyeballed yourself.
- **Reviewer**: as part of the review pass, attach the screenshot to
  `progress/review_<feature>.md` and cross-check it against the spec's
  visual direction. A reviewer who hasn't opened the screenshot hasn't
  finished.
- **Leader (orchestrator)**: between passes, when the user reports a visual
  defect. Re-shoot before deciding whether the implementer needs another
  pass — sometimes the issue is already fixed and the user is looking at a
  stale image.

When NOT to run it:

- Backend-only or service-only changes that don't touch a component
  template.
- Spec / docs / `progress/` / harness-internal changes.
- T17-style end-to-end checks — those still go through Level 3 against
  `docker compose up`. Level 4 is a layout check, not a functional one.

Fixtures (mock data) live inside `scripts/visual-smoke.mjs` and currently
cover: `api/academic-years`, `api/quarters`, `api/users`, `api/roles`,
`api/courses`, `api/institutions`, `api/auth/login`, `api/auth/me`. When
adding a new feature that introduces a new endpoint, extend the `mockApi`
function in the same file — don't let the smoke fall back to an empty
`{}` for a new endpoint without thinking about it.

## Before running the full checks

The full unit run, the build and Playwright each print hundreds of lines. Keep that output out of your
context and run each full check **once**, at the end, after these steps:

1. **Find the existing tests that pin what you are changing.** Before editing a template, a selector, a
   visible text or a `data-testid`, search the tests for it instead of reading the spec files whole
   (`e2e/mocked/dashboard.spec.ts` alone is over 100 kB):
   ```bash
   /bin/grep -rln "<selector|visible text|data-testid>" tests/ e2e/
   /bin/grep -n "<selector|visible text>" e2e/mocked/<feature>.spec.ts | head -20
   ```
   Adapt those tests in the same change (stricter, never looser), then run them on their own first.
2. **Run the files you touched on their own** before the full checks:
   ```bash
   scripts/harness.sh test tests/<file>.test.mjs [tests/<other>.test.mjs ...]   # one result line; log in progress/test_last.log
   npx playwright test e2e/mocked/<feature>.spec.ts --project=mocked --reporter=line > progress/e2e_last.log 2>&1; echo "rc=$?"
   ```
3. **Never print a full run into your context.** Send it to a file and read only the summary and the
   failing lines:
   ```bash
   node --test --test-reporter=dot tests/*.test.mjs > progress/test_last.log 2>&1; echo "rc=$?"
   /bin/grep -nE "^# (tests|pass|fail)|not ok" progress/test_last.log | head -20
   pnpm build > progress/build_last.log 2>&1; echo "rc=$?"
   /bin/grep -nE "ERROR|<component-or-file-you-touched>" progress/build_last.log | head -20
   npx playwright test --reporter=line > progress/e2e_last.log 2>&1; echo "rc=$?"
   /bin/grep -nE "passed|failed|flaky|✘" progress/e2e_last.log | head -20
   ```
   To answer a later question about a run, grep its log; do not run the command again.
4. **Read large files by parts.** Locate with `grep -n`, then read only that range (`sed -n '<from>,<to>p'`
   or Read with offset/limit). Never read a large component, spec or log whole, and do not re-open a file
   just to check an edit that already succeeded.

## Anti-patterns (do not do)

- "I added the feature, it should work." → missing executable proof (at
  minimum, a passing `pnpm run build` plus a described manual smoke test).
- Claiming "tests pass" when there is no test suite — there isn't one yet;
  say what was actually checked.
- Mocking the backend response type without ever hitting the real
  `/api/...` endpoint at least once through `docker compose up`.
- Marking a feature `done` when `pnpm run build` fails.

## Final Check Before Closing

```bash
./init.sh        # must end with [OK] Environment ready
pnpm lint        # must end with 0 errors
pnpm format:check # must report every file already formatted
pnpm run build   # must succeed
```

`init.sh`'s verification step will `[WARN]` (not fail) since
`verify_command` is unset — that WARN is expected right now, not a signal to
ignore `pnpm run build` failures. Run `pnpm run build` manually and confirm
it's clean before logging out. If it's red, do not close the session as
`done` — record the blocker and set the feature's status to `blocked`
instead.
