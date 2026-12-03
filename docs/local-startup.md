# OICUNT local Windows stack

This guide describes the supported local demonstration of BILLY with the
Platform and AI Platform repositories. It is not a production deployment
guide.

The tracked launcher source is
[`../scripts/oicunt-dev.ps1`](../scripts/oicunt-dev.ps1). The three
repositories are expected to be siblings:

```text
OICUNT/
  oicunt-dev.ps1       copied from billy/scripts/oicunt-dev.ps1
  DEV-STARTUP.md       optional local copy of this guide
  platform/
  ai-platform/
  billy/
```

## 1. Prerequisites

- Windows 10/11 with PowerShell 5.1 or later.
- Node.js 22 LTS or newer. The repositories require Node.js 20+; the local
  verification used Node.js 24.
- pnpm 12 (the package manager is pinned in Platform and AI Platform) and
  npm 10+.
- Git.
- Docker Desktop with Linux containers and Docker Compose v2.
- Loopback ports available for Platform Identity (`8091`), Usage (`8090`),
  API Gateway (`3000`), AI Platform (`3001`-`3005`), BILLY (`3100`),
  PostgreSQL (Compose default `5433`) and RabbitMQ (`5672`, management
  `15672`).
- For real provider calls: Groq, Google AI Studio and NVIDIA NIM API keys
  with access to the selected models. Free-tier availability and quotas are
  controlled by the providers.

## 2. Launcher distribution

The OICUNT parent directory is not a Git repository. The canonical launcher
source therefore lives inside the BILLY repository and must be copied to the
parent directory before use. From the parent directory:

```powershell
Copy-Item .\billy\scripts\oicunt-dev.ps1 .\oicunt-dev.ps1 -Force
```

Treat the tracked BILLY file as the only maintenance source. After every
launcher update, copy it again and verify the hashes match:

```powershell
(Get-FileHash .\oicunt-dev.ps1 -Algorithm SHA256).Hash
(Get-FileHash .\billy\scripts\oicunt-dev.ps1 -Algorithm SHA256).Hash
```

Do not edit the parent copy independently.

## 3. Install and build

Run each command in the repository it names:

```powershell
cd .\platform
pnpm install --frozen-lockfile
pnpm build

cd ..\ai-platform
pnpm install --frozen-lockfile
pnpm build

cd ..\billy
npm ci
```

BILLY runs through its Next.js development server, so a production build is
not required just to start the local stack. Run `npm run build` when
verifying the release.

## 4. Environment configuration

Create ignored environment files from the committed examples:

```powershell
Copy-Item .\platform\.env.example .\platform\.env
Copy-Item .\ai-platform\.env.example .\ai-platform\.env
Copy-Item .\billy\.env.example .\billy\.env.local
```

Then configure, without committing any value:

- **Platform `platform/.env`** - PostgreSQL connection settings, RabbitMQ
  URL, the shared `INTERNAL_SERVICE_TOKEN`, Identity issuer/client/session
  values, and Usage database/admission settings. Identity, Gateway and BILLY
  must agree on issuer, resource/audience, client ID, redirect URI and logout
  URI.
- **AI Platform `ai-platform/.env`** - the same PostgreSQL and RabbitMQ
  settings, the same `INTERNAL_SERVICE_TOKEN`, Model Gateway outbox settings,
  and `GROQ_API_KEY`, `GEMINI_API_KEY` and `NVIDIA_API_KEY`. Provider keys
  belong only in this file. The launcher forwards them only to the Model
  Gateway process.
- **BILLY `billy/.env.local`** - the Platform Gateway URL, OIDC client
  settings and either the production-profile session database and encryption
  key or the explicit development-auth values. The development issuer is
  development-only; production authentication is documented in
  [identity-authentication.md](identity-authentication.md).

Never commit `.env`, `.env.local`, `.dev-auth/`, tokens, keys or session
material. The repositories ignore these paths; keep them that way.

## 5. Database migrations

Start the existing PostgreSQL and RabbitMQ containers first (from the
AI Platform repository root, which owns the Compose file):

```powershell
docker compose -f .\infrastructure\docker\docker-compose.local.yml up -d
docker inspect --format='{{.State.Health.Status}}' oicunt-postgres-local
docker inspect --format='{{.State.Health.Status}}' oicunt-rabbitmq-local
```

Migrations are explicit. The launcher does not run them. Apply each owning
service's migration before expecting readiness. Platform commands are run
from the Platform root with the authorized database credentials available in
the environment; AI Platform commands load its root `.env`.

```powershell
# Platform: Identity framework schema, then OICUNT policy schema
pnpm --filter @oicunt/service-identity migrate framework
pnpm --filter @oicunt/service-identity migrate policy

# Platform: Usage schema
pnpm --filter @oicunt/service-usage migrate

# AI Platform: Model Registry, Memory and Model Gateway outbox schemas
cd ..\ai-platform
pnpm --filter @oicunt-ai/service-model-registry migrate
pnpm --filter @oicunt-ai/service-memory migrate
pnpm --filter @oicunt-ai/service-model-gateway migrate
```

For BILLY's production-profile session store, apply
[`db/001_bff_auth.sql`](../db/001_bff_auth.sql) once to the dedicated
`billy_sessions` database with a separate migration owner. Startup checks the
schema and never applies DDL. The development-auth profile does not use this
database.

Back up local data before applying migrations. Never reset Docker volumes as
part of normal startup.

## 6. Model registration

Registration uses the signed Model Registry API; do not edit Registry tables
directly. With the stack running and the Registry reachable at
`http://127.0.0.1:3001`, run from `ai-platform`:

```powershell
node --env-file=.env scripts/register-groq-catalog.mjs <actor-id>
node --env-file=.env scripts/register-google-catalog.mjs <actor-id>
node --env-file=.env scripts/register-nvidia-catalog.mjs <actor-id> poolside/laguna-xs-2.1
```

The scripts verify provider-visible IDs and limits where applicable, resume
partial registrations, reject conflicting versions or targets, and are
idempotent. The resulting catalog is:

- **7 selectable models** - Groq GPT-OSS 20B, GPT-OSS 120B and Qwen 3.8 27B;
  Google Gemini 3.5 Flash Lite, Gemma 4 31B and Gemma 4 26B; NVIDIA Laguna
  XS 2.1.
- **4 maintenance models** - Gemini 4 Hydrogen and Gemini 3.8 Flash (prior
  provider HTTP 503 responses), GLM 5.3 Flash (streaming timeout in earlier
  prototype checks) and Kimi K2.6 (absent from the authenticated NVIDIA
  catalog).

Maintenance entries are excluded from new execution. Preserve that status
until new provider evidence supports a change. See
`ai-platform/providers/README.md` for provider-specific details.

## 7. Start, inspect and stop

From the OICUNT parent directory:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\oicunt-dev.ps1 start
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\oicunt-dev.ps1 status
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\oicunt-dev.ps1 stop
```

Start order is Usage, Identity, the five AI Platform services, the Platform
API Gateway, then BILLY. The launcher starts or reuses the PostgreSQL and
RabbitMQ containers, checks readiness in dependency order, owns the
application process trees, and rejects an occupied port without terminating
the unrelated process. Repeated `start` reports the running stack. `stop`
requests graceful shutdown in reverse order and preserves Docker containers
and volumes.

BILLY is ready at <http://127.0.0.1:3100> when `status` reports the stack
ready. Health endpoints are available at `3000`-`3005` (`/healthz` and
`/readyz` where implemented) and at `8090`/`8091`.

## 8. Logs, state and troubleshooting

Runtime state and logs live in the parent `.oicunt-dev/` directory:

- `.oicunt-dev/logs/launcher-errors.log`
- `.oicunt-dev/logs/*.log` (AI Platform labels its five services)
- `.oicunt-dev/pids.json` and `.oicunt-dev/startup-result.txt`

Inspect the launcher error log and the named service log, resolve the reported
port, dependency or environment problem, then rerun `start`. The launcher
does not run migrations, seed data, register models or make inference
requests.

Keep `.oicunt-dev/`, logs, credentials, database volumes and local
environment files out of Git.

## 9. Verification

```powershell
# Platform and AI Platform
pnpm verify
pnpm audit --prod

# BILLY
npm test
npm run lint
npm run typecheck
npm run build
npm audit --omit=dev
```

Platform and AI Platform also expose opt-in PostgreSQL integration suites.
Use an isolated, disposable database; never point them at retained local
data. See each repository's development guide for the exact environment
variables.

## 10. Scope and known limitations

BILLY's core runtime uses the Platform Gateway, Identity, Usage, Model
Registry, AI Orchestrator, Memory, Inference and Model Gateway. The AI
Platform repository also contains agent, MCP, document-processing and
embedding components that are experimental extensions outside BILLY's core
chat path.

The local stack has been functionally verified, but it is not publicly
deployed. Provider availability, free quotas, latency and model behavior can
change without notice. The project does not guarantee free inference,
production-scale capacity or complete automated browser coverage. Deployed
TLS/proxy behavior, real provider settlement and production load remain
future verification work.
