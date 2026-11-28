# BILLY 1.0 release readiness

Phase 05 audit, 2026-11-28. Tested revision `0666a652fcbdb69a63441f355c2a4ee11f6979bc` plus the uncommitted Phase 05 changes. Windows test host used Node 26.13.1 and npm 11.20.0. Production serving checks used a separate loopback process at port 3115. Browser chat, mutation and login behaviors were exercised with in-page BFF fixtures. Real conversations and inference were outside the test scope.

## Verification

| Check | Baseline | Phase 05 |
| --- | --- | --- |
| Tests | 113 passed | 119 passed |
| ESLint, build, standalone typecheck | Passed | Passed |
| Git whitespace check | Passed | Passed |
| Full and production npm audits | Registry endpoint unavailable | Registry endpoint unavailable |
| CI | Absent | Workflow parsed locally. Remote execution awaits an authorized push. |

Installed versions include Next.js and eslint-config-next 16.4.6, React and React DOM 19.3.0, Tailwind 4.3.3, Lucide 1.83.0, react-markdown 10.1.0, remark-gfm 4.0.1, ESLint 9.39.5 and TypeScript 5.9.3. Manifest and lockfile dependency declarations matched. Dependency files stayed unchanged. The build produced no framework warnings in the verified run. The Node test runner emitted its existing ESM type-detection notice.

Run `npm audit` and `npm audit --omit=dev` in the BILLY checkout on a registry-connected host. The unavailable reports leave both production and development advisory status unverified. The installed Next version is above the patched version in [the November vendor advisory set](https://nextjs.org/blog/november-2026-security-release), which covers only that set.

## Security, rendering and accessibility

| Severity | Finding and evidence | Remediation or release impact |
| --- | --- | --- |
| Critical | The development cookie resolves to a process-local session, and Gateway calls use a shared development bearer. Production disables the development routes. [Session gate](../src/lib/bff-session.ts) · [Gateway client](../src/lib/gateway-chat.ts) | **Public release blocked.** Phase 06 needs per-user sessions, distinct Gateway user and tenant identity, and resource-ownership verification. |
| High | Full and production advisory requests failed access to npm's bulk audit endpoint. | **Release evidence blocked.** Obtain both reports and disposition findings against the locked dependency graph. |
| Medium | JSON handlers buffered whole request bodies and accepted arbitrary media types. The login throttle accepted a caller-controlled forwarding header as its key. | Fixed. Authentication and same-origin checks precede bounded JSON reads. Caps are 4 KiB for conversation writes, 8 KiB for login and 64 KiB for completion, with a five-second read deadline. The single development account uses one local throttle bucket. [Body reader](../src/lib/request-body.ts) · [Login](../src/app/api/dev-session/route.ts) |
| Medium | Restricted API responses had uneven cache directives. Upstream error codes were passed through without an allowlist. | Fixed. API routes apply private/no-store/no-transform. REST errors expose normalized text and allowlisted public codes. Production smoke tests observed the API cache and frame headers. [Next config](../next.config.ts) · [Gateway client](../src/lib/gateway-chat.ts) |
| Medium | Default Markdown processing could build a large or deeply nested tree. The local tokenizer rescanned unfinished comments. | Fixed. Long or overly deep/dense Markdown falls back to text. The tokenizer consumes unfinished comments once. Rendering tests verified safe URLs and disabled raw HTML. Brave observed no network requests for Markdown images. [Markdown limits](../src/components/chat/markdown-limits.ts) · [Tokenizer](../src/components/chat/code-highlighting.ts) |
| Medium | The expanded account control's accessible name omitted its visible label. Long sidebar navigation lacked a direct keyboard bypass. Unexpected render errors lacked a branded recovery UI. | Fixed from Lighthouse and manual inspection. The final mobile production Lighthouse snapshot passed all 27 checks, with Accessibility, Best Practices, SEO and Agentic Browsing each scoring 100. The name includes the visible text. Skip to chat was the first tab stop and focused the main landmark. Route recovery restored the welcome view after a malformed mocked payload with zero completion starts. [Account menu](../src/components/chat/account-menu.tsx) · [Chat shell](../src/components/chat/chat-shell.tsx) · [Recovery](../src/app/error-recovery.tsx) |
| Low | Deployment-specific CSP and TLS policy are unresolved. | Partial CSP denies framing, base URLs and objects. Nosniff, no-referrer, frame denial and camera/mic/geolocation restrictions are set. Phase 07 must validate a deployment-specific script/style/font/connect policy against hydration, appearance startup, optimized images and streaming. Enable HSTS only on the intended HTTPS production origin. |

Secrets stay on server paths. No sensitive `NEXT_PUBLIC` exposure or tracked environment secret was identified. `.env.local` and `.dev-auth/token` are ignored. An exact-value scan searched 272 server and static build files for the local BILLY access secret and development JWT, with zero matches. The check only reports counts. The dev cookie is HttpOnly and SameSite=Lax with a 30-minute lifetime. The dev issuer refuses production mode. The cookie intentionally supports loopback HTTP, which is a development assumption. The logout route revokes the server session and clears the cookie, and client ownership tests prevent stale protected state from returning.

The isolated production homepage returned 200. Preview, login/logout, model catalog, conversation resources and completion endpoints checked on that server returned 404. The browser fixtures exercised the production UI without contacting Platform. The final mobile Lighthouse snapshot reported no failing audits. Manual focus, touch and reflow observations support the WCAG 2.2 AA target. They do not establish formal conformance. Physical assistive technology, native browser zoom and device testing remain outstanding.

## Performance measurements

- The audit build's home HTML referenced 11 startup scripts, including appearance initialization. They totaled 810,736 raw bytes and 250,372 bytes when independently gzip-compressed offline. These are artifact sizes, not measured network transfer or paint time.
- Brave on the production loopback server rendered a 50-message BFF fixture with three 150-line code blocks, a 10-column table and a 2,200-character unbroken string. The mocked history response to final message DOM observation was 98 ms in one run. The transcript contained 1,993 descendant elements. Tables scrolled inside their wrapper. Six batches totaling 60 simulated token events were delivered over 100 ms. A separate position check measured 35.2 px before and after an incoming token while reading above the bottom.
- On Node 26.13.1, 20 tokenizer runs on a 19,500-character unfinished-comment fixture measured median 27.10 ms before and 0.043 ms after, with p95 39.85 ms and 0.058 ms respectively. A normal 18,000-character code fixture measured roughly 0.52 ms before and 1.06 ms after median in separate runs. A 40,000-character block used the existing plain-text path. These are local microbenchmarks, with no cross-device or memory claims.
- Source review confirmed memoized completed message rendering, cleanup for the stream reader, request ownership, ResizeObserver and shortcut/media listeners. Clipboard feedback uses no timers. DevTools heap retention, field latency and actual physical-device keyboard behavior remain unmeasured.

## Backend constraints

### History and reconciliation

Phase 05B.1 shipped the additive public contract documented in the [Platform history contract](../../platform/docs/contracts/history-pagination.md) and [Memory mapping](../../ai-platform/docs/contracts/memory-history-pagination.md). Phase 05B.2 adopts it through the [BILLY conversation BFF](../src/app/api/conversations/route.ts), [message BFF](../src/app/api/conversations/%5Bid%5D/messages/route.ts), and [Gateway client](../src/lib/gateway-chat.ts).

Conversation listing requests pages of 20 using the opaque `(updatedAt microseconds, id)` cursor; message opening requests the latest 50 using `latest=true`. The transcript exposes “Load earlier messages” only when a valid exclusive `nextBeforeSequence` exists. Both routes validate allowlisted query parameters and require the new page metadata; they never forward arbitrary query parameters. Search still covers loaded titles only. Conversation keyset paging is live, not snapshot-consistent: concurrent updates can move rows across page boundaries. BILLY deduplicates by ID and resets the page chain after local mutations, but it refreshes only after a local operation and cannot promise a stable view under unrelated concurrent changes.

**History release gate remains open pending runtime verification.** The BILLY code and tests target the committed backend contract, but this phase did not restart local Platform or AI Platform services. Verify latest 50 and subsequent earlier pages end-to-end through BILLY BFF → Platform Gateway → Orchestrator → Memory against isolated fixtures after deploying/restarting in dependency order (Memory, Orchestrator, Platform Gateway). Do not use live inference or mutate saved conversations for that verification. A Gateway response without valid page metadata fails closed instead of being shown as a latest page.

Interrupted-response reconciliation fetches the latest page and merges it with already loaded history by persisted message ID/sequence. Local partial content remains explicitly unconfirmed/interrupted when no persisted ID or guaranteed completion correlation can associate it with a server row. Content equality is not used as identity. Even a complete page reflects one query instant only; a server operation may commit later. Cancellation does not establish provider termination, zero usage or rollback. BILLY does not replay a completion.

Brave verified Phase 05B.2 with mocked BFF responses. The transcript opened at fixture messages 70–119, recovered from one failed earlier-page read, and loaded all 120 unique, chronologically ordered messages across two successful earlier requests. The first prepend moved the measured message anchor by approximately 0.1 CSS px. The sidebar loaded 45 unique conversations across three pages with one overlapping row. Switching conversations discarded a delayed earlier page, New Chat cleared the transcript continuation, and mocked sign-out cleared protected state. A mocked interrupted completion retained 100 previously loaded rows and the local prompt and partial response, with one completion request. Light desktop at 1440 px and dark mobile at 390 px matched the document width. These checks exercise BILLY with fixtures and leave the real service path unverified.

**High, release gate for end-to-end history reliability (runtime pending).** The public contract and frontend integration exist, but actual runtime compatibility with the currently running service versions has not been verified in this phase. Keep the gate open until the backend rollout and the above runtime checks pass.

Local Phase 05B.2 checks passed with 126 tests (119 at baseline), ESLint, the production build, standalone typecheck after build, and the Git whitespace check.

### Stop and accounting

The [BILLY completion route](../src/app/api/completions/route.ts) combines client disconnect with the Gateway deadline. The [Gateway controller](../../platform/services/api-gateway/src/interfaces/http/controllers/completion.controller.ts#L23) aborts on premature response close, and [releases admission in finally](../../platform/services/api-gateway/src/interfaces/http/controllers/completion.controller.ts#L119). The [Orchestrator](../../ai-platform/services/ai-orchestrator/src/application/use-cases/coordinate-chat-turn.use-case.ts#L506) passes cancellation into inference and checkpoints before emitting successful finish. [Inference](../../ai-platform/services/inference/src/application/use-cases/execute-inference.use-case.ts#L336) passes the signal to Model Gateway. The [Groq adapter](../../ai-platform/services/model-gateway/src/infrastructure/adapters/groq/groq-provider.adapter.ts#L154) uses the cancellation signal on its outbound request and checks it while reading. [Model Gateway accounting](../../ai-platform/services/model-gateway/src/application/use-cases/dispatch-model.use-case.ts#L770) captures failed/cancelled attempts, with token counts only when reported by the provider.

**Medium, documented limitation and Phase 07 verification item.** A browser-side Stop does not establish provider termination, zero tokens, or rollback of a turn that already committed. Runtime proxy disconnect propagation, provider behavior, checkpoint and usage settlement must be verified separately with operator authorization.

### Other limitations

- Loaded-title-only search is an acceptable documented limit. Full-history search depends on a public service contract.
- The bounded lexical tokenizer is an acceptable tradeoff. It can miss richer grammar constructs, and unknown languages stay plain text.
- Physical mobile keyboard, macOS chord execution and assistive technology coverage are follow-up device checks. Brave emulation covers responsive layout and the local keyboard path.
- Registry policy updates wrap model and audit writes in a [unit of work](../../ai-platform/services/model-registry/src/application/use-cases/update-routing-policy.use-case.ts#L51). Other admin use cases, including [canonical model creation](../../ai-platform/services/model-registry/src/application/use-cases/create-canonical-model.use-case.ts#L31), visibly save and append separately. This is a medium backend operational risk. Confirm transactional behavior for intended production admin workflows independently. No Registry code was changed.

## CI and release gates

[CI](../.github/workflows/ci.yml) runs on main and feature-branch pushes and pull requests with Node 24 LTS, SHA-pinned checkout and setup, npm caching, a read-only token and superseded-run cancellation. It uses `npm ci`, then tests, lint, build and typecheck in order. Production findings at moderate or above and full-tree findings at high or above fail CI. An unreachable audit endpoint also fails its step. The workflow uses no service origins or credentials. A fresh build requires GitHub/npm access and egress to `fonts.googleapis.com` and `fonts.gstatic.com` for the existing Geist setup. YAML parsing and expected steps were checked locally. Remote dependency installation, audit results and runner egress remain to be verified after push.

Phase 05B.2 implements the frontend pagination integration but does not close the history release gate until Gateway-to-Memory runtime checks pass on updated local services. Public production release remains blocked on per-user authentication and isolation and connected dependency audit evidence. Phase 06 should cover session issuance, expiry and revocation, secure cookies, CSRF enforcement, Gateway token exchange, tenant scoping and cross-account resource tests. Phase 07 should verify TLS, deployment CSP, authenticated no-store semantics, proxy streaming, and disconnect and accounting behavior.
