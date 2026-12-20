# ChatDS

A self-hosted, multi-user chat application with canonical Markdown storage, multi-provider LLM support, and a privacy-first architecture.

ChatDS is built on one principle: **the workspace belongs to the user**. Conversations are human-readable Markdown files, the model and provider are replaceable, and every piece of persistent state lives under a single `data/` directory you control.

- **Markdown is canonical** — conversations are structured Markdown you can read, edit, and back up
- **Server-owned generation** — the server runs the LLM lifecycle; the browser is a thin observer
- **Local-first** — one process, one host, no cloud dependencies
- **Multi-user** — per-user directories, server-side sessions, strict authorization
- **Provider-agnostic** — llama.cpp and any OpenAI-compatible endpoint
- **Grounded** — optional offline library: the model searches a `kiwix-serve` instance (Wikipedia and friends) and answers from what it read, with the lookup kept in the transcript

> **Scope:** this build covers the 14 core phases in `.Phases/`. Of the five
> proposed extensions in `PLAN.md`, the media viewer, regenerate/edit, the
> tool-use framework and the offline library (kiwix-serve) are implemented;
> web browsing/search and auto compaction are **not**.

## Requirements

- Node.js 22 (`engines` and `.nvmrc`)
- npm 10+
- A local [`llama-server`](https://github.com/ggml-org/llama.cpp) or another OpenAI-compatible endpoint (optional at first start)

## Quick start

```bash
npm ci
cp .env.example .env          # edit if needed
npm run user:create -- --username admin --admin   # password from prompt or stdin
npm run dev                   # Vite on http://localhost:5173, API on :3000
```

Open http://localhost:5173 and sign in. For a production build:

```bash
npm run build
npm start                     # serves dist/client and /api on PORT
```

`npm run user:create` reads the password from an interactive prompt (or stdin when piped) — never from argv, so it never lands in shell history or `ps`.

### Connecting a model

On first start ChatDS bootstraps `data/_system/providers.json` from `LLAMA_BASE_URL` (and optional `LLAMA_API_KEY`). After that the file — or the admin UI — is authoritative:

```json
{
  "version": 1,
  "providers": [
    {
      "id": "local",
      "name": "Local llama.cpp",
      "kind": "openai-compatible",
      "baseUrl": "http://localhost:8080",
      "apiKey": null,
      "timeoutMs": 120000,
      "contextTokens": 4096,
      "capabilities": { "vision": false, "reasoning": true }
    }
  ]
}
```

`providers.json` contains secrets at rest (mode `0600`, document your backups as secret). API keys are write-only: no API response ever contains them.

## Data layout

All persistent state lives under `DATA_DIR` (default `./data`). Top-level entries are a canonical UUID (a user), `_system`, or `.gitkeep` — anything else is ignored and logged, never deleted.

```text
data/
├── <user-uuid>/
│   ├── user.json                        account record
│   ├── chats/<conversation-uuid>.md      CANONICAL conversations
│   ├── attachments/<attachment-uuid>/    blob + meta.json
│   └── index/chats.json                  derived, deletable, rebuildable
└── _system/
    ├── users.index.json                  derived username → uuid map
    ├── sessions/<sha256>.json            disposable sessions
    ├── generations/<uuid>.json           disposable generation checkpoints
    ├── providers.json                    provider config incl. secrets
    ├── settings.json                     admin settings
    └── audit/<yyyy-mm>.jsonl             append-only admin audit log
```

Deleting `data/<user-uuid>/` deletes that user and all their content. Deleting `index/` or `_system/sessions/` never loses a conversation. POSIX permissions are directories `0700`, files `0600`.

## Conversation format

`formatVersion: 1` Markdown, frozen. Front matter has exactly four ordered keys, and messages are delimited by HTML comments:

```markdown
---
formatVersion: 1
title: 'Trip planning'
createdAt: '2026-09-11T17:03:12.000Z'
updatedAt: '2026-09-11T17:05:40.512Z'
---

<!-- cc:system id=6f1c… -->

You are a concise assistant.

<!-- cc:user id=0b7e… attachments="a1f2…,c93d…" -->

What's in these photos?

<!-- cc:reasoning id=9d44… -->

The user attached two images…

<!-- cc:assistant id=9d44… status=complete provider="local" model="qwen3-8b-q4_k_m" -->

The first photo shows…
```

A malformed file is never repaired, truncated, or deleted by the application: it stays listed with `malformed: true`, loading it returns `CONVERSATION_MALFORMED`, and deleting it is allowed. See `.Phases/00-contracts.md` §3 for the complete grammar.

## API

JSON only (except SSE and attachment bytes). Every route has a strict schema that rejects unknown fields; every response is an explicit DTO. Errors always use:

```json
{ "error": { "code": "VALIDATION", "message": "Human-readable and safe", "details": {} } }
```

| Area          | Routes                                                                                                                         |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Health        | `GET /api/health`                                                                                                              |
| Auth          | `GET /api/auth/session`, `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/auth/register`, `POST /api/auth/password` |
| Conversations | `GET/POST /api/conversations`, `GET/PATCH/DELETE /api/conversations/:id`                                                       |
| Generations   | `POST /api/generations`, `GET /api/generations/:id`, `GET /api/generations/:id/stream`, `POST /api/generations/:id/cancel`     |
| Catalogue     | `GET /api/providers`, `GET /api/models`                                                                                        |
| Attachments   | `POST /api/attachments`, `GET /api/attachments/:id`, `GET /api/attachments/:id/content`, `DELETE /api/attachments/:id`         |
| Admin         | `/api/admin/users`, `/api/admin/providers`, `/api/admin/settings`, `/api/admin/audit`, `/api/admin/maintenance/index-rebuild`  |

Streaming uses SSE: `text/event-stream`, no compression, `X-Accel-Buffering: no`, monotonic event ids, a `: ping` heartbeat every 15 s, `Last-Event-ID` replay within a bounded ring buffer, and a `resync` event with the full snapshot when the client falls behind.

## Security

- Server-side sessions: only the SHA-256 of the cookie token is stored; rotate on login and on privilege change; revoke all sessions on disable, demotion, password change, or deletion.
- CSRF synchronizer token on every state-changing route; login and registration require a same-origin request.
- Argon2id password hashing via `@node-rs/argon2`.
- Authorisation at the service boundary: cross-user access is always `404`, never `403`.
- SSRF protection with per-request DNS resolution, full address classification, and socket pinning to the checked address; redirects are not followed.
- Strict CSP, `nosniff`, sandboxed attachment responses, no raw HTML in rendered Markdown.
- Rate limits on login, registration, password change, generation start, uploads, and admin mutations.
- Bounded resources: JSON body size, attachment sizes and quotas, provider response caps, SSE connections per user and globally, concurrent generations per user.

See [SECURITY.md](SECURITY.md) for the review, accepted exceptions, backup/restore, and limits.

## Limits (defaults)

| Limit                             | Default     | Variable                              |
| --------------------------------- | ----------- | ------------------------------------- |
| JSON body                         | 1 MiB       | `JSON_BODY_LIMIT_BYTES`               |
| Attachment size                   | 10 MiB      | `MAX_ATTACHMENT_SIZE`                 |
| Attachments per message           | 10          | `MAX_ATTACHMENTS_PER_MESSAGE`         |
| Attachment bytes per user         | 100 MiB     | `MAX_TOTAL_ATTACHMENT_BYTES_PER_USER` |
| Inlined text per attachment       | 32 KiB      | `MAX_INLINED_TEXT_BYTES`              |
| Concurrent generations per user   | 2           | `MAX_CONCURRENT_GENERATIONS_PER_USER` |
| SSE connections per user / global | 100 / 500   | `MAX_SSE_PER_USER`, `MAX_SSE_GLOBAL`  |
| Provider response                 | 16 MiB      | `MAX_PROVIDER_RESPONSE_BYTES`         |
| SSE replay window                 | 2000 events | `SSE_REPLAY_EVENTS`                   |

## Scripts

```bash
npm run dev             # server + client
npm run build           # client then server
npm start               # production server
npm run typecheck       # strict TypeScript, server and client
npm run lint            # ESLint 9 flat config
npm run format:check    # Prettier
npm test                # Vitest (unit + integration)
npm run test:e2e        # Playwright
npm run verify          # build, start the real server, exercise HTTP + Markdown
npm run user:create     # first admin / additional accounts
npm run index:rebuild   # rebuild derived conversation indexes
npm run probe:provider  # probe a live llama.cpp server into docs/provider-notes.md
npm run test:load       # Node SSE load probe
npm run backup          # tar (optionally age-encrypted) backup of data/
```

## Deployment notes

- **Single process only.** Locks, rate limits, and generation coordination are in-process; multi-process or multi-host deployment is unsupported.
- Terminate TLS in a reverse proxy. In production session cookies are `Secure`, so plain HTTP will not keep you signed in.
- Back up all of `data/`; `index/` is derived. Backups contain `providers.json` (secrets) and user content.
- Attachments are not virus-scanned. Treat uploads as untrusted content and run the service behind a proxy that enforces its own limits.
- `npm run test:load` is a manual probe, not a blocking CI job.

## Project layout

```text
server/          Express 5 API, storage, providers, generations, HTTP layer
shared/          API DTOs and constants shared by client and server
src/             React 19 + Vite client
tests/           Vitest unit/integration tests + Playwright E2E
scripts/         CLI tools, verification, probe, backup, load
docs/            design, provider notes, component docs, build report
.Phases/         the specification this build follows
```

## Images

Image attachments render as thumbnails in the transcript. Click one to open it
full-window; arrow keys move through the images in that message, Escape closes
and returns you to the thumbnail.

## Verification status

All quality gates (format, lint, typecheck, 173 tests, build, `verify`, browser E2E, production audit) pass on this checkout. Live llama.cpp behaviour is **UNVERIFIED** — no endpoint was available; see [docs/provider-notes.md](docs/provider-notes.md) and [docs/BUILD-REPORT.md](docs/BUILD-REPORT.md) for what was and was not proven.

## License

MIT — see [LICENSE](LICENSE).
