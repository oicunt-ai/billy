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

Streams recheck every 15 seconds after the previous check completes. Identity fetches have a three-second deadline and bounded bodies. The expected detection window is the polling interval plus one bounded verification pass, subject to scheduling and infrastructure delays. Local expiry independently aborts the stream. A failed check stops forwarding and signals upstream cancellation. A streaming cancellation cannot establish provider termination or rollback. At four checks per minute per continuously active stream, benchmark deployed concurrency and keep headroom for interactive traffic within Identity's configured rate limits.

When the token expires, use the top-level sign-in link to run another code flow. The existing Accounts cookie may satisfy reauthorization. The BFF requests no refresh grant and does not replay any completion or mutation. This phase stores no unsent draft across navigation. A future draft mechanism needs confirmed account binding before restoring text.

Product sign-out revokes the local row and clears its cookie, while the Accounts session remains active. A same-origin browser POST to `/api/auth/sign-out-all` revokes locally and navigates to the provider's end-session URL. The callback requires the browser-bound logout state and registered destination, and confirms that the original access token has become inactive before it expires. Missing or failed confirmation stays unconfirmed. When the BILLY session has expired and its cookie is gone, use the Accounts session to sign in again before starting RP logout. The Gateway can still accept an otherwise valid offline access token for up to 315 seconds from issuance.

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
