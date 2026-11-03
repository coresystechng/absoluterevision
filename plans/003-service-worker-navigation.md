# Plan 003: Preserve page-specific documents during service-worker navigation

> Execution record: implemented and reviewed on 2026-10-14 in isolated branch `codex/service-worker-navigation`, commit `7178daf`, including reviewed Plans 001 and 002. Independent mapping tests (26), lint, three typechecks, production build, full browser suite (43 passed, one existing skip) and full unit/UI suite (361 tests) passed. See `plans/README.md` for the worktree and verification record. The specification below is retained; the result has not been merged into the original checkout.
>
> Drift check: `git diff --stat 01595e7..HEAD -- vite.config.ts build/prerender.ts build/site-metadata.ts e2e/production-seo.spec.ts package.json package-lock.json src/sw.ts src/lib/service-worker-routes.ts` and `git status --short`. Compare source excerpts on drift. Plans 001/002 may legitimately change package/docs files; Plan 001 can add a build-analysis plugin and browser graph assertion. Preserve those changes without altering their behavior.

## Status

- Priority: P2
- Effort: M, approximately one day including installed-worker browser tests
- Risk: MED — routing order, query strings, updates and offline behavior
- Depends on: none; can run independently
- Category: perf
- Planned at: commit `01595e7`, 2026-10-14
- Execution baseline: reviewed Plan 002 commit `0e687b6`, including Plan 001. Drift is limited to the planned cache dependency, additive bundle-analysis plugin/public graph assertion and documentation. Preserve them. Worker/renderer/metadata source still matches the planned behavior.

## Why this matters

The current generic navigation fallback serves homepage markup for utility routes, even though matching privacy-safe static shells already exist under `/_pages/`. React deliberately discards the mismatched homepage, then renders the utility route. Map those URLs to their own shell to preserve initial metadata and avoid the wrong document being displayed before JavaScript. First protect existing canonical pricing precaching, unknown-route 404s and the deliberate omission of private JavaScript from initial download.

**Audit correction:** canonical `/pricing` is already handled correctly by Workbox's precache route. Its default clean-URL lookup tries `pricing.html` before the generic navigation route. Do not present this change as fixing canonical pricing, and do not disable the working precache route to solve utility routing.

## Current state and conventions

Root: `C:/Users/colli/OneDrive/Documents/GitHub/absoluterevision`. React/Vite application, `vite-plugin-pwa` 1.3, Workbox, npm, Playwright using installed Microsoft Edge with desktop/mobile Chromium projects. The default PWA strategy is generated worker. No application-owned worker source currently exists.

- `vite.config.ts:221` configures Workbox navigation, public JS manifest filtering and bounded CacheFirst JS caching.
- `build/site-metadata.ts` emits `/pricing.html`, `/404.html`, utility documents under `/_pages/`, and `/_pages/assignment.html`.
- `build/prerender.ts` statically renders public documents before Workbox hashes them, and follows the public entry's **static** JS dependencies.
- `src/main.tsx:18` hydrates only matching prerendered content; utility mismatches fall back to `createRoot`. Keep this defensive behavior.
- `vercel.json` maps known production URLs to generated documents and leaves API routing alone.

```ts
// vite.config.ts:222–236 (selected actual values)
navigateFallbackDenylist: [/^\/api\//],
navigateFallbackAllowlist: [/^\/$/, /^\/(?:pricing|login|sign-in|sign-up|document-upload|track-assignment|dashboard|client-submissions|settings)\/?$/, /^\/assignments\/[^/]+\/?$/],
cleanupOutdatedCaches: true,
// manifestTransforms excludes 404.html and non-public JavaScript
// runtimeCaching caches /assets/*.js in application-chunks, maximum 64 entries, 30 days
```

```ts
// build/site-metadata.ts:116 onward
for (const pathname of Object.keys(utilityPages)) {
  this.emitFile({ type: "asset", fileName: `_pages${pathname}.html`, source: renderPageHead(index.source, pathname) })
}
this.emitFile({ type: "asset", fileName: "_pages/assignment.html", source: renderPageHead(index.source, "/assignments/private") })
```

Installed Workbox source is authoritative for the corrected behavior: `node_modules/workbox-precaching/utils/generateURLVariations.js` defaults `cleanURLs = true`; its `PrecacheRoute` registers before the generated `NavigationRoute`. `dist/sw.js` includes `pricing.html` and the utility shells. Generated artifacts are evidence of one build, not source to edit.

Browser-test exemplar `e2e/production-seo.spec.ts:101`:

```ts
const context = await browser.newContext({ serviceWorkers: "allow" })
const page = await context.newPage()
await page.goto(productionUrl)
await page.evaluate(() => navigator.serviceWorker.ready)
await page.reload()
await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
// navigate and assert response status and content; always close context in finally
```

Match current metadata functions and `utilityPages` vocabulary. All cached documents are static/generic; never place names, assignment data, query parameters or upload credentials in them. SETUP deliberately allows a generic offline utility fallback today; this is a scoped improvement to that policy, not proof of a canonical pricing defect.

## Commands

| Purpose | Command | Expected result |
| --- | --- | --- |
| Pure route tests (new file under current Vitest glob) | `npx vitest run --project unit src/lib/service-worker-routes.test.ts` | All pass; tests collected |
| App typecheck | `npx tsc -p tsconfig.app.json --noEmit --incremental false` | Exit 0 |
| Config/server checks | `npx tsc -p tsconfig.node.json --noEmit --incremental false` and `npx tsc -p tsconfig.api.json --noEmit --incremental false` | Both exit 0 |
| Build | `npm run build` | Exit 0; public rendering finishes before manifest injection |
| Targeted production browser gate | `npx playwright test e2e/production-seo.spec.ts --project=desktop-chromium` | All pass on built preview |
| Full gates | `npm run lint`, `npm test`, `npm run test:e2e` | All pass, including mobile suite |

Read [Workbox precaching](https://developer.chrome.com/docs/workbox/modules/workbox-precaching) and [Vite PWA injectManifest](https://vite-pwa-org.netlify.app/guide/inject-manifest). Use installed package types to verify option names rather than copying a different version's configuration.

## Scope

Only `vite.config.ts`; new `src/sw.ts`, `src/lib/service-worker-routes.ts`, `src/lib/service-worker-routes.test.ts`; `e2e/production-seo.spec.ts`; `package.json`/`package-lock.json` for explicit Workbox runtime dependencies and the update test's Workbox build dependency; `SETUP.md`; 003 index row. Read `build/*`, `src/lib/site-metadata.ts`, `src/main.tsx` and `vercel.json` as references only. These are outside edit scope unless the plan is revised.

Out of scope: public/private rendering architecture, route-code prefetch, auth/API/SQL, font/image precaching, caching private API responses, changing 404 semantics, generated `dist/` source edits, generic offline success for unknown pages, deployment/CDN headers, changing auto-update behavior. No build artifacts are committed.

## Git workflow

Use `codex/service-worker-navigation` if needed or the dispatcher checkout. No push/merge/deploy/PR without instruction. Eventual commit suggestion: `perf(pwa): serve route-specific utility shells and verify navigation contracts`, with a body stating canonical pricing behavior was preserved. Commit only when instructed.

## Steps

### 1. Protect the current public routing behavior and characterize utility responses

Extend the existing installed-worker production fixture. Inspect **raw navigation Response bodies** before relying on hydrated DOM: public response text must identify the requested prerender marker/title/robots/canonical contract. Utility shells are not prerendered: assert the correct title/noindex/existing canonical contract, an empty root, and absence of homepage content/marker instead. A DOM-only assertion can hide homepage-to-utility replacement. Use a fresh context, install the worker online, reload/wait for control, then navigate online/offline. Reset offline state in `finally` so preview cleanup is possible. Request fixtures use synthetic query values only.

Add passing baseline assertions for `/` and canonical `/pricing`, their canonical/title/prerender content and absence of private chunk precaching. Add a characterization test for `/dashboard`: current raw document has homepage marker/indexing metadata, while the desired response is its existing empty utility shell with noindex. Convert that characterization to the desired assertion after Step 3; do not ship a permanently failing test. Confirm current online unknown URL response remains 404.

**Verify:** build then targeted production tests -> existing tests and public baseline pass; characterization confirms utility fallback mismatch. If canonical pricing already fails for another reason, STOP and diagnose rather than assuming the rejected audit claim was correct.

### 2. Define an explicit, testable navigation-to-document map

Add a pure mapping helper in `src/lib/service-worker-routes.ts`. Accept a URL pathname; never parse/store user data from search. Map `/` -> `index.html`, `/pricing` -> `pricing.html`, known utility paths -> `_pages/<route>.html`, and `/assignments/<one nonempty segment>` -> `_pages/assignment.html`. `/sign-in` is the known login alias; mapping to `_pages/login.html` is appropriate, preserving the existing client route. Normalize one or more trailing slashes for known routes. `/api/*`, unknown paths, extra assignment segments, encoded separators and cross-origin navigations must not match. Do not reuse the metadata module if that drags public pricing/domain data into the worker.

Test canonical/trailing slash, alias, query handling via `new URL(...).pathname`, malformed assignments, `/api`, unknown and asset paths. The worker's match callback additionally verifies `request.mode === 'navigate'` and same origin. Prefer one explicit map with tests rather than widening a generic fallback regex.

**Verify:** pure-route tests and app typecheck -> pass; the helper performs no browser/client/API imports.

### 3. Use an application-owned worker while preserving existing policies

Switch only the PWA strategy to `injectManifest`, with `srcDir: 'src'` and `filename: 'sw.ts'`; the installed plugin derives `sw.js` from that basename. Keep that emitted/registered URL, `registerType: 'autoUpdate'`, manifest/icons and registration settings. Do not use `filename: 'service-worker.ts'`, which would change the URL. Add explicit compatible-major runtime dependencies for `workbox-core`, `workbox-precaching`, `workbox-routing`, `workbox-strategies`, `workbox-expiration` and `workbox-cacheable-response`; current installed version is 7.4.1. Match that major (`npm ls workbox-build`) rather than installing arbitrary latest majors. Add compatible `workbox-build` as an explicit development dependency for the update test's legacy-worker generation.

In the worker, use Workbox `precacheAndRoute(self.__WB_MANIFEST)` first, `cleanupOutdatedCaches`, an explicit `self.skipWaiting()` and `clientsClaim()`. The plugin's generated-worker skip-waiting settings do not automatically insert these into an owned source. Preserve the simple `registerSW.js` registration mechanism and do not add a page reload callback. Provide module-scoped ServiceWorker typing without changing the app's DOM lib configuration. Then register a same-origin, navigation-only route using the mapping helper and `createHandlerBoundToURL(mappedDocument)`. This mapping returns only revisioned static shell documents, never authenticated data. Use precache handlers/cache keys rather than scanning CacheStorage or matching with blanket `ignoreSearch`.

Replicate `application-chunks` CacheFirst with 64 entries, 30-day expiry and only successful same-origin `/assets/*.js` responses. Preserve current cache name so installation does not throw away useful visited chunks. Copy the existing public-script manifest transform under `injectManifest.manifestTransforms`, retaining exclusion of `404.html`, private JavaScript and dynamic dependencies. Match current glob/include assets; do not add media/fonts in this plan. Do not leave an active default generated-worker configuration alongside the custom strategy.

Keep the build metadata plugin's sequential pre-closeBundle rendering before PWA manifest injection. Verify the output and registration graph; do not change renderer ordering speculatively. Unknown navigation and APIs fall through to network. Offline unknown pages may fail normally; they must not become successful homepage responses.

**Verify:** all typechecks and build -> pass; `Test-Path dist/sw.js` -> True. A controlled page's `navigator.serviceWorker.controller.scriptURL` ends with `/sw.js`. Generated manifest still contains `pricing.html` and utility shells, omits `404.html` and private entry scripts, and worker imports/bundles are valid. Targeted production tests -> desired raw utility document/noindex assertion now passes.

### 4. Exercise controlled navigation, offline behavior and update boundaries

Add worker-controlled raw-document tests for canonical pricing, `/pricing/`, harmless query strings, `/dashboard`, `/login`, `/document-upload`, `/track-assignment`, and `/assignments/42`. Named utility documents must preserve their existing static canonical URLs and noindex metadata. The generic assignment document has no canonical and no assignment-specific metadata. Reject the requested full assignment URL and synthetic query values in metadata/content; do not assert absence of the bare digits `42` anywhere in HTML, because unrelated hashed asset filenames can contain them. `/pricing` must retain pricing content/metadata. Online unknown URLs retain genuine 404 status; APIs do not receive HTML from the shell handler. Offline known documents are served from their precache; optional private chunks are not promised on a never-visited offline route.

Assert response bodies independently of JavaScript so successful hydration cannot conceal a wrong initial document. A separate normal-JavaScript controlled-page test must have no browser/hydration errors. Keep existing public chunk exclusions. Do not globally allow workers in unrelated tests that intentionally block them.

Add a separate old-worker -> new-worker transition test at the same `/sw.js` URL and scope. Generate a legacy Workbox worker inside ignored `testInfo.outputPath(...)` with `workbox-build.generateSW`, the original generic navigation policy, public-only manifest filtering and current built static assets. In a dedicated production-preview middleware fixture for this test, initially serve those legacy bytes at `/sw.js`; once the page is controlled, switch that response to the new `dist/sw.js` and call `registration.update()`. Wait for `controllerchange`, assert the new worker takes control and returns mapped utility documents, and assert a document-level sentinel remains and no automatic navigation/reload occurs. Use current asset URLs so the old installation does not depend on stale committed hashes; serve any generated legacy Workbox companion files from the same ignored fixture directory. Do not change SW response bytes for other tests or modify the production output directory. This verifies lifecycle migration rather than only a fresh installation.

**Verify:** full lint/tests and browser gates -> pass. Update SETUP with known-route shell mapping, genuine unknown-page fallback behavior and the first-use private-chunk offline limitation. `git status --short` -> only scoped source/docs/index files; generated outputs ignored.

## Test plan and done criteria

- [x] Pure mapping tests collect and pass all valid/invalid/alias cases.
- [x] Canonical `/pricing` precaching remains correct and the audit does not label it as a fixed defect.
- [x] Raw controlled utility responses use corresponding noindex/generic shells without homepage content or query/user data.
- [x] Known-route trailing slashes/query strings work online and offline.
- [x] Assignment shell is generic and unknown/API URLs never match the application navigation route.
- [x] Online unknown routes still return 404; offline unknown routes are not converted to successful homepages.
- [x] Public hydration has no errors and private JS is still excluded from initial precache.
- [x] Existing chunk expiration/cache identity, manifest, icons and auto-update behavior preserved.
- [x] Registered script URL remains `/sw.js`; an old generated worker upgrades to the new worker with control replacement and no automatic page reload.
- [x] Build completes public rendering before injecting revision hashes; all typechecks/lint/unit/browser checks pass.
- [x] Scope respected and index/docs updated.

## STOP conditions

Stop if existing route shells are missing from the built manifest, injection happens before prerender finishes, or fixing the change requires modifying public metadata/rendering/hosting beyond scope. Stop if browser tooling cannot install/control workers reliably; report that limitation instead of testing only hydrated DOM. Stop if a proposal caches `/api` responses, private assignment data, or a URL-specific HTML copy containing query values. Stop if current update lifecycle differs from the assumed generated-worker behavior; reproduce and preserve it before migration. After two reasonable repairs to a failing gate, report the evidence instead of weakening coverage.

## Maintenance notes

New app routes need both hosting/metadata shell generation and worker mapping coverage. Workbox precache registration order and clean-URL behavior matter; do not infer a fallback's effect without checking earlier routes. Versioned static documents update with builds; visited JS chunks remain bounded. Offline fonts/images, navigation/code prefetch and CDN/browser asset policy are separate follow-ups. A custom worker adds maintenance cost, so reviewers must verify that its small, explicit route table and tests justify the change.
