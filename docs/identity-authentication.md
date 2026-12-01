# BILLY production authentication

BILLY is an OIDC confidential client for OICUNT Accounts. Set `BILLY_AUTH_PROFILE=identity` in production and staging. Set `BILLY_DEPLOYMENT_ENV=staging` for staging deployments that do not already set `NODE_ENV=production` or `VERCEL_ENV=preview`. The local development profile retains the existing development session and Gateway issuer. The Identity profile disables those credentials and routes.

## Deployment configuration

Set these variables in the server environment. The example origins are placeholders.

| Variable | Purpose or example |
| --- | --- |
| `BILLY_PUBLIC_ORIGIN` | `https://billy.example.test` |
| `BILLY_IDENTITY_ISSUER` | `https://accounts.example.test/api/auth` |
| `BILLY_IDENTITY_DISCOVERY` | Issuer plus `/.well-known/openid-configuration` |
| `BILLY_IDENTITY_JWKS` | Issuer plus `/jwks` |
| `BILLY_IDENTITY_USERINFO` | Issuer plus `/oauth2/userinfo` |
| `BILLY_IDENTITY_CLIENT_ID` | Operator registered confidential client ID |
| `BILLY_IDENTITY_CLIENT_SECRET` | Secret from the OICUNT Identity operator |
| `BILLY_IDENTITY_CALLBACK` | Public origin plus `/api/auth/callback` |
| `BILLY_IDENTITY_LOGOUT_RETURN` | Public origin plus `/api/auth/signed-out` |
| `OICUNT_PLATFORM_GATEWAY_URL` | `https://gateway.example.test` |
| `BILLY_IDENTITY_RESOURCE` | Exact Gateway resource audience configured in Identity and Gateway |
| `BILLY_SESSION_DATABASE_URL` | Dedicated `postgresql://user:password@db.example.test/billy_sessions` database, verified TLS |
| `BILLY_SESSION_ENCRYPTION_KEY` | 32 random bytes encoded as unpadded base64url, shared by all replicas |
| `BILLY_SESSION_SECONDS` | Default and maximum 300, further bounded by token expiry |
| `BILLY_AUTH_TRANSACTION_SECONDS` | Default 300, maximum 600 |
| `BILLY_IDENTITY_LOOPBACK_HTTP` | Explicit `true` for loopback-only development or tests. Never set in deployed environments. |

Register the exact callback and logout URLs and the resource in Identity before launch. Use confidential `client_secret_basic`, S256, RP-initiated logout, and scope `openid profile`. The BFF checks discovery metadata against the configured issuer and supported endpoint paths. Keep client and database credentials, encryption keys, cookies, codes, and logout hints out of browser telemetry and access logs. Enforce canonical HTTPS ingress and configure the database trust chain using the Node runtime CA configuration.

## Database and sessions

Apply [migration 001](../db/001_bff_auth.sql) with a separate migration owner in a dedicated `billy_sessions` database. Grant the runtime role CONNECT, USAGE on `billy_auth`, and SELECT, INSERT and DELETE on its two tables. Provision synthetic infrastructure separately for tests. Startup checks the required schema and runtime read access and runs no DDL. The runtime role requires neither schema ownership nor access to Identity's database. Replicas must share the same database and encryption key.

Authorization rows store a digest of the random state and a digest of the browser binding. Callback consumes the unexpired transaction atomically before code exchange. Session creation rotates the browser identifier and deletes the prior local row in the same SQL statement. The database stores a digest of the session identifier and an authenticated encrypted record, bound to the row and using versioned AES-GCM ciphertext. It contains the access JWT and the ID token required for RP-initiated logout. HTTPS cookies are host-only, Secure, HttpOnly and SameSite Lax. Retire version 1 key material through a coordinated rollout and invalidate outstanding sessions when replacing the current key. Expired rows cannot authenticate. New authorization flows opportunistically remove up to 50 expired rows per table. Schedule periodic cleanup in production if this does not keep up with traffic.

## Request and logout behavior

The callback independently validates the access JWT against pinned JWKS, matches its subject and central session ID to the verified ID token, introspects it, and confirms both account and tenant through Gateway context. Gateway clients forward the current session's access token. Cookie-authenticated mutations require the canonical Origin. All protected routes check local expiry, token purpose and signature, and current Identity liveness and entitlement before forwarding. A transient outage returns 503 and leaves the database session intact. Inactive or expired sessions yield 401. Binding or permission denial yields 403. Gateway credential rejection uses a separate error.

Streams recheck every 15 seconds after the previous check completes. Identity fetches have a three-second deadline and bounded bodies. The expected detection window is the polling interval plus one bounded verification pass, subject to scheduling and infrastructure delays. Local expiry independently aborts the stream. A failed check stops forwarding and signals upstream cancellation. On the isolated Phase 06E stack that cancellation aborted the Model Gateway's outbound provider request and produced a request-only usage event; deployed proxies and real provider billing still require their own verification. At four checks per minute per continuously active stream, benchmark deployed concurrency and keep headroom for interactive traffic within Identity's configured rate limits.

When the token expires, BILLY replaces the chat with a reauthorization view and a user-controlled top-level sign-in action. The existing Accounts cookie may satisfy reauthorization without a password prompt. The BFF requests no refresh grant and does not replay any completion or mutation. An unsent composer draft may be stored in tab-scoped `sessionStorage` for up to ten minutes, bound to a server-issued opaque HMAC reference derived from the verified account and personal tenant. It is consumed once only after a successful session check for the same account, and discarded on mismatch, expiry, logout, malformed data or account change. This storage contains only composer text; it never contains protected history or credentials. Because browser storage is accessible to same-origin script and browser extensions, deployments must continue to enforce the documented CSP and XSS protections. If storage is unavailable, the draft remains in memory and is lost on navigation.

Product sign-out revokes the local row and clears its cookie, while the Accounts session remains active. A same-origin browser POST to `/api/auth/sign-out-all` revokes locally and navigates to the provider's end-session URL. The callback requires the browser-bound logout state and registered destination, and confirms that the original access token has become inactive before it expires. Missing or failed confirmation is shown as unconfirmed; BILLY does not claim central sign-out succeeded. A successful confirmation returns a sanitized status in the BILLY redirect. When the BILLY session has expired and its cookie is gone, use the Accounts session to sign in again before starting RP logout. The Gateway can still accept an otherwise valid offline access token for up to 315 seconds from issuance.

## Accounts user experience

The Identity profile replaces the development secret form with a branded BILLY sign-in entry that directs the browser to the existing OICUNT Accounts authorization endpoint. BILLY never collects the account password. Expired sessions offer explicit reauthorization; access denial, authorization failure, temporary Accounts outages, product-local sign-out and confirmed or unconfirmed centralized sign-out have distinct user-facing explanations. Temporary identity-check outages lock protected UI but are not reported as confirmed logout; retry rechecks the existing server-side session. The account menu displays only the verified session's optional display name and an avatar initial when a name exists. It does not invent an email or profile field. The session API exposes a BILLY-specific pseudonymous account reference, not the underlying subject or tenant IDs.

Both logout actions are available under Account settings. BILLY-local logout clears the product session and keeps OICUNT Accounts signed in. Central logout uses the existing RP-initiated endpoint and reports success only after the existing callback confirms it. Session changes within BILLY are broadcast between same-origin tabs so visible protected state and drafts are cleared together. A browser page restored from back-forward cache is locked and revalidated before protected content is shown.

## Verification

### Automated checks (2026-11-30)

- `npm ci` from the committed lockfile: 475 packages, 0 vulnerabilities.
- `npm run build`: passed with Next.js 16.4.6; the existing Geist font download succeeded.
- `npm audit --omit=dev` and `npm audit`: 0 vulnerabilities.
- `npm test`: 133 tests passed. `npm run lint` and `npm run typecheck`: passed.

`npm test` covers deployment profiles, token claims, encrypted record binding, stream expiry, per-session bearer forwarding, and the OIDC client against signed fixtures and a simulated session store.

### Phase 06D.1 runtime verification (2026-11-30)

A disposable PostgreSQL 16 container on a random loopback port hosted the Identity `identity_auth` and `identity_policy` schemas and the dedicated `billy_sessions` database. The run used real Identity Service migrations and listeners, the production Gateway `identity` authentication profile with a signed mock Orchestrator, and two real built BILLY Next.js replicas sharing the session database and encryption key. Synthetic accounts, generated credentials, and loopback origins were used; no live provider or paid inference was contacted.

Recorded results:

- `PASS browser OIDC sign-in, opaque encrypted session row and no token exposure`
- `PASS session survived a full BILLY process restart`
- `PASS distinct account bearers carried to the Gateway and signed downstream context`
- `PASS shared replica session, cross-replica revocation and central session survival`
- `PASS active stream aborted on central session invalidation before token expiry`
- `PASS access-token expiry rejected locally and reauthorized without a password prompt`
- `PASS local logout preserves the Accounts session and centralized logout revokes it`

The harness observed Identity introspection on protected requests and stream polls, confirmed that central invalidation produced 401 while the local session row still existed, and verified that the Gateway presented a separate HS256 internal token carrying the account's user and tenant. This proves the isolated BILLY/Identity/Gateway/PostgreSQL integration path. It does not prove deployed TLS cookie attributes, ingress or proxy behavior, real provider termination or usage rollback after cancellation, downstream resource-ownership enforcement, or concurrency under production load. Those remain deployment verification items. Existing release-hardening findings remain in [the release review](release-readiness.md).

### Phase 06D.2 runtime verification (2026-11-30)

The operator-provided [06D.2 verification report](../../06D2-VERIFICATION-REPORT.md) records a real browser run of BILLY, OICUNT Identity and the production-profile Gateway against a disposable PostgreSQL 16 container. The run used synthetic, email-verified accounts, an isolated HTTPS mail sink, explicit loopback HTTP for Identity and Gateway, 15-second access tokens to exercise reauthorization, and a mocked Orchestrator. One BILLY instance was used because only 655 MB of 7.9 GB host memory was free. This is isolated integration evidence; it does not establish deployed TLS/ingress behavior, production capacity, or real inference behavior.

#### Browser scenarios

| # | Scenario | Result and evidence |
|---:|---|---|
| 1 | BILLY sign-in entry and OICUNT Accounts sign-in | **PASS** — browser navigation from BILLY to Accounts. |
| 2 | Authenticated home | **PASS** — callback completed and protected catalog/history loaded. |
| 3 | Account menu and logout actions | **PASS** — verified account status and distinct BILLY/Accounts logout actions. |
| 4 | Reauthorization after short access-token expiry | **PASS** — 15-second test token expired and the reauthorization view appeared. |
| 5 | Reauthorization with the existing Accounts session | **PASS** — top-level flow returned to BILLY without a password prompt (approximately 100 ms in the report). |
| 6 | Draft restoration for the same account | **PASS** — draft restored after reload for the verified matching account. |
| 7 | Draft rejection for a different account | **PASS** — a mismatched account reference cleared the draft. |
| 8 | Draft expiry | **PASS** — expired draft was discarded. |
| 9 | Single-use draft restoration | **PASS** — storage was consumed; a second read returned empty. |
| 10 | Draft cleanup on logout | **PASS** — local sign-out cleared the tab-scoped draft entry. |
| 11 | BILLY-local sign-out | **PASS** — product session cookie cleared and Accounts session retained. |
| 12 | Central OICUNT sign-out | **PASS** — RP logout and callback confirmed central session invalidation. |
| 13 | Cross-tab sign-out invalidation | **PASS** — the second tab locked after the BroadcastChannel event. |
| 14 | Browser back after sign-out | **PASS** — no authenticated content was restored. |
| 15 | Stale-response protection | **PASS** — lifecycle ownership and aborted requests prevented late protected responses from restoring state. |
| 16 | Temporary Identity outage and recovery state | **PASS** — outage was shown separately from sign-out, with retry available. |
| 17 | Active-stream invalidation | **PASS in Phase 06E** — see [Phase 06E runtime verification](#phase-06e-runtime-verification-2026-12-01). The 06D.2 outage snapshot only proved that new work was blocked. |
| 18 | Identity recovery | **PASS** — retry restored the session after Identity recovery. |
| 19 | Mobile layout | **PASS at 390×844** (06D.2) and at **320×800** (06E) — sign-in, home, conversation, open sidebar and expired-session screens captured. |
| 20 | Desktop layout | **PASS** — 06D.2 captured the desktop sidebar and authenticated layout without reporting dimensions; 06E measured 768×1024 and 1536×735. |
| 21 | Light appearance | **PASS** — tested on mobile and desktop. |
| 22 | Dark appearance | **PASS** — tested on mobile and desktop. |
| 23 | System appearance | **PASS** — preference followed `prefers-color-scheme` on mobile and desktop. |
| 24 | Cross-tab appearance sync | **PASS** — the other tab received the local-storage appearance change. |

The 320px and 768px viewport sizes were not verified in Phase 06D.2. Phase 06E measured them directly: 768×1024 and 320×800, each with `document.documentElement.scrollWidth` equal to `clientWidth`, no elements beyond the viewport and no horizontal overflow. The screens checked were sign-in, home, a conversation with persisted history, the mobile sidebar dialog and the expired-session screen. Screenshots were written to `%TEMP%\shots\`.

The report records 17 screenshots in `%TEMP%\shots\`; they were retained outside the repository. Synthetic account credentials are intentionally not reproduced here.

#### Automated verification

- **PASS** — BILLY `npm test`: 141 passed, 0 failed (32 suites).
- **PASS** — Platform `pnpm test`: 451 passed, 0 failed (48 test files).
- **PASS** — BILLY production build (Next.js 16.4.6 / Turbopack).
- **PASS** — BILLY lint and typecheck.
- **PASS** — `npm audit --omit=dev` and `npm audit`: zero reported vulnerabilities at verification time.
- **PASS** — isolated Identity migrations and BILLY session schema setup.

These are results from the reported isolated run. The audit result reflects the registry advisory data available at that time and is not a guarantee against later advisories.

#### Reauthorization, draft and cleanup evidence

The browser exercised repeated short-token expiry and top-level authorization-code reauthorization against the still-active Accounts session. No refresh grant was enabled. The report does not state a numeric count of expiry cycles. The flow returned to BILLY without a password prompt. The report does not describe a pending completion or mutation at expiry, so browser-level no-replay behavior is not established by that scenario; the automated lifecycle/stream regression suite remains the evidence for single-attempt behavior.

Draft evidence covers same-account restoration, rejection on account-reference mismatch, expiration, single-use consumption and explicit logout cleanup. It does not imply that drafts are encrypted in browser storage; the tab-scoped `sessionStorage` privacy limitations described above still apply.

The disposable `oicunt-billy-06d2-pg` container and temporary harness directory were removed. The screenshots were preserved in the temp directory. The original `oicunt-postgres-local` container remained stopped and its volume intact; the report states other existing containers and volumes were unchanged. No commit or push was made, and the Phase 06D implementation remained uncommitted.

### Phase 06E runtime verification (2026-12-01)

The isolated Phase 06E run re-ran the authenticated path end to end against real services and disposable PostgreSQL: OICUNT Identity, Usage, the production-profile Gateway, BILLY, and the five AI Platform services, with a deterministic Groq-compatible mock provider only at the external inference boundary. Two synthetic email-verified accounts were used. Full evidence is in [the Phase 06E report](../../06E-VERIFICATION-REPORT.md).

- **PASS — active-stream central invalidation.** An Alice SSE completion was started, and once tokens were flowing `POST /api/auth/sign-out-all` revoked the Identity session from the same cookie jar. The next 15-second liveness poll failed, BILLY aborted the response with no `finish` event and forwarded no bytes after termination. Detection took 13.5s; 11 token events arrived between invalidation and detection, none afterwards. The mock provider recorded one cancelled stream and zero completions, Model Gateway emitted a request-only usage event (`{"units.requests":1}`) without invented token counts, the metering outbox drained to zero and no admission lease remained.
- **PASS — downstream cancellation propagation (defect fixed).** The run found that the Model Gateway attached its disconnect listener to the request after the body had been consumed, by which point Node had already emitted the request close event, so a caller disconnect never aborted the outbound provider attempt. Both unary and streaming dispatch now listen on the response close event and abort only when `res.writableEnded` is false. A focused regression test fails on the previous code and passes on the fix; after the fix the mock provider recorded cancellation instead of completing the cancelled stream.
- **PASS — responsive checks at 768px and 320px.** At 768×1024 and 320×800 `document.documentElement.scrollWidth` equalled `clientWidth` with no overflow offenders. Sign-in, home, a conversation with persisted history, the 320px sidebar dialog and the expired-session screen were captured in `%TEMP%\shots\`.
- **PASS — cross-account and security regression.** Bob could not list, read, rename, delete or continue Alice's conversation through BILLY or the internal Memory/Orchestrator boundaries; unauthenticated internal calls, invalid Gateway bearers, foreign/no-Origin mutations, cookie attributes, no-store and security headers all held. Bob's own turns still worked and Alice's history was unchanged.

#### Phase 06E carry-forward status

- **CLOSED** — authenticated stream invalidation: cancellation, no further protected bytes, provider cancellation, request-only usage and lease release were proven on the isolated stack.
- **CLOSED** — responsive browser checks at 320px and 768px with actual dimensions and overflow results.
- **OPEN for Phase 07** — deployment-only guarantees: TLS/cookie behavior behind production ingress, proxy disconnect propagation, real provider settlement, production concurrency and real email delivery.
