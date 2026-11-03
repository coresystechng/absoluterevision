# Optimization implementation plans

Prepared with the improve advisor skill on 14 October 2026 against commit `01595e7`. All three plans were implemented and reviewed in isolated worktrees, then user-approved for release. On 14 October 2026, `main` fast-forwarded to `7178daf` and was pushed to GitHub; Vercel's Git integration deployed the same commit to production.

Read each plan in full, run its drift check, respect its scope/STOP conditions, and record verification when updating status. Keep plan status changes coordinated if work is delegated; the dispatcher may own this index. No pushing, merging, deployment or live credential/data changes are implied.

## Execution order and status

| Plan | Outcome | Priority | Effort | Dependencies | Status |
| --- | --- | --- | --- | --- | --- |
| [001](001-workspace-loading-and-cache.md) | Deduplicated provisioning, keyed workspace caching, stale-response protection and mutation reconciliation | P1 | L | None | DONE — reviewed `85bd88d`; merged and deployed |
| [002](002-dropbox-token-reuse.md) | Expiring server-only Dropbox token reuse and concurrent-refresh deduplication | P1 | M | None | DONE — reviewed `0e687b6`; merged and deployed |
| [003](003-service-worker-navigation.md) | Worker navigation regression tests and route-specific static utility shells | P2 | M | None | DONE — reviewed `7178daf`; merged and deployed |

Status values: TODO, IN PROGRESS, DONE, BLOCKED with reason, REJECTED with rationale. DONE requires the plan's actual verification criteria, not merely a completed edit.

## Ordering and dependencies

Recommended order: 001 -> 002 -> 003. They are logically independent. If implemented concurrently in isolated checkouts, coordinate shared `package.json`/lockfile/SETUP changes and revalidate the combined result. Plans 001 and 003 also share `vite.config.ts` and `e2e/production-seo.spec.ts`; serial execution is preferable so the worker plan preserves the new graph-analysis gate. Plan 001's cache-library dependency and Plan 003's Workbox runtime dependency must both remain explicit; do not overwrite each other's lock changes.

Workspace data prefetch is deferred until 001 establishes identity/team keys and invalidation. Token reuse should precede any upload concurrency/resume project. Schema migration extraction and atomic server mutation APIs are separate tasks; none of these plans removes authorization or runtime migrations. New runtime measurements should determine whether those larger changes are next.

## Audit correction and rejected approaches

- The original canonical `/pricing` service-worker defect is rejected: the earlier audit missed the precache route's default clean-URL lookup and its registration priority. Canonical pricing already resolves to `pricing.html`. Plan 003 protects this behavior and improves documented generic utility-shell fallback. The [audit](optimization-audit.md) has been corrected.
- Do not rewrite the application into Next.js, preload every private route, persist private cached records, parallelize chunks, enlarge upload chunks, or add a distributed token cache during this first phase.
- Do not interpret browser cache retention as authorization; membership changes and sign-out still require explicit invalidation and server/database enforcement.

## Verification baseline

Release verification: local `main` and `origin/main` both point to `7178dafc74afecc034c9ab10444fee31530880d3`. Production deployment `dpl_L6nuiLkYRpQUETtH4fzadKTXMqFz` is READY, with GitHub Vercel status success. A real Edge smoke test at `https://absoluterevision.vercel.app` passed worker control, four raw route responses (pricing/dashboard/upload/generic assignment), noindex/privacy checks, unknown-page 404 and zero browser errors. The custom domain `absoluterevision.com` did not resolve from this environment. The entries below describe the historical isolated implementation reviews before this authorized release.

Plan 003 execution was approved on 14 October 2026 after a full source diff and test review. The reviewer independently passed 26 pure mapping tests, lint, all three explicit TypeScript checks, the production build/full CI browser suite (43 passed, one existing mobile visual-matrix skip), and the full unit/UI suite (54 files / 361 tests). Controlled raw navigation tests verify utility noindex shells, generic assignment metadata, query/trailing-slash behavior online/offline, true unknown-page behavior, API network bypass and public-only precaching. A generated legacy worker upgrades at `/sw.js` without reloading the controlled page. Canonical pricing was protected as existing correct behavior.

Plan 003 implementation: branch `codex/service-worker-navigation`, commit `7178dafc74afecc034c9ab10444fee31530880d3`, worktree `C:/Users/colli/.codex/worktrees/service-worker-navigation/absoluterevision`. This is the combined reviewed result of Plans 001, 002 and 003. Eight scoped files changed from Plan 002, with explicit compatible Workbox 7.4.1 dependencies. Generated artifacts remained ignored; no merge, push, deployment or live credential/data access occurred. First-use private JavaScript may still require the network offline, as documented in SETUP.

Plan 002 execution was approved on 14 October 2026 after a full source diff and regression-test review. The reviewer independently passed 52 focused Dropbox/upload/retention tests, lint, all three explicit TypeScript checks, and the full suite (53 files / 335 tests). Expiry, concurrent refresh deduplication, delayed database/OAuth races, bounded recovery, promise ownership, reconnect/save failure and matching-token resource 401 behavior use synthetic fixtures with mocked DB/provider calls. Only `server/api/dropbox.ts`, its new test file and additive SETUP documentation changed.

Plan 002 implementation: branch `codex/dropbox-token-reuse`, commit `0e687b61cdfb4ee0103267c2ac7dcf2fdab2bdb2`, worktree `C:/Users/colli/.codex/worktrees/dropbox-token-reuse/absoluterevision`. It starts from reviewed Plan 001 commit `85bd88d`, so this checkout contains both implementations. No merge, push, deployment, live credential/data access, dependency changes or additional API function occurred. Token reuse is limited to each warm function instance; no production latency percentage is claimed.

Plan 001 execution was approved on 14 October 2026 after a full source diff and regression-test review. The reviewer independently passed lint, all three explicit TypeScript checks, 52 Vitest files / 294 tests, and the production build plus full browser suite (37 passed, one existing mobile visual-matrix skip). The browser suite includes actual-module public import-graph exclusion and runtime hydration checks. Dependency inspection confirmed direct/deduped TanStack Query v5.104.2. All committed files stayed within the reconciled scope.

Implementation: branch `codex/workspace-loading-cache`, commit `85bd88dce2eefba24227671ea1e50629c8895be3`, worktree `C:/Users/colli/.codex/worktrees/workspace-loading-cache/absoluterevision`. The original checkout has no application source changes; this result has not been merged, pushed or deployed. Cache behavior and deterministic request-count evidence are recorded in that worktree's `SETUP.md`. No production timing improvement is claimed.

At the source audit, ESLint, three non-writing TypeScript checks and 47 Vitest files / 264 tests passed. No production performance scores, authenticated browser traces or live database/provider timings were collected. The planning follow-up changed only files under `plans/`; no build, install, application edit, deployment or repeated full test run was needed for those Markdown changes.

Each implementation plan specifies focused regression tests plus repository-wide gates. Speed claims require before/after measurements; request-count assertions provide a deterministic first check. Suggested work can be handed to a separate executor without the chat history.

All three plans received independent cold-read reviews against the relevant source. The plans were tightened for mounted cache disposal, provisioning single-flight across generations, unacknowledged legacy deletion behavior, all-admin-team invalidation, delayed Dropbox connection reads, expiry overflow/elapsed lifetime, worker filename/metadata contracts and existing-worker upgrades. Markdown code fences and local plan links were checked. These are planning checks, not evidence that any proposed change has shipped or passed its implementation gates.

## Deferred findings

The [full audit](optimization-audit.md) also covers dirty draft protection, file-panel refresh/deletion/download feedback, progress accessibility/reduced motion, route-code prefetch and loading shapes, schema initialization, detail waterfalls, list/history pagination, uploads, theme/scroll/focus and atomic writes. They are retained as future options and have not been silently bundled into the three accepted plans.
