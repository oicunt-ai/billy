# BILLY

BILLY is OICUNT's locally demonstrated AI chat application. It offers authenticated, persistent conversations over seven selectable models from Groq, Google and NVIDIA NIM. Provider availability and free quotas can change; no unlimited inference or public production deployment is claimed.

## User experience

BILLY supports streamed responses, stop generation, multi-turn history, model switching, saved conversation navigation and pagination, rename, pin and delete, draft recovery, account settings and daily usage display. Completed responses show provider-reported token details in an accessible popover and flag responses that reached the output limit. The interface supports desktop and mobile layouts, keyboard navigation, accessible controls and light, dark or system appearance.

## Architecture and security

Next.js App Router and React render the interface. Server-side BFF routes call only the public Platform Gateway; the browser never receives provider API keys or Gateway access tokens. Platform Identity supplies OAuth 2.0/OIDC authentication. BILLY binds the authorization callback to the initiating browser session, seals server-side session records, checks session liveness during long streams, and revokes access on sign-out. The local development issuer is an explicit development-only option. Conversations and usage are owned by Platform and AI Platform services, not by the browser.

~~~text
Browser -> BILLY BFF -> Platform Gateway -> AI Platform -> provider
~~~

See [production authentication](docs/identity-authentication.md) for the OICUNT Accounts profile and deployment requirements.

## Model catalog

The selector reads the Gateway catalog dynamically. No model list is hardcoded in the frontend.

| Provider | Selectable models |
| --- | --- |
| Groq | GPT-OSS 20B, GPT-OSS 120B, Qwen 3.8 27B |
| Google | Gemini 3.5 Flash Lite, Gemma 4 31B, Gemma 4 26B |
| NVIDIA NIM | Laguna XS 2.1 |

Gemini 4 Hydrogen, Gemini 3.8 Flash, GLM 5.3 Flash and Kimi K2.6 remain in maintenance and are excluded from new execution. Prior local checks found Google HTTP 503 responses for the first two, a GLM streaming timeout, and no Kimi entry in the authenticated NVIDIA catalog. Earlier local phases live verified the seven selectable models; this does not guarantee future provider availability.

## Local Windows demonstration

Arrange platform, ai-platform and billy as siblings in a directory named OICUNT. The tracked launcher source is [scripts/oicunt-dev.ps1](scripts/oicunt-dev.ps1); copy it into the parent directory before use. Install Node.js, pnpm, npm and Docker Desktop, install each repository's dependencies from its lockfile, build Platform and AI Platform, and configure only the ignored environment files: platform/.env, ai-platform/.env, and billy/.env.local. Add provider keys to ai-platform/.env only. Register models through AI Platform's signed Model Registry scripts; see its providers/README.md.

From the OICUNT parent directory:

~~~powershell
Copy-Item .\billy\scripts\oicunt-dev.ps1 .\oicunt-dev.ps1 -Force
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\oicunt-dev.ps1 start
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\oicunt-dev.ps1 status
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\oicunt-dev.ps1 stop
~~~

Open http://127.0.0.1:3100 after start reports readiness. Logs are under .oicunt-dev/logs. Repeated start reuses owned processes; stop preserves Docker containers and volumes. If startup fails, read launcher-errors.log and the affected service log, resolve the reported port or dependency issue, then rerun start. See [local startup](docs/local-startup.md) for prerequisites, environment configuration, explicit migrations, model registration, service order and troubleshooting. The tracked BILLY copy is the sole maintenance source; keep the parent runtime copy identical to it.

## Verification

~~~powershell
npm ci
npm test
npm run lint
npm run typecheck
npm run build
npm audit --omit=dev
~~~

BILLY uses npm; Platform and AI Platform use pnpm. See [.github/workflows/ci.yml](.github/workflows/ci.yml) for the checks run on pull requests. Local build and test results are evidence of the current checkout, not production availability. AI Platform also contains experimental agent, MCP, document-processing and embedding components outside BILLY's core runtime; see [local startup](docs/local-startup.md) for the supported local scope and known limitations.
