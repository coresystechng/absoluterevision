# Plan 002: Reuse valid Dropbox access tokens across chunk requests

> Execution record: implemented and reviewed on 2026-10-14 in isolated branch `codex/dropbox-token-reuse`, commit `0e687b6`, based on reviewed Plan 001. Independent focused regressions (52 tests), lint, three typechecks and the full suite (335 tests) passed. See `plans/README.md` for the worktree and verification record. The specification below is retained; the result has not been merged into the original checkout.
>
> Drift check: `git diff --stat 01595e7..HEAD -- server/api/dropbox.ts server/api/dropbox.test.ts SETUP.md` and `git status --short`. Reconcile the excerpts if source changed; do not overwrite unrelated work.

## Status

- Priority: P1
- Effort: M, approximately one day including provider failure/concurrency tests
- Risk: MED — expiry and reconnect races must not revive old credentials
- Depends on: none; may run independently of Plan 001
- Category: perf
- Planned at: commit `01595e7`, 2026-10-14
- Execution baseline: `85bd88d` (reviewed Plan 001). Dropbox source is unchanged from the planned baseline; preserve Plan 001's additive SETUP documentation. Implement only the three source/document files scoped below.

## Why this matters

Every `getOwnerAccessToken()` call currently reads the owner connection, decrypts the refresh token and performs an OAuth request. Upload handlers call it for each 3 MB chunk, adding a provider round trip before accepting bytes. Cache a valid access token in server-only instance memory and share one refresh per connection generation. This reduces warm-instance OAuth work while preserving expiry, revocation and reconnection handling; it does not promise global reuse across serverless instances.

## Current state and conventions

Root: `C:/Users/colli/OneDrive/Documents/GitHub/absoluterevision`. Stack: TypeScript, Vercel Node functions, Neon HTTP SQL, Dropbox API. npm/Vitest are installed; unit tests are Node-based. Server imports use relative `.js` specifiers. Match two-space indentation, named exports, `HttpError` and existing Dropbox response parsing.

Relevant files:

- `server/api/dropbox.ts` owns encryption, OAuth exchange, owner-token lookup and all Dropbox HTTP operations.
- `server/api/db.ts:267` defines the encrypted owner connection, including owner ID, ciphertext, IV, tag and scopes. `getOwnerConnection` reads it on each call; keep that check in this phase to detect reconnects performed by another function instance.
- `server/api/assignment-file-upload-session-append.ts:35` and `api/document-upload/upload-session/[action].ts` request a token per chunk. Do not change those request contracts.
- `api/dropbox/[action].ts` calls `exchangeDropboxCode` when the owner reconnects; invalidation should happen inside that shared helper.

```ts
// server/api/dropbox.ts:35
type DropboxTokenResponse = {
  access_token?: string
  expires_in?: number
  refresh_token?: string
  // other existing fields remain unchanged
}
```

```ts
// server/api/dropbox.ts:280 onward
const tokenResponse = await readDropboxJson<DropboxTokenResponse>(response)
if (!tokenResponse.access_token) {
  throw new HttpError(502, "Dropbox did not return an access token.")
}
return tokenResponse.access_token

// server/api/dropbox.ts:288
export async function getOwnerAccessToken() {
  const connection = await getOwnerConnection()
  if (!connection) throw new HttpError(409, "Dropbox is not connected.")
  return refreshAccessToken(decryptToken(connection))
}
```

```ts
// server/api/dropbox.ts:258 onward — OAuth reconnect
const encrypted = encryptToken(refreshToken)
await saveOwnerConnection({
  ownerUserId: input.ownerUserId,
  refreshTokenCiphertext: encrypted.ciphertext,
  refreshTokenIv: encrypted.iv,
  refreshTokenTag: encrypted.tag,
  scopes: tokenResponse.scope ?? DROPBOX_SCOPES,
})
```

Unit mock convention exemplar:

```ts
// server/api/assignment-file-upload-session.test.ts:3
const handlers = vi.hoisted(() => ({ start: vi.fn(), append: vi.fn(), finish: vi.fn() }))
vi.mock("./assignment-file-upload-session-append.js", () => ({ default: handlers.append }))
beforeEach(() => vi.resetAllMocks())
```

SETUP's constraints: tokens stay server-only, encrypted refresh credentials remain in Neon, one owner Dropbox account backs uploads, chunks are 3 MB, public files are bounded to three files of 25 MB, and the deployment fits twelve functions. Preserve all of these. Never inspect/log actual environment values, tokens or connection ciphertext.

## Commands

| Purpose | Command | Expected result |
| --- | --- | --- |
| Token regression tests | `npx vitest run --project unit server/api/dropbox.test.ts` | All pass; tests collected |
| Upload/retention regressions | `npx vitest run --project unit server/api/assignment-file-upload-session.test.ts server/api/document-upload-handler.test.ts server/api/submission-retention-handler.test.ts` | All pass |
| Server typecheck | `npx tsc -p tsconfig.api.json --noEmit --incremental false` | Exit 0 |
| Remaining typechecks | `npx tsc -p tsconfig.app.json --noEmit --incremental false` and `npx tsc -p tsconfig.node.json --noEmit --incremental false` | Both exit 0 |
| Final gates | `npm run lint`, `npm test` | All pass |

No dependency, schema, deployment or live Dropbox verification is needed for this plan. No test may contact the real provider/database or send mail.

## Scope

Only `server/api/dropbox.ts`, new `server/api/dropbox.test.ts`, `SETUP.md`, and the 002 index row. Out of scope: database schema/credentials, storage locations, OAuth permission scopes, authentication/authorization, chunk size/offset behavior, upload concurrency/resume, API response contracts, new distributed cache or dependency, migrations, public/client code. Do not add a deployable API entrypoint or increase the Vercel function count; private helpers inside `dropbox.ts` are permitted.

## Git workflow

Use `codex/dropbox-token-reuse` if needed, or the dispatcher checkout. Never push, merge, deploy or create a PR without instruction. Eventual commit suggestion: `perf(dropbox): reuse expiring owner tokens and deduplicate refreshes`, describing expiry, generation checks and failure coverage. Commit only when instructed.

## Steps

### 1. Add a typed expiring token cache and focused tests

Keep internal cache state private to `dropbox.ts`: a connection fingerprint, generation number, optional `{ accessToken, expiresAt }`, and an optional refresh promise for that same generation. Fingerprint owner ID plus encrypted refresh credential fields and relevant OAuth client identity; do not store/log decrypted refresh tokens in the cache. Reading connection data on every lookup is intentional: it catches cross-instance reconnection. A disconnected lookup clears old state before returning the current 409 error.

Change the private `refreshAccessToken` result to preserve the provider's expiry. Record request start time before OAuth fetch. Accept a cacheable lifetime only when `expires_in` is a finite, positive number and the computed expiry timestamp is also finite; compute expiry from request start, not response completion. Reuse only if `expiresAt - Date.now() > 60_000`. Missing/invalid/overflowed expiry still permits the current returned access token for that operation, but it is not reusable on a later independent lookup; never invent a four-hour lifetime. A known finite expiry at or before response-processing time must instead fail with a privacy-safe `HttpError(502, ...)`, without an automatic refresh loop. A still-valid token within the 60-second margin may serve waiting callers but must not be cached for a later lookup.

Use synthetic test credentials generated within the test, not local environment files. Create a valid encrypted owner row with Node crypto and a synthetic 32-byte key so tests exercise real decrypt code while mocking DB/fetch. Use `vi.stubEnv`, `vi.stubGlobal('fetch', ...)`, fake time and proper cleanup. Fresh module imports via `vi.resetModules()` can isolate private cache state; do not export a production reset solely for tests.

**Verify:** token-test command and server typecheck -> pass for sequential reuse, time advanced near expiry, invalid expiry and disconnected owner.

### 2. Deduplicate refreshes and guard generation changes

In `getOwnerAccessToken`, capture the current generation before awaiting `getOwnerConnection`. If the generation changes while that database read is pending, discard its returned row, including `null`, and reread within the bounded recovery budget. Do not allow a delayed read of connection A to reinstate A after B or a reconnect has been observed. Compare the valid fresh connection fingerprint before serving cached state. On change, invalidate cached token/promise and advance the generation. For the same current generation, concurrent callers await the same refresh promise. Capture the generation when starting refresh and only publish its token when it remains current. Clear the promise in `finally` only if it is still that generation's promise; a rejected refresh must not poison future attempts.

If reconnection occurs while an old lookup/read/refresh is in flight, do not return the old token to callers whose lookup spans that observed change. Restart against the current connection once; if it changes again during recovery, fail with a bounded retryable provider error rather than spinning. The single recovery budget covers both stale database reads and stale OAuth responses. Initializing an unknown fingerprint from null to the first connection is not a reconnect for the initiating lookup; concurrent initial readers must join its same-connection refresh rather than consume their retry budget on their own initialization. Never allow an old promise's completion to overwrite new cached state.

**Verify:** token tests -> simultaneous same-connection lookups issue one OAuth request; all callers get its token. A rejected refresh can succeed on a later lookup. Deferred old A/null database reads and old OAuth responses completing after B is observed or reconnect succeeds cannot replace/disconnect the current connection or return its old token. Server typecheck -> pass.

### 3. Invalidate on reconnect and provider authentication rejection

After successful `saveOwnerConnection` in `exchangeDropboxCode`, invalidate the local cache/generation. Do not seed it from the authorization-code response in this phase; use the normal next lookup. A failed save must not silently substitute the new credentials for the persisted connection.

Add an internal invalidation helper that can invalidate **only if the failed access token matches the currently cached token**. Use it when an authenticated Dropbox resource request returns HTTP 401. Cover the JSON helper, folder creation (which parses errors separately), simple upload and session start/append/finish. An old request's late 401 must not evict a freshly refreshed token. OAuth token endpoint failures use existing error handling and should not be mistaken for an authenticated resource request.

Preserve current operation error behavior: invalidate and propagate the error. Do not automatically replay writes or chunks; replay/resume requires separate offset/idempotency work. The next explicit retry/operation gets a newly refreshed token. This is a deliberate safe boundary for the first optimization phase; a read-only bounded retry can be designed later if needed.

**Verify:** token tests -> a resource 401 invalidates the matching token and the next lookup refreshes; unrelated 403/409/429 failures do not trigger token churn; a late old-token 401 leaves the new token intact. Reconnect success invalidates; save failure does not publish the new token. Existing upload/retention tests -> pass.

### 4. Verify behavior and document limits

Run all three typechecks, lint and full tests. Add SETUP notes: cache is per warm function instance, expiry has a 60-second margin, connection lookup remains for cross-instance reconnect detection, and resource authentication failure invalidates without silently replaying uploads. There is no new environment variable, migration or global cache service.

**Verify:** full gates -> pass; scoped git diff contains no client tokens, additional API functions or changed upload byte limits. Update the 002 index status with command results.

## Test plan and done criteria

- [x] Sequential warm lookups perform one token HTTP exchange for a valid lifetime.
- [x] Ten concurrent same-generation calls share exactly one refresh exchange.
- [x] Missing/invalid/overflowed expiry is not reused; known-expired responses fail; still-valid short-lived responses serve current callers only. All expiry cases use fake time.
- [x] Disconnection clears cached state and returns the existing error.
- [x] Changed encrypted credentials, successful reconnect, delayed A/null database reads and in-flight OAuth races cannot revive old tokens or falsely disconnect a newer connection.
- [x] Rejected refresh clears its pending state and a later attempt can recover.
- [x] Resource 401 invalidates only the matching cached token; an old request cannot evict the new token.
- [x] Uploads/chunks/folder operations are not silently replayed; 403/409/429 semantics remain unchanged.
- [x] Tests use synthetic fixtures and mocked DB/provider only, with timers/global/env cleanup.
- [x] All typechecks, lint and full tests pass; only scoped files changed; index updated.

## STOP conditions

Stop if token expiry requires changing public return types, provider operations happen outside the inspected helper and require an API-wide rewrite, or cache validity would require persisting plaintext tokens. Stop if reconnect invalidation cannot be made generation-safe without a distributed lock/cache. Stop if an implementation begins automatically replaying mutating resource requests or reading live credentials. After two reasonable failed verification repairs, report the failing case rather than disabling it.

## Maintenance notes

A per-instance cache cannot eliminate every OAuth request across separately scaled functions; measure before adding distributed storage. Preserve connection generation checks if token acquisition is extracted. Future disconnect/reconnect methods must invalidate state. Retry/resume, provider offset reconciliation and removal of database reads from the hot path are separate follow-ups. Reviewers should scrutinize `finally` ownership, expiry calculations and late-token error handling.
