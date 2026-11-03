# Plan 001: Reuse workspace data and eliminate redundant initial reads

> Execution record: implemented and reviewed on 2026-10-14 in isolated branch `codex/workspace-loading-cache`, commit `85bd88d`. Independent lint, three typechecks, 294 unit/UI tests, production build and 37 browser tests passed (one existing skip). See `plans/README.md` for the worktree and verification record. The steps below preserve the original implementation specification; the result is not merged into the original checkout.
>
> Drift check: run `git diff --stat 01595e7..HEAD -- package.json package-lock.json src/components/ProtectedRoute.tsx src/hooks src/lib/workspace-cache.ts src/components/WorkspaceProvider.tsx src/pages/Dashboard.tsx src/pages/Settings.tsx src/pages/AssignmentView.tsx src/pages/ClientSubmissions.tsx src/test/render.tsx src/App.test.tsx e2e/production-seo.spec.ts SETUP.md`. Also inspect `git status --short` for uncommitted changes. Compare the excerpts below if any scoped source changed. Planned additions should not already exist with unrelated behavior.

## Status

- Priority: P1
- Effort: L, approximately 2–3 days including integration tests
- Risk: MED — cache lifecycle and cross-team invalidation need careful verification
- Depends on: none
- Category: perf
- Planned at: commit `01595e7`, 2026-10-14

## Why this matters

The dashboard loads all accessible assignments while the selected team is unresolved, then loads the selected team and reloads teams already fetched on mount. Route-local state loses data on navigation, and successful mutations wait for another full-list request. A shared private cache should make returning visits immediately usable and avoid redundant request work, while preventing late responses or old account data from appearing under a new identity/team.

## Current state and conventions

Repository root: `C:/Users/colli/OneDrive/Documents/GitHub/absoluterevision`. Commands below run there or in an executor's isolated checkout. Stack: React 18, TypeScript strict mode, React Router 6, Vite 8, Tailwind 4, Neon Auth and direct browser Neon SQL. npm is the package manager. There is no query-cache dependency yet.

Relevant source:

- `src/components/ProtectedRoute.tsx` verifies the session and passes `AuthUser` and sign-out into a page callback. It is lazy imported by `src/App.tsx`.
- `src/hooks/useAssignments.ts` and `src/hooks/useTeams.ts` own fetching, mutation functions and component-local state.
- `src/pages/Dashboard.tsx`, `Settings.tsx` and `AssignmentView.tsx` independently call user provisioning.
- `src/api/users.ts` implements `getOrCreateUser`, including starter assignment/team provisioning and profile preferences. It performs writes; do not repeatedly call it as a normal background read.
- `src/api/assignments.ts` provides `getAll`, `getById` and mutations returning `Assignment | null`; `getAll` with null team means all accessible teams.
- `src/pages/ClientSubmissions.tsx` converts a submission and navigates to its assignment, which must invalidate an already cached dashboard list.

Excerpts to verify against the live source:

```tsx
// src/pages/Dashboard.tsx:168, 185, 191
const [activeTeamId, setActiveTeamId] = useState<number | null>(null)
// useAssignments immediately receives activeTeam?.id ?? null
void getOrCreateUser(user)
  .then((profile) => {
    setFilters(profile.dashboardFilters)
    setActiveTeamId(profile.activeTeamId)
    return reloadTeams()
  })
```

```ts
// src/hooks/useAssignments.ts:47, 74
setAssignments(await assignmentApi.getAll(userId, teamId))
// update action:
const assignment = await assignmentApi.update(userId, id, input, actorName)
await reload()
return assignment
```

```tsx
// src/components/ProtectedRoute.tsx:22 onward
if (session.isPending) return <RoutePending />
if (!session.data) return <Navigate to="/login" replace state={{ from: ... }} />
const authUser: AuthUser = { id: user.id, email: user.email, displayName: user.name ?? null }
// signOut currently awaits authClient.signOut(), then window.location.assign("/")
return <>{children(authUser, signOut)}</>
```

The existing `src/App.tsx:33` error boundary is keyed by pathname and remounts private providers during navigation. Therefore, creating a QueryClient inside a remounted provider will NOT preserve the cache. Keep the client in a private module with an explicit identity lifecycle; do not import that module from the public entry merely to solve this.

Match the repository's named exports, `@/` browser imports, TypeScript domain types, no-semicolon formatting and test conventions. Existing deferred-response regression test exemplar:

```tsx
// src/pages/AssignmentView.test.tsx:82 onward
let resolveOld!: (value: Assignment | null) => void
getById.mockReturnValueOnce(new Promise((done) => { resolveOld = done }))
  .mockResolvedValueOnce({ ...assignment, id: 43, title: "Current assignment" })
// navigate to 43, then resolveOld; the old heading must never replace the current heading
```

SETUP documents direct browser SQL, server-only migrations, separate restricted browser/server roles, and a twelve-function deployment limit. This plan preserves those architectural decisions. It adds in-memory application caching only; it is not an authorization migration.

## Commands

| Purpose | Command | Expected result |
| --- | --- | --- |
| Add selected dependency during implementation | `npm install @tanstack/react-query@5` | Exit 0; only this new direct dependency and its required lock changes |
| Cache unit tests | `npx vitest run --project unit src/lib/workspace-cache.test.ts` | All tests pass; at least one test is collected |
| Hook/provider tests | `npx vitest run --project ui src/hooks/useAssignments.test.tsx src/hooks/useTeams.test.tsx src/components/WorkspaceProvider.test.tsx` | All tests pass |
| Route tests | `npx vitest run --project ui src/App.test.tsx src/pages/Dashboard.test.tsx src/pages/Settings.test.tsx src/pages/AssignmentView.test.tsx src/pages/ClientSubmissions.test.tsx` | All tests pass |
| App typecheck | `npx tsc -p tsconfig.app.json --noEmit --incremental false` | Exit 0, no diagnostics |
| Other typechecks | `npx tsc -p tsconfig.api.json --noEmit --incremental false` and `npx tsc -p tsconfig.node.json --noEmit --incremental false` | Both exit 0 |
| Full gates | `npm run lint`, `npm test`, `npm run test:e2e` | All pass; last command builds and verifies dev/production browser flows |

Use [TanStack Query defaults](https://tanstack.com/query/latest/docs/framework/react/guides/important-defaults) and its query/mutation-response APIs. Explicit freshness and retry settings are necessary; the defaults consider cached queries stale and can refetch on mount/focus. The selected dependency is a design decision for this plan, not something already present in the app.

## Scope

Only modify these files:

- `package.json`, `package-lock.json`.
- Add `src/lib/workspace-cache.ts`, `src/lib/workspace-cache.test.ts`.
- Add `src/components/WorkspaceProvider.tsx`, `src/components/WorkspaceProvider.test.tsx`.
- Add `src/hooks/useWorkspace.ts`, `src/hooks/useAssignment.ts`.
- Modify `src/hooks/useAssignments.ts`, `src/hooks/useTeams.ts`; add their `.test.tsx` files.
- Modify `src/components/ProtectedRoute.tsx`, `src/App.test.tsx`.
- Modify `src/pages/Dashboard.tsx`, `Settings.tsx`, `AssignmentView.tsx`, `ClientSubmissions.tsx` and their existing `.test.tsx` files; create `Settings.test.tsx`.
- Modify `src/test/render.tsx` to offer an explicit fresh workspace test wrapper without changing unrelated tests' default behavior.
- Modify `e2e/production-seo.spec.ts` only to strengthen the private-query/bootstrap dependency exclusion check.
- Modify `e2e/client-submissions.spec.ts` only to mock the newly shared user-provisioning boundary with a synthetic profile; preserve its real inbox/conversion UI assertions and existing auth/HTTP mocks. No live database calls are permitted.
- Add `build/bundle-analysis.ts` and modify `vite.config.ts` only to register its ignored-output module-analysis plugin; preserve PWA/routing behavior.
- Update `SETUP.md` with cache lifetime/invalidation behavior, and the 001 status row in `plans/README.md`.

Out of scope: API SQL and server authorization, schema/migrations, file/activity query caching, public routes/layouts, intent prefetch, persistent/offline private data, service-worker policies, new API functions, animation/form design fixes, global dependency upgrades. Preserve the page components' public `user`/`onSignOut` props so isolated page tests remain practical.

## Git workflow

Use `codex/workspace-loading-cache` if a branch is needed, or the dispatcher-provided isolated checkout. Never reset unrelated changes. No push, PR, merge or deployment is authorized by this plan. A suitable eventual commit is `perf(workspace): reuse scoped queries and reconcile assignment updates`, with a body explaining bootstrap gating, identity cleanup and invalidation tests. Commit only when separately instructed by the operator/dispatcher.

## Steps

### 1. Define the private cache lifecycle and keys

Add the v5 query dependency. In `workspace-cache.ts`, expose a stable client accessor for the **current** identity and a disposal method. Keep at most one active identity/client with a monotonically increasing generation; switching identities disposes/cancels/clears the old client. Expose identity/generation changes through a subscribed React store/state so already mounted providers stop using disposed clients and acquire the current generation. Navigation remounts for the same identity must reuse the current client. Do not clear merely because a page unmounts or StrictMode replays effects. An old client or mutation completion must never be permitted to write into a newer client's cache.

Provide a key factory rooted at `['workspace', userId]`: profile, teams, members(teamId), assignments(teamId), assignment(id). Lists always have an integer team ID; unresolved/null is disabled, never an implicit all-team list. Use profile `staleTime: Infinity`, `gcTime: Infinity`, no automatic focus/reconnect re-provisioning; explicitly update it when preferences change. Use teams/members/list/detail `staleTime: 30_000`, `gcTime: 300_000`, `retry: false`, refetch on mount/focus/reconnect only when stale. No polling. These starting values can be tuned from measurements later.

Write tests for client reuse, identity disposal and key isolation. **Verify:** cache unit-test command plus app typecheck -> pass. `npm ls @tanstack/react-query` -> one v5 direct package.

### 2. Bootstrap once inside the authenticated private graph

Add `WorkspaceProvider`, taking `user: AuthUser`. It uses the stable private client and deduplicated profile query to call `getOrCreateUser` once for a successful identity lifecycle, including StrictMode. Keep a per-user single-flight record for **pending** provisioning promises independently of disposable QueryClients: a new generation for the same user must await an unfinished operation rather than start a second SQL provisioning sequence. Delete this record after settlement; it is not a second persistent profile cache. Client disposal prevents UI/cache publication but cannot undo SQL writes. Expose profile/bootstrap state through `useWorkspace`. Pending or failed bootstrap must not mount pages that run dependent SQL; use `RoutePending` and a retryable, privacy-safe `StatePanel` for the provider's initialization failure. A failed bootstrap can be explicitly retried. Never put `getOrCreateUser` on an automatic retry/focus loop.

Wrap the existing authenticated child callback in `ProtectedRoute` with that provider. On sign-out attempt, first hide/unmount private page consumers and dispose the captured generation before calling the SDK. If sign-out fails and the session remains authenticated, explicitly reacquire/render a new client generation; changing only a module variable is insufficient for mounted consumers. Resolved session loss and a new identity also dispose old state. Session pending alone is not session loss. Register cleanup hooks consistently before conditional returns; avoid hook-order violations. No private queries or client construction before authenticated identity is available.

The in-flight sign-out guard must survive pathname-driven component remounts. Browser back/forward or navigation during a deferred SDK sign-out must not reacquire/re-provision a workspace before the operation settles. Keep the logout lifecycle in the shared subscribed private state or an equivalent scoped lifecycle coordinator; reset it appropriately on rejected/resolved-error sign-out and identity transitions. Test a route remount during pending logout.

Test account A -> pending -> signed out -> B, delayed A requests, same-user route remount and StrictMode. Add rejected-SDK-sign-out coverage asserting a new client is rendered, and deferred bootstrap -> dispose -> same-user reacquire coverage asserting one provisioning call. **Verify:** provider tests and `src/App.test.tsx` -> pass; unauthenticated deep links still retain their safe destination and do not run provisioning.

### 3. Convert teams/assignments hooks and gate dashboard initialization

Use keyed query observers instead of component-owned fetching state, preserving current hook method names. `isLoading` means enabled first load without confirmed data; `isRefreshing` means a background fetch with same-key confirmed data, including an empty array. Do not use `keepPreviousData` or copy A's data as B's placeholder. `reload`/`reloadTeams`/`reloadMembers` remain explicit same-key refetch operations. Legacy SQL cannot necessarily abort transport; query cancellation must still prevent stale UI commits without claiming physical request cancellation.

In Dashboard, consume the provisioned profile; initialize filter drafts once per identity and derive the selected valid team from profile plus team results. Enable assignments only after profile and teams are ready and the selected ID is valid. Remove the per-page `getOrCreateUser(...).then(reloadTeams)` chain. Empty-team and permission behavior remain unchanged. In Settings, initialize editable drafts once; do not overwrite unsaved fields on background team/profile changes. Patch cached profile from successful `updateProfile`, `updateDashboardFilters` and `updateActiveTeamSelection` return values. Handle failure/rollback of the selected-team control without reusing another team's member list.

**Verify:** hook and Dashboard/Settings tests -> pass. A deferred bootstrap test asserts zero `getAll` calls before readiness, then exactly one with the selected integer team ID. Team switching tests resolve A after B and assert only B's records/options are visible.

### 4. Reconcile successful writes without waiting for whole-list reloads

Create typed reconciliation helpers in `workspace-cache.ts`. Before applying a successful assignment result, cancel older reads for affected keys. Use the returned entity to patch existing relevant lists and detail; do not seed an unrequested list with a fabricated partial dataset. On team movement, remove from the old cached team list and add/replace only in already loaded destination lists whose actor is the current identity. Treat null update results as rejected mutations, not success. Mark relevant list/detail queries stale with `refetchType: 'none'` so a later visit/focus can revalidate; do not await or launch a full-list reload merely to finish an acknowledged update/create callback. Failed mutations leave confirmed cache data unchanged. No speculative optimistic changes in this phase.

Cancellation/patch/invalidation targets the destination team and cached lists containing that entity, plus its detail key. Unrelated team lists must remain fresh and must not be needlessly rewritten. Add a test updating an assignment in team A while a cached team B list remains unchanged/fresh.

Deletion needs a different contract: `assignmentApi.remove` currently resolves `undefined` both after deletion and after a no-op without administrator access. Do not interpret resolution alone as confirmation. After it resolves, cancel older affected reads, mark list/detail stale, and perform a fresh scoped `getById(userId, id)` read. A returned entity means deletion was not confirmed: retain/reconcile it and reject the delete action with a privacy-safe retryable error. Null means the entity is no longer accessible; remove it from this identity's cached lists/detail. Use copy that describes removal/unavailability rather than claiming database deletion where access loss could explain null. A failed confirmation read leaves data stale and does not produce a success message. Apply the same strategy to detail deletion. This deliberate extra detail read is not a redundant whole-list refresh; changing the legacy deletion API acknowledgement is outside scope.

Teams/member writes must refresh team/member results and purge affected assignment/detail data where membership/role access may have changed; do not leave a cached admin role active during a known permission change. Team deletion updates/removes profile active-team state from its returned next-team ID and purges that team's keys. Preserve Settings' existing `removeAll(user.id)` behavior across **all teams the actor administers**, not merely the selected team. Cancel/purge assignment lists/details for all confirmed admin teams, including inactive cached teams; preserve confirmed member-only team data. If affected team IDs cannot be established, conservatively invalidate all current-identity assignment queries and revalidate rather than fabricating empty lists or success rows. Submission conversion marks the destination team's cached lists stale; its endpoint returns only the new assignment ID, so do not invent an entity. For an active affected query needing a newly created conversion to appear, refetch/invalidate appropriately, without holding conversion navigation open for the read.

**Verify:** cache/hook and ClientSubmissions tests -> pass. A successful update resolves while an intentionally deferred full-list fetch remains pending; the edited card is correct. A pre-update fetch completing late cannot restore the old entity. A failed mutation does not alter data. A no-op/unauthorized deletion does not remove a still-accessible row or announce success. Bulk-delete tests cover two administered teams and one member-only team. Membership/conversion invalidation tests pass.

### 5. Reuse profile/detail queries on assignment routes

Add `useAssignment(userId, id)` backed by the same scoped client. Remove `getOrCreateUser` from AssignmentView's load chain and use the established context. Preserve malformed-ID redirect, not-found vs error, optional activity error and stale-route protections. Successful workflow/edit/delete operations reconcile the shared list/detail cache so returning to the dashboard uses the confirmed new state. Activity and file panels can keep their existing fetching logic in this plan; do not perform the separate aggregation/API refactor.

Adapt isolated route tests with valid `UserProfile` fixtures and explicit fresh clients. Preserve assertions, rather than mocking the entire new layer away. **Verify:** all listed route tests and app typecheck -> pass. A dashboard -> detail -> dashboard integration test with real hooks/mocked API functions asserts one profile bootstrap and one same-team list read inside the 30-second freshness window.

The existing `e2e/client-submissions.spec.ts` mocks only `/src/lib/auth.ts` plus inbox HTTP requests. Its synthetic authenticated session now enters the shared bootstrap, so add a dev-module response mock for `/src/api/users.ts` exporting a synthetic `getOrCreateUser` profile (and any other imported named exports) before navigation. Preserve the real provider/inbox/conversion page and assertions; do not bypass the new bootstrap or configure live credentials. This test-harness scope addition was reconciled during execution preparation on 14 October 2026.

### 6. Validate loading invariants and record results

Run lint, all three typechecks, full tests and `npm run test:e2e`. Strengthen `e2e/production-seo.spec.ts` with a production-static-import-graph assertion, not only its old chunk-prefix regex. Add a small build-only plugin in `build/bundle-analysis.ts`, registered from `vite.config.ts`, that records every output JS chunk's filename and repository-relative `moduleIds` from Vite's `generateBundle` hook. Write the JSON with an output-directory identity to ignored `node_modules/.cache/absolute-revision-bundle-analysis/modules.json` using Node filesystem APIs; do not emit it into `dist/`, include module source text or print embedded values. Capture only the normal client build; do not analyze/render SSR helper builds or alter PWA ordering.

Name the new browser assertion `public import graph excludes workspace query modules`. Read this metadata and the built public static graph from `getPublicScriptDependencies`. For every reachable static chunk, assert that its actual normalized module IDs exclude `src/components/WorkspaceProvider.tsx`, `src/hooks/useWorkspace.ts`, `src/lib/workspace-cache.ts`, and `node_modules/@tanstack/react-query/` / `node_modules/@tanstack/query-core/`. Assert the metadata matches the current output directory and every graph chunk has an entry, so stale/missing metadata cannot turn into a passing empty check. Keep the existing runtime request/hydration assertion. No analyzer is added to the shipped browser graph, and no extra build runs while preview tests are active. Do not import query/provider/bootstrap modules from `main.tsx` or the public App graph. Record before/after deterministic request counts for bootstrap, same-key return and mutation acknowledgement; do not claim a percentage speedup without timing data.

**Verify:** `npm run build` then `npx playwright test e2e/production-seo.spec.ts --project=desktop-chromium -g "public hydration|public.*graph"` -> existing hydration and new dependency-graph tests collect and pass, proving the new private modules remain outside the public graph. Full gates -> pass; `git status --short` contains only scoped changes. Update SETUP and plan status only after this verification.

## Test plan and done criteria

Use `AssignmentView.test.tsx` deferred promises and `Dashboard.test.tsx` state/error assertions as patterns. Use fresh QueryClients per independent test, real hooks with mocked API boundary functions, and deterministic timers for freshness. No real Neon, Dropbox or email requests.

- [x] Stable client lifecycle/key tests pass and all old-account completions are isolated.
- [x] StrictMode/bootstrap, failed bootstrap retry, rejected sign-out and session-loss tests pass; disposed-generation reacquisition cannot duplicate an unfinished same-user provisioning operation.
- [x] No null-team assignment query during initialization; out-of-order team/member tests pass.
- [x] Same-team return inside 30 seconds does not add a list read.
- [x] Empty cached lists remain usable during background refresh.
- [x] Acknowledged updates patch cache without waiting for an extra full-list request; deletes perform scoped confirmation and do not mislabel a no-op as success.
- [x] Team movement, membership/role changes, all-admin-team bulk deletion and submission conversion invalidate correctly.
- [x] Detail, Dashboard, Settings, App and submission route tests retain their behavior assertions.
- [x] Lint, all typechecks, full tests and browser gate pass; no private cache library/query is loaded by public hydration.
- [x] No private cache persistence, server SQL/security/schema change or out-of-scope edits.
- [x] Index status and verification notes updated.

## STOP conditions

Stop and report if the live code materially differs, an installed v5 API does not support the specified lifecycle semantics, cached data is reachable after identity disposal, or preserving public chunk isolation requires a routing rewrite outside scope. Stop if returning mutation rows lack the metadata needed for safe reconciliation; do not fabricate role/team values. Stop if provisioning must become idempotent/transactional server-side to make bootstrap safe; that requires a separate authorized data-boundary change. After two reasonable attempts at a failing verification gate, report the failure with evidence rather than weakening the test or extending scope.

## Maintenance notes

Pagination will change list keys and reconciliation: add filter/sort/cursor dimensions before caching pages. Future membership changes, invitation enrollment, bulk actions and new assignment writers must call the same invalidation helpers. Profile provisioning is not a read-only freshness query. In-memory caching is not an authorization control; existing database/server access checks remain required. Route-code/data prefetch, persistent workspace shells, files/activity caching and measured timing telemetry remain separate follow-ups.
