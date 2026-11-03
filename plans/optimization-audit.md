# Performance and experience audit

Audited 13 October 2026 against commit `01595e7`. This is an advisory report, not an implementation plan. Application source was not changed.

Correction, 14 October 2026: the original finding that canonical `/pricing` receives homepage HTML was incorrect. Workbox registers its precache route first; its default `cleanURLs` handling maps `/pricing` to the precached `pricing.html`. The generic navigation fallback applies only after that route fails to match. Utility URLs such as `/dashboard` still map to the generic homepage shell because their precached documents live under `/_pages/`. Finding 4 below has been narrowed accordingly. The accepted first phase is described in `plans/README.md`.

The biggest opportunities are reducing repeated workspace requests, shortening serial database/provider operations, and preserving usable UI while work completes. The public website already has an effective loading foundation. Priorities below describe code-supported opportunities; they do not claim measured production latency savings.

## Scope and existing strengths

Reviewed the active React/TypeScript routes, shared components, styles, hooks and browser API clients; Vite rendering and PWA configuration; Vercel routing; Neon database initialization and assignment queries; Dropbox/file and submission flows; package scripts and relevant tests. Three read-only audit agents covered data performance, loading/assets, and motion/UX; findings were checked against the source before inclusion.

The stack is React 18, React Router 6, Vite 8, Tailwind 4, Radix, Neon Auth/PostgreSQL, Vercel functions and Dropbox. Next.js-specific caching and rendering APIs do not apply to this application.

Preserve these existing optimizations:

- Homepage, pricing and 404 content are statically rendered and hydrated (`build/prerender.ts:16`, `src/main.tsx:18`).
- Workspace/auth/utility pages are lazy-loaded (`src/App.tsx:13`). The service worker intentionally excludes private JavaScript from initial precaching (`vite.config.ts:227`).
- Landing images use responsive WebP, explicit dimensions, a high-priority hero and lazy below-fold images (`src/pages/Landing.tsx:161`). The hero variants are approximately 12.7, 35.0 and 61.4 KB on disk.
- Fonts are local WOFF2, with `font-display: swap` and an Inter preload (`src/styles/globals.css:4`, `index.html:16`). Inter and Playfair are approximately 48.3 and 38.4 KB on disk.
- Client submissions already use cursor pagination and request-version guards (`server/api/client-submissions.ts:270`, `src/pages/ClientSubmissions.tsx:35`).
- Submission-count polling already skips hidden tabs, prevents overlap and aborts on cleanup (`src/hooks/useNewSubmissionsCount.ts:7`).
- Public uploads are bounded to three files and already upload files concurrently. Chunks remain sequential to preserve offsets. The 3 MB chunk size is a documented serverless constraint, not a performance mistake.
- Motion is restrained: no active custom animation loops or broad page/list entrance choreography. Tailwind 4 gates hover behavior; the FAQ explicitly supports reduced motion.

## Establish the measurement baseline

There is useful UI, API and SQL coverage, but no active real-user Web Vitals instrumentation, request timing instrumentation, bundle budget, or performance regression gate was found in the inspected source. Existing browser tests verify behavior, hydration and chunk exclusions; they do not establish a speed baseline (`src/main.tsx:1`, `package.json:6`, `e2e/production-seo.spec.ts:66`).

Record cold and warm visits to `/`, `/pricing`, `/document-upload`, `/dashboard`, and `/assignments/:id`. Separate first visits, installed-service-worker visits, and in-app navigation. Measure request counts, transferred/compressed JavaScript, long tasks, route-to-content time, mutation-to-confirmation time, and upload throughput. Use realistic small and large workspaces and a mobile CPU/network profile.

For field measurements, target p75 LCP <= 2.5 seconds, INP <= 200 ms, and CLS <= 0.1, segmented by mobile/desktop. These are [Google's Core Web Vitals thresholds](https://web.dev/articles/vitals), not observed scores for this project. Lighthouse cannot establish field INP; exercise real interactions and collect field data. Strip query strings, assignment identifiers and client information from telemetry.

Existing `dist/` artifacts were inspected without rebuilding. They provide a useful structural snapshot, not proof of the current production deployment. Largest raw JavaScript files were approximately 392 KB for auth, 206 KB for the shared teams chunk and 183 KB for utilities. Route splitting keeps the auth/workspace graph off the public entry. Rebuild and inspect compressed dependency graphs before choosing a library replacement or assigning a savings target.

## Prioritized findings

Effort: S = hours; M = roughly one day; L = several days, including verification. These are coarse estimates, not delivery commitments. Risk is implementation risk. Confidence describes the code pattern; actual latency/frame-rate impact still needs measurement.

| # | Finding and recommendation | User impact | Effort / risk / confidence | Strongest evidence |
| --- | --- | --- | --- | --- |
| 1 | Resolve workspace context once; gate team queries and reject stale responses. | Removes redundant initial reads and prevents an old team response replacing the selected team's view. | M / medium / high | `src/pages/Dashboard.tsx:168`, `src/pages/Dashboard.tsx:185`, `src/pages/Dashboard.tsx:191`, `src/hooks/useAssignments.ts:47`, `src/hooks/useTeams.ts:42` |
| 2 | Cache Dropbox access tokens until near expiry and deduplicate concurrent refreshes. | Removes an OAuth exchange before every upload chunk and other provider operations. | S–M / medium / high | `server/api/dropbox.ts:268`, `server/api/dropbox.ts:288`, `server/api/assignment-file-upload-session-append.ts:35` |
| 3 | Introduce a shared, identity-scoped query cache and reconcile mutation results locally. | Returning to the dashboard can reuse confirmed data; saves avoid waiting for a full-list reload. | M / medium / high | `src/hooks/useAssignments.ts:29`, `src/hooks/useAssignments.ts:74`, `src/hooks/useTeams.ts:7`, `src/pages/AssignmentView.tsx:56` |
| 4 | Add navigation contract tests and map known utility URLs to their static shells. Canonical pricing already resolves correctly. | Avoids discarding homepage markup on worker-controlled utility navigation; preserves initial private noindex metadata and public route behavior. | M / medium / high for utility mapping; actual latency benefit unmeasured | `vite.config.ts:222`, `src/main.tsx:18`, `build/site-metadata.ts:117`, installed Workbox `PrecacheRoute` and `generateURLVariations` |
| 5 | Protect open assignment drafts from async resets and define saving/dismissal behavior. | Prevents entered text/files disappearing when members finish loading or a save completes after dismissal. | M / medium / high pattern; medium reproduction timing | `src/components/AssignmentDialog.tsx:136`, `src/components/AssignmentDialog.tsx:233`, `src/components/AssignmentDialog.tsx:480` |
| 6 | Preload likely route modules on intent and preserve the application shell. | Reduces loading interruptions when opening a form or assignment; avoids unrelated dashboard skeletons for public visitors. | M / medium / high pattern | `src/App.tsx:13`, `src/App.tsx:35`, `src/components/RoutePending.tsx:3`, `src/components/AssignmentCard.tsx:86` |
| 7 | Replace first-request schema migrations with a deliberate release migration step. | Fresh function instances avoid waiting for many sequential DDL/backfill queries before serving uploads/tracking/submissions. | M–L / high / high | `server/api/db.ts:34`, `server/api/legacy-schema.ts:114`, `server/api/db.ts:175`, `server/api/client-submissions.ts:25` |
| 8 | Shorten detail/file waterfalls while retaining authorization. | Overview, activity and attachments become available with less serial waiting. | M / medium / high | `src/pages/AssignmentView.tsx:56`, `src/pages/AssignmentView.tsx:60`, `src/api/assignments.ts:425`, `src/components/AssignmentFiles.tsx:166` |
| 9 | Keep file rows visible during refresh; propagate failed deletion and provide resilient download feedback. | Existing files stay usable; failed actions remain retryable and popup blocking has an explicit recovery path. | S–M / low–medium / high pattern | `src/components/AssignmentFiles.tsx:163`, `src/components/AssignmentFiles.tsx:240`, `src/components/AssignmentFiles.tsx:253`, `src/components/ConfirmDialog.tsx:45` |
| 10 | Give assignment uploads per-file outcomes, acknowledged-byte progress, cancellation and resumable retries. | Long uploads have understandable feedback; one failed file does not erase progress or stop all remaining files. | L / medium / high | `src/lib/assignment-file-uploads.ts:13`, `src/components/AssignmentFiles.tsx:217`, `src/api/assignment-files.ts:139` |
| 11 | Paginate assignments/activity and render only a bounded working set. | Large workspaces avoid transferring, sorting and rendering every record on each visit or edit. | L / medium / high pattern; workload-dependent value | `src/api/assignments.ts:390`, `src/api/assignments.ts:431`, `src/pages/Dashboard.tsx:216`, `src/components/AssignmentCard.tsx:168` |
| 12 | Correct progress semantics and narrow shared motion transitions. | Screen readers get real percentages; repeated surfaces respect reduced motion and avoid unintended animation. | S / low / high | `src/components/ui/progress.tsx:23`, `src/components/ui/progress.tsx:30`, `src/components/AssignmentCard.tsx:84`, `src/components/ui/skeleton.tsx:4` |
| 13 | Apply theme before first paint; manage navigation scroll and focus. | Avoids a light-first flash for dark users and makes navigation more predictable for keyboard users and scrolled pages. | S–M / medium / high pattern; visual severity unmeasured | `src/hooks/useTheme.tsx:51`, `index.html:1`, `src/main.tsx:9`, `src/App.tsx:30` |
| 14 | Batch assignment mutation and activity writes through an authenticated atomic boundary. | Saves pay fewer serial queries and avoid a saved assignment being reported as failed because its activity insert failed. | L / medium–high / high | `src/api/assignments.ts:508`, `src/api/assignments.ts:558`, `src/api/assignments.ts:308`; exemplar `server/api/client-submissions.ts:320` |

## Details that matter during implementation

### Workspace loading and caching: 1 and 3

The dashboard initially passes a null team to `getAll`, which means all accessible teams (`src/api/assignments.ts:396`), not “wait for context.” Profile loading then selects a team and calls `reloadTeams`, although `useTeams` has already fetched on mount. Separate initializing, ready-with-team, and ready-with-no-team states. Resolve profile/provisioning once per authenticated identity, then run independent ready-state reads concurrently.

`useAssignments` and `useTeams` accept late responses without request guards. Retain old data only for refreshes of the same user/team key. Use the request-ID patterns already present in detail/inbox as a local starting point. Test reordered responses and user/team changes, not just a successful initial fetch.

A query cache should key profile, teams, members, assignment lists, detail, activity and files by their relevant identity/team/assignment dimensions. Use successful mutation responses to update the entity and revalidate affected lists in the background. Begin with confirmed updates; optimistic writes require rollback and a pending marker. Clear private caches on sign-out, and invalidate membership/role-sensitive data after permission changes. An in-memory cache is sufficient initially; a query library is an option, not a requirement.

### Provider and database latency: 2, 7, 8 and 14

Dropbox refresh currently returns only an access token and ignores its lifetime. Keep expiry with the token in server-only memory, apply an expiry safety margin, share one refresh promise, invalidate on reconnect and retry once for an authentication failure. A per-instance cache cannot guarantee reuse across all serverless instances, but still eliminates repeated work on warm instances. Keep refresh credentials encrypted and server-only.

Schema initialization on request is documented in SETUP and supports existing deployments. Treat replacement as a release architecture change, not an accidental correctness bug: preserve migrations, backfills, role separation/revocations, locks, first-deployment setup and rollback compatibility. Add a versioned migration command and readiness behavior before removing automatic initialization. Measure database cold starts separately from application migration work.

The detail route currently waits for profile setup, assignment detail, and then activity; activity checks the assignment again. Files wait for owner connection status and then list data. Reuse established context, query authorized panels concurrently where independent, and cache connection status separately from file metadata. Never remove an authorization check merely to reduce requests; express authorization inside an appropriate server query/boundary.

Assignment mutations perform multiple serial checks/reads/writes, then one insert per activity message. Preserve permission checks and difference-based activity messages in an atomic mutation returning the complete entity. The existing submission conversion CTE is a useful repository pattern. The current deployment intentionally fits twelve Vercel functions; design any new server boundary within that routing/deployment constraint.

### Navigation and service-worker behavior: 4, 6 and 13

The inspected generated worker registers `precacheAndRoute` before the generic `index.html` navigation fallback. Workbox's default clean-URL lookup maps canonical `/pricing` to `pricing.html`, so the original canonical-pricing defect is rejected. Utility URLs do not map to `/_pages/<route>.html` automatically and still get the documented generic homepage fallback. Add worker-controlled raw-document regression tests before changing this behavior, then deliberately map known utility paths to their existing generic, privacy-safe utility shells. Preserve genuine unknown-page 404s and public prerendered content. Test canonical pricing, trailing slashes, query strings, and private initial noindex metadata online and offline. See [Workbox precaching URL handling](https://developer.chrome.com/docs/workbox/modules/workbox-precaching).

Centralize module loaders so lazy rendering and preloading share the same import promise. Warm likely destinations on pointer intent and keyboard focus; for touch, use only a small bounded prediction set. Respect data-saving connections and do not download every private route from the landing page. Prefetch detail data only after identity and access context are established. Fix context/query keys before adding data prefetch.

The outer Suspense boundary currently replaces all route content with one workspace skeleton. Use a persistent workspace/public layout and destination-appropriate pending states, while keeping error and authentication boundaries intact. [React's Suspense guidance](https://react.dev/reference/react/Suspense) supports avoiding replacement of already visible content during appropriate transitions. Test a cold chunk under network throttling.

Initialize the root theme from local preference/system settings before paint, with storage-access failure handling and hydration-compatible markup. New page navigation should have a deliberate resolved heading/focus destination; back/forward should restore position, and hash links should retain anchor behavior. Avoid globally calling `scrollTo(0,0)` for every location change.

### Large lists, files and forms: 5 and 9–11

Use one active dashboard editor rather than a closed `AssignmentDialog` instance per card. Load editor/upload code on demand, optionally warming it on Add/Edit intent. Preserve a dirty draft when member options arrive; initialize on opening a fresh draft or switching assignment identity. Define what happens while saving, including Cancel, Escape and the close button.

File refresh should have separate initial-loading and refreshing states. A transient refresh failure should retain confirmed rows and show a compact retry message. `deleteFile` currently catches failures without rethrowing, so `ConfirmDialog` closes as if it succeeded. Propagate the error. Assignment downloads await a URL before `window.open`; reuse the inbox's gesture-time tab/fallback-link pattern with a pending state. Popup blocking depends on the browser, so verify it on actual target browsers.

Consolidate assignment upload paths. Keep chunks sequential, retain acknowledged offsets for safe retries, and show each file's outcome. Consider two simultaneous files only after measuring network behavior and ensuring folder/session setup is concurrency-safe. Public uploads are already bounded/parallel, so blanket parallelization is unnecessary. Do not enlarge the 3 MB chunks to bypass documented platform constraints.

Assignment and activity reads have no limits. Move filter/search/sort semantics to the authorized data boundary with stable cursor ordering and a compact list projection; preserve a deliberate notes-search contract. Use the submissions inbox as a pagination example. Add virtualization only if a bounded page is still expensive. Consider deferred search rendering and stable card props after profiling; `React.memo` alone does not fix full-list transfers or inline callback changes. Verify indexes with production query plans before adding speculative indexes.

### Motion and accessibility: 12

The progress wrapper consumes `value` without passing it to Radix Root; the visual transform works but numeric accessibility state is missing. Forward the normalized value and test 0, an intermediate percentage and 100.

Replace broad `transition-all` with explicit properties. Progress should transition transform; repeated cards can use immediate or brief border/color feedback. Under reduced motion, remove card displacement, progress movement transitions and skeleton pulsing while preserving readable loading/status information. Do not claim dropped frames from a CSS declaration alone; profile paint/compositing on a representative mobile device.

## Optional improvements and investigations

1. **Occasional modal motion.** Dialog content currently appears without entry treatment (`src/components/ui/dialog.tsx:33`). A shared approximately 200 ms opacity/scale entrance from `scale(0.97)` with `cubic-bezier(0.23, 1, 0.32, 1)` could clarify arrival. Use opacity only for reduced motion. Keep frequent menus/filtering immediate; do not add page-wide staggers.
2. **Clearer email verification feedback.** The sender uses a generic “Please wait…” while verification has a fixed label and resend cooldown produces an error only after another click (`src/pages/DocumentUpload.tsx:81`, `src/pages/DocumentUpload.tsx:305`). Use distinct sending/verifying labels and show the existing cooldown before the user retries.
3. **Public bundle and offline asset policy.** Landing and pricing are eager imports and Sonner is mounted globally (`src/App.tsx:7`, `src/App.tsx:80`). Investigate a public entry split or deferred toast/editor graphs only after dependency and compressed-byte analysis. Existing worker metadata omits hosted media/fonts and its only runtime rule covers JavaScript (`vite.config.ts:233`); if polished offline marketing is a product goal, explicitly cache a small font/image set with bounded storage and an offline test.
4. **Browser asset freshness.** `vercel.json` specifies routing/indexing but no explicit long-lived browser policy for fonts/media. Inspect deployed headers first: Vercel may already provide CDN caching. Use long-lived immutable caching for fingerprinted assets; rename/version current fixed-path fonts/media before giving them immutable lifetimes. Keep HTML/service-worker updates revalidatable. Private API results belong in scoped application memory, not a shared CDN cache. See [Vercel's cache-control documentation](https://vercel.com/docs/caching/cache-control-headers).

## Recommended execution order and acceptance checks

Start with measurement, then 1 and 3 together, 2, 4, and the small UX/accessibility fixes in 5/9/12. These cover daily friction with a manageable blast radius. Add module preloading from 6 after the route loaders are shared; add data prefetch only after identity-scoped caching is correct. Run the migration work in 7 as a separate release task. Implement 8/14 with the authorized server boundary, and prioritize 10/11 from measured upload/workspace sizes.

Proposed acceptance checks:

- Dashboard performs no all-team assignment read while the selected team is unresolved; a returning visit can reuse the same-key results while refreshing.
- A late response from team A cannot replace team B's assignments or members.
- An edit uses its returned entity without waiting for a redundant full-list fetch; membership changes and sign-out invalidate the relevant private state.
- Multiple same-instance upload chunk requests reuse one valid Dropbox token; concurrent expiry triggers one refresh; revoked/reconnected credentials recover correctly.
- Worker-controlled canonical `/pricing` continues returning pricing content/metadata directly; utility routes return their matching noindex shells and online unknown routes still return 404.
- A delayed members response does not erase an entered draft or selected files.
- Refresh failure leaves file rows visible; failed deletion remains retryable; downloads have visible pending/recovery states.
- Progress exposes `aria-valuenow`; reduced-motion users receive static skeletons and no card lift.
- Large-dataset tests exercise server filtering, stable pagination and history paging. Capture before/after request counts and long tasks rather than guessing a speed percentage.

Repository gates: `npm run lint`, `npm test`, and non-writing typechecks with `npx tsc -p tsconfig.app.json --noEmit --incremental false`, `npx tsc -p tsconfig.api.json --noEmit --incremental false`, and `npx tsc -p tsconfig.node.json --noEmit --incremental false`. After implementation, `npm run test:e2e` is the existing build-plus-browser gate; it was not run during this source-only audit. Add targeted regressions for the scenarios above rather than tests that mirror implementation details.

Audit verification results: ESLint passed; all three non-writing TypeScript checks passed; Vitest passed 47 test files and 264 tests. These checks establish the existing code baseline, not production speed or validation of proposed changes. No production build, browser suite, deployment, or live database mutation was performed. The only new working-tree file is this report.

## Considered and rejected

- Canonical `/pricing` showing homepage HTML under service-worker control: rejected after inspecting the installed precache route, clean-URL expansion and route registration order. The previous audit incorrectly considered the fallback in isolation.

- A framework rewrite: the current public prerender and workspace splitting already address key architectural needs; first remove measured waterfalls and repeated work.
- Blanket Next.js caching/ISR changes: this is a Vite application.
- Recompressing all images: active WebP variants are already small and responsive.
- Prefetching every route/private chunk: it would undermine the deliberate public/private split and waste mobile bandwidth.
- Calling public upload `Promise.all` unbounded: selections are capped at three files.
- Parallelizing chunks or arbitrarily increasing their size: offsets and platform limits make this unsafe.
- Reporting hidden-tab polling or ungated Tailwind hover as defects: existing code already handles these.
- Claiming missing production indexes, a failed Web Vitals score, or dropped frames: deployed query plans, field metrics and browser traces were not collected.
- Re-auditing the documented direct-browser SQL security architecture as a new performance defect: it is a separate documented migration concern. Any new aggregation/mutation API must preserve server authorization.

## Limits

No production field metrics, authenticated browser profiling, live database query plans, provider/network benchmarks, deployment headers, or device-level motion recordings were collected. Existing generated artifacts may differ from production. Legacy static `index-old.html`, obsolete carousel files, vendored dependencies and unrelated email/auth/security features were not exhaustively audited. This report is deep within loading, data/caching, navigation, upload UX, rendering and motion; it is not a complete security or dependency audit.

Choose a small group of findings before turning them into separate implementation plans. Suggested first group: 1 + 3, 2, 4, 5, and 9 + 12.
