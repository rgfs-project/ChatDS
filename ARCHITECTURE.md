# Architecture

ChatDS is a single-process, single-host, multi-user chat application. This document describes how the pieces fit together and where each invariant is enforced.

Guiding principle: **the workspace belongs to the user; the model/provider is replaceable; Markdown is canonical; generation is server-owned; the browser is not trusted; `data/` is the persistent boundary.**

## 1. Boundaries

```text
browser (thin client)
   │  JSON + SSE, session cookie, CSRF header
   ▼
Express 5 HTTP layer  ──  auth, CSRF, rate limits, strict schemas, DTOs
   │
   ├── generation manager  (in-memory state, checkpoints, replay)
   ├── provider registry   (model cache, SSRF + pinned HTTP client)
   └── storage layer       (paths, atomic writes, locks, Markdown, index, users, sessions, attachments)
   │
   ▼
DATA_DIR/  (canonical Markdown + JSON; derived indexes and disposable state)
```

No request-controlled string ever becomes a filesystem path component. The user directory always comes from the server-side session (or `LOCAL_USER_ID` in pre-auth mode).

## 2. Module map

| Path                              | Responsibility                                                          |
| --------------------------------- | ----------------------------------------------------------------------- |
| `server/config.ts`                | One validated configuration at boot; fails fast with a list of problems |
| `server/logger.ts`                | Structured JSON logs with a secret-name redaction list                  |
| `server/errors.ts`                | `AppError`, the canonical error contract, HTTP status mapping           |
| `server/storage/paths.ts`         | The only path constructor; UUID validation and `DATA_DIR` containment   |
| `server/storage/fsAtomic.ts`      | Temp → fsync → rename → parent fsync; temp cleanup; JSON helpers        |
| `server/storage/locks.ts`         | In-process keyed mutex                                                  |
| `server/storage/markdown.ts`      | Pure `formatVersion: 2` parser/serializer (reads 1)                     |
| `server/tools/*`                  | The tools a reply may call, and the kiwix-serve client                  |
| `server/net/openValidated.ts`     | One pinned, SSRF-checked outbound request                               |
| `server/storage/chatIndex.ts`     | Derived index with dirty marker, rebuild, atomic replacement            |
| `server/storage/conversations.ts` | Conversation CRUD under lock, timestamps, index upkeep                  |
| `server/storage/users.ts`         | `user.json`, derived username index, Argon2id                           |
| `server/storage/sessions.ts`      | Hashed-token sessions, idle/absolute expiry, revocation                 |
| `server/storage/settings.ts`      | Admin settings + append-only audit store                                |
| `server/storage/attachments.ts`   | Streaming upload, content sniffing, quotas, linking, GC                 |
| `server/providers/ssrf.ts`        | URL policy, IP classification, DNS resolution + address pinning         |
| `server/providers/client.ts`      | OpenAI-compatible HTTP/SSE client using `node:http` with pinned lookup  |
| `server/providers/registry.ts`    | `providers.json`, model cache, validation of `(providerId, modelId)`    |
| `server/generations/prompt.ts`    | Server-side prompt assembly, token estimate, context truncation         |
| `server/generations/manager.ts`   | Generation state machine, SSE replay/resync, checkpoints, recovery      |
| `server/http/*`                   | Middleware (auth, CSRF, rate limit, headers), validation, DTOs, routers |
| `server/app.ts`                   | Express wiring, static client serving, 404 + error handlers             |
| `server/runtime.ts`               | Builds storage + providers + generations + app without binding a socket |
| `src/*`                           | React client: shell, transcript, composer, state layer, admin           |

## 3. Durable writes and locking

- **Atomic write:** `.<name>.<8 hex>.tmp` in the same directory → write → `fsync(file)` → `rename` over target → `fsync(parent)` where supported. On Windows directory fsync is unavailable and rename-over-existing is used as-is; this is documented rather than hidden.
- **Startup cleanup:** only files matching the temp pattern are removed; nothing else is ever deleted.
- **Locks:** one per conversation (`user/conversation`), per attachment, for the user registry, and one write queue per derived index. Every canonical mutation holds the relevant lock. Locks are process-local, which is why multi-process deployment is unsupported.
- **Canonical vs derived:** `chats/*.md`, attachment `blob` + `meta.json`, `user.json`, `providers.json`, `settings.json`, and `audit/` are canonical. `index/`, `users.index.json` are derived. `sessions/` and `generations/` are disposable.

## 4. Conversation format and storage

`formatVersion: 2` is current and `1` is still read: version 1 files have no tool blocks, and a conversation is written back as the version it was read as. The parser is strict: exactly four ordered front-matter keys, a delimiter grammar with typed attributes, UUID ids, reasoning blocks immediately followed by their assistant, tool blocks in a run that ends on the assistant turn they fed, and an escaping rule for content lines that look like delimiters. `serialize(parse(serialize(x))) === serialize(x)`; property-style random round-trip tests back that up.

Reading a malformed file returns `CONVERSATION_MALFORMED` with a reason and line; the file is never rewritten, truncated, or deleted. Deleting a malformed conversation is allowed. The index records `malformed: true` and salvages the title when possible.

**Timestamps.** `createdAt` is immutable; `updatedAt` is set by storage on every canonical mutation. Client-supplied values are rejected by strict schemas.

**Titles.** New conversations are `"New conversation"`. After the first completed assistant reply the title becomes the first user message truncated to 60 characters at a word boundary. An explicit rename disables that (the title is no longer `"New conversation"`).

**Deletion order.** Markdown first, then the index entry, then linked attachments. A late assistant write for a deleted conversation is discarded and logged, never resurrected.

## 5. Generation lifecycle

```text
pending ──► streaming ──► completed
                     ├──► cancelled      (user cancel, privilege loss)
                     ├──► failed         (provider error, assembly error)
                     ├──► timed_out      (provider timeout)
                     └──► interrupted    (only written at restart recovery)
```

- One guarded `finalize()` moves a generation to exactly one terminal state; late provider chunks after a terminal state are dropped.
- The user message is appended to canonical Markdown (and attachments linked) under the conversation lock **before** `202` is returned.
- The assistant block (and any reasoning block) is written **exactly once**, at the terminal transition, by a single writer that first checks whether a block with that id already exists.
- **Regenerate and edit** both rewind the canonical Markdown to the last `user` block under the same per-conversation start lock as a normal send: `POST /api/generations/regenerate` keeps the prompt, `POST /api/generations/edit-last` replaces its text. Every block after that prompt is dropped, prompt assembly and its preflight run against the rewound history, and only then does a new generation begin with the existing user message id and a fresh assistant id. A conversation therefore never holds two answers to one question, and a refused preflight leaves the transcript untouched.
- Observers are SSE subscribers only. Closing a connection removes the subscriber; it never cancels the generation.
- `cancel()` aborts the provider request and finalises as `cancelled`; a concurrent provider completion loses the `finalized` race and cannot write twice.
- **Checkpoints:** `_system/generations/<uuid>.json` is written atomically on every state transition and at `GENERATION_CHECKPOINT_MS` (default 1 s) while streaming — never per token.
- **Restart policy:** before the server accepts requests, every non-terminal checkpoint is turned into one `interrupted` assistant write (idempotent: an existing block id is skipped), then the checkpoint is marked terminal.
- **Replay:** a ring buffer of the last `SSE_REPLAY_EVENTS` events per generation. `Last-Event-ID` inside the window replays the gap; an older or unknown id produces one `resync` event with the full snapshot. Terminal generations resync and close.
- **Cleanup:** terminal generations are evicted after `GENERATION_RETENTION_MS`; at most 500 records are retained in memory.

## 5a. Tools

A reply may look something up before it answers. The tools are built per generation from stored settings, so an admin turning the library off stops the next reply without a restart; with no library configured, no `tools` are sent and the provider call is the plain one it always was.

- **The model asks, the server decides.** The specs went out with the request; the provider's `tool_calls` come back as a name and a JSON argument string. Only a name in the registry runs (INV-32); anything else returns an error result the model can read, so a confused model cannot fail the reply.
- **The loop is bounded.** At most `LIMITS.toolRounds` (4) rounds and `LIMITS.toolCallsPerRound` (6) calls per round. Text the model already wrote stays; at the budget the reply ends with what it has.
- **The first tool is the offline library.** `kiwix_search` reads kiwix-serve's public `/search?...&format=xml` feed and `kiwix_read` fetches `/raw/<book>/content/<path>`, then strips the article to its paragraphs. Both go through the same pinned, SSRF-checked request as provider calls, under the provider host policy: a LAN `kiwix-serve` needs `ALLOW_PRIVATE_PROVIDER_HOSTS`, exactly like a LAN model server. Book selection is `books.name` when an admin named them, else the busiest language in the library's OPDS catalog.
- **What happened is durable.** Each call becomes a `tool` block before the assistant block it fed, so the transcript shows "Searched the library for “x”" after a reload, and the client renders it from the same DTO it renders reasoning from (INV-33). The result body is not stored: the article text exists once, in the reason the model wrote.

## 6. Prompt assembly

Only canonical storage feeds the model. System blocks first, then user/assistant bodies in order; reasoning blocks are never sent back. Assistant blocks with an empty body are skipped. Text attachments are inlined as fenced blocks labelled with the filename; images become OpenAI-style image parts only when the provider/model has `vision` (otherwise the request fails with `MODEL_CAPABILITY_UNSUPPORTED` before anything is persisted).

Budget = model context length (`/v1/models` advertises `context_length`, else provider `contextTokens`, else `DEFAULT_CONTEXT_TOKENS`) minus `MAX_OUTPUT_TOKENS`. Token counts use a conservative estimate of at least one token per three UTF-8 bytes, and 1024 tokens per image. If system messages + the newest user message do not fit, the request fails with `CONTEXT_TOO_LARGE` **before** the message is persisted. Otherwise the oldest whole messages are dropped until it fits; the newest message is never dropped.

## 7. Providers and SSRF

- A provider is `{ id, name, kind: "openai-compatible", baseUrl, apiKey?, timeoutMs, contextTokens?, capabilities }`. Invalid entries in `providers.json` are disabled and logged; they never crash startup.
- Models are keyed by `(providerId, modelId)`, treated as opaque strings, cached with a 60 s TTL, and refreshed on a miss. A failed refresh keeps the last good list (`stale: true`); a provider that never succeeded is `unavailable`. Discovery failures never block startup.
- Every generation re-validates the pair server-side (INV-18), including hidden models for non-admins.
- **SSRF:** http/https only, no URL credentials, no fragments. Link-local, cloud metadata, multicast, broadcast, unspecified, and documentation ranges are always blocked; private ranges require `ALLOW_PRIVATE_PROVIDER_HOSTS`; `PROVIDER_HOST_ALLOWLIST` optionally restricts hosts. DNS is resolved on every request, every answer is checked, and the socket `lookup` is pinned to the checked address so a second DNS answer cannot redirect the connection. Redirects are never followed. The same validation runs on provider create/edit.
- Provider errors are normalised to `PROVIDER_UNAVAILABLE`, `PROVIDER_ERROR`, `PROVIDER_TIMEOUT`, `MODEL_NOT_FOUND`, or `CONTEXT_TOO_LARGE`. Upstream bodies are never returned to the browser or written to logs.

## 8. Identity, sessions, authorization

- Accounts live in `data/<uuid>/user.json`; `_system/users.index.json` is derived and rebuilt when missing or unreadable. Usernames are 3–32 characters, `[a-z0-9_.-]`, case-insensitively unique under the registry lock.
- Passwords are Argon2id (`@node-rs/argon2`, memory 19 MiB, time cost 2, parallelism 1). `passwordHash` never leaves the storage layer.
- Sessions: 256-bit random token in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` in production). Only the SHA-256 is stored. Absolute and idle expiry are enforced on every request; the idle timestamp is refreshed at most once a minute. Tokens rotate on login and on privilege change; all sessions are revoked on disable, demotion, password change, or deletion.
- The user record is reloaded on every authenticated request, so role and status changes take effect immediately.
- Ownership is enforced in the service functions (they require `userId`), not only in routes. Cross-user access returns `404`.
- CSRF: a synchronizer token bound to the session, required as `X-CSRF-Token` on every non-GET route. Login and registration have no session yet, so they require a same-origin `Origin`/`Sec-Fetch-Site` instead.
- Rate limits (per process): login 5/15 min per IP and per username, registration 3/h per IP, password change 3/h per user, generation starts 30/min per user, uploads 30/min per user, admin mutations 60/min per admin.

## 9. Attachments

- `data/<uuid>/attachments/<attachment-uuid>/{blob,meta.json}`; ids are minted server-side and the display filename is never used in a path.
- Uploads stream to a temp file in the attachments directory with the size limit enforced while streaming; SHA-256 is computed as bytes arrive; `meta.json` is written last, so a directory without `meta.json` is an incomplete upload and is cleaned at startup.
- Types are decided by content: PNG/JPEG/WebP/GIF magic bytes for images, valid UTF-8 for text. SVG, HTML/XML, NUL-containing binaries, invalid UTF-8, and extension/Content-Type mismatches for images are rejected with `UNSUPPORTED_MEDIA_TYPE`. Image dimensions are checked against `MAX_IMAGE_PIXELS`.
- Lifecycle: pending → linked when a message referencing them is persisted → deleted after the conversation's Markdown. Pending attachments expire after `ATTACHMENT_PENDING_TTL`. Startup reconciliation links attachments referenced by Markdown and returns unreferenced linked ones to pending.
- Serving: sniffed `Content-Type`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox; default-src 'none'`, `Cache-Control: private`, `inline` only for raster images, `attachment` for text.
- Missing attachments are not malformed: the UI shows a placeholder and prompt assembly skips them with a warning.

## 10. Admin and audit

`/api/admin/*` is protected by a server-side `requireAdmin` that reads the role from the fresh user record. A single guard prevents demoting, disabling, or deleting the last active admin (`LAST_ADMIN`). Disabling, demoting, password reset, and deletion revoke sessions and terminate running generations. Provider secrets are write-only: the edit schema accepts `apiKey`, `clearApiKey`, or neither, and responses only expose `hasApiKey`.

Audit entries (`_system/audit/<yyyy-mm>.jsonl`) contain actor, action, target, timestamp, and outcome only — never secrets, passwords, or message content.

## 11. Client data layer

The client is a thin observer of server state.

- One request layer owns request lifecycle: an `AbortController` per request key, abort on supersession, deduplication of identical in-flight GETs, and stale-response rejection by sequence number (INV-23).
- Auth state is explicit (`unknown | authenticated | unauthenticated`). On cold start the session check, conversation list, and model catalogue load concurrently; results that arrive before an unauthenticated session resolves are discarded.
- Sending is optimistic: the user message appears immediately with a temporary id and is reconciled to the server's `userMessageId` from the `202`. A failure rolls it back with an error.
- A `401` flips auth to `unauthenticated` once, keeps the composer draft in memory, and returns to the same conversation after re-login.
- Server-owned generation is observed with `EventSource`, including `Last-Event-ID` reconnects and `resync`; reloading resumes `activeGenerationId` from the conversation DTO.
- Error boundaries exist at the shell, sidebar, and transcript levels with retry.

## 12. Rendering, focus, motion

- Markdown is rendered with `react-markdown` + `remark-gfm`, raw HTML disabled, URLs filtered (`javascript:`/`data:` stripped), links `rel="noopener noreferrer"` (INV-22). Code blocks scroll inside themselves and offer copy.
- The visual layer is graphite-first: near-black canvas, hairline separators, a docked composer pill, a raised user bubble, and one system-blue accent (`--accent`, `#0a84ff` dark / `#0071e3` light); focus and selection reuse it and no component paints a focus ring. Styles are split across `tokens.css`, `app.css`, `base.css`, `chat.css`, `overlays.css`, `admin.css` and `responsive.css`, imported through `app.css`; the light theme reuses the same geometry.
- The pane opens with a title bar: the conversation's own name, on the same 32px axis as the sidebar's brand row, with a `Conversation menu` holding Rename and Delete, so a chat keeps a handle on itself while the sidebar is a rail. Its underline is one line across the window: the pane draws its half with an inset shadow and the sidebar draws the other half with a pseudo-element at the same `--titlebar-h`, because the brand row's own box has to keep the geometry the rail transition depends on. The printed name echoes `#main-heading` and stays out of the accessibility tree, because the heading is what is read out.
- Reasoning is collapsed by default. While reasoning streams the summary reads “Thinking” with a CSS-only shimmer; on the first answer token it becomes “Thought for Ns” and collapses. The shimmer is disabled under `prefers-reduced-motion` (INV-31).
- Scroll intent is explicit: only user scrolling unpins the transcript; programmatic scrolling and content growth never do. Sending scrolls the user message to the top and adds a shrinking bottom spacer so nothing moves while the reply grows. A “jump to latest” control appears when unpinned.
- Failures keep their context. An error anywhere in the tree is caught by the nearest `ErrorBoundary` — `shell` (the whole window), `transcript` (the message column), `admin` (a settings section) or `sidebar` (the chat list) — and each renders the same `ProblemView`: state label, one sentence of plain speech, the actions, and the stack folded into a disclosure. A second, outermost boundary wraps the providers, so a crash in `AppRoot` or in a provider still has a page with a reload button instead of a blank window.
- Routing is a hash with three shapes: `#/` (chat), `#/settings/<section>`, `#/admin/<tab>`. A stale section or tab falls back to that group's first page, because it still names the page that was wanted; a path that names neither group is a real 404 and renders `ProblemView` with the path, keeping the sidebar usable.
- Focus is managed on route changes, modal open/close, sidebar toggle, and conversation switch; generation completion never steals focus (INV-30).
- The transcript never becomes the page scroll container; it is an independently scrolling region with `tabIndex={0}` so keyboard users can scroll it. The shell is desktop-only: the sidebar is a fixed-width column that collapses to a rail rather than turning into a drawer.

## 13. Invariant register

| ID     | Invariant                                                                     | Enforced in                                           | Tests                                               |
| ------ | ----------------------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------- |
| INV-01 | Canonical error contract; unhandled → `INTERNAL` with no internals            | `server/errors.ts`, `server/http/errors.ts`           | `tests/api.test.ts`                                 |
| INV-02 | Every body schema-validated; unknown fields rejected                          | `server/http/validate.ts`, routers                    | `tests/invariants.test.ts`                          |
| INV-03 | Explicit DTOs; no secrets, hashes, paths, upstream bodies                     | `server/http/dto.ts`, routers                         | `tests/invariants.test.ts`                          |
| INV-04 | Provider credentials/raw payloads never reach the browser; reasoning separate | `server/providers/*`, `server/generations/manager.ts` | `tests/api.test.ts`, `tests/admin.test.ts`          |
| INV-05 | Exactly one terminal state per generation                                     | `manager.finalize()` guard                            | `tests/api.test.ts`                                 |
| INV-06 | Closing SSE never cancels generation                                          | `manager.subscribe()` / observer set                  | `tests/api.test.ts`                                 |
| INV-07 | Assistant written exactly once                                                | `manager.persistAssistant()` + block-id check         | `tests/api.test.ts`, `tests/invariants.test.ts`     |
| INV-08 | User message durable before `202`                                             | `manager.start()` under conversation lock             | `tests/api.test.ts`                                 |
| INV-09 | `formatVersion: 1` round-trips                                                | `server/storage/markdown.ts`                          | `tests/markdown.test.ts`                            |
| INV-10 | Malformed conversations never modified, never break others                    | `parser` + `conversations.read`                       | `tests/storage.test.ts`, `tests/invariants.test.ts` |
| INV-11 | Index is derived                                                              | `server/storage/chatIndex.ts`                         | `tests/storage.test.ts`, `scripts/verify.ts`        |
| INV-12 | No request-controlled path components; paths stay in `DATA_DIR`               | `server/storage/paths.ts`                             | `tests/storage.test.ts`                             |
| INV-13 | One non-terminal generation per conversation                                  | `manager.activeByConversation`                        | `tests/api.test.ts`                                 |
| INV-14 | Identity only from server state                                               | `server/http/auth.ts`                                 | `tests/api.test.ts`, `tests/invariants.test.ts`     |
| INV-15 | No cross-user access; always 404                                              | service boundary + routers                            | `tests/api.test.ts`, `tests/attachments.test.ts`    |
| INV-16 | CSRF on every state-changing route                                            | `createCsrfMiddleware`                                | `tests/invariants.test.ts`                          |
| INV-17 | Privilege reduction revokes sessions                                          | admin router + `terminateForUser`                     | `tests/api.test.ts`, `tests/admin.test.ts`          |
| INV-18 | Only server-validated `(providerId, modelId)` sent to a provider              | `ProviderRegistry.resolveModel`                       | `tests/api.test.ts`, `tests/admin.test.ts`          |
| INV-19 | SSRF validation on create/edit and at request time, pinned                    | `server/providers/ssrf.ts`, `client.ts`               | `tests/ssrf.test.ts`, `tests/admin.test.ts`         |
| INV-20 | Replay never silently skips; too-old id resyncs                               | `manager.subscribe()`                                 | `tests/api.test.ts`                                 |
| INV-21 | Restart leaves no non-terminal generation; partial output once                | `manager.recoverOnStartup()`                          | `tests/invariants.test.ts`                          |
| INV-22 | Rendered Markdown never executes script/HTML                                  | `src/components/Markdown.tsx`                         | `tests/client/markdown.test.tsx`                    |
| INV-23 | Stale responses never overwrite newer state                                   | `src/lib/useResource.ts`, `src/api/client.ts`         | `tests/client/state.test.tsx`                       |
| INV-24 | Admin authorization on every admin route                                      | `requireAdmin` + router                               | `tests/admin.test.ts`                               |
| INV-25 | Secrets write-only                                                            | provider DTOs + schemas                               | `tests/admin.test.ts`                               |
| INV-26 | Always at least one active admin                                              | `isLastActiveAdmin` guards                            | `tests/admin.test.ts`                               |
| INV-27 | Attachment bytes never executable; type sniffed                               | `server/storage/attachments.ts`, attachment router    | `tests/attachments.test.ts`                         |
| INV-28 | Attachment paths never derive from filename                                   | `paths.attachmentDir`                                 | `tests/attachments.test.ts`                         |
| INV-29 | Auth endpoints rate-limited                                                   | `RateLimiter`                                         | `tests/api.test.ts`                                 |
| INV-30 | Focus managed on route changes and overlays                                   | `src/lib/focus.ts`, components                        | `tests/client/focus.test.tsx`                       |
| INV-31 | Reduced motion stops non-essential animation                                  | `src/styles/*.css`                                    | `tests/client/motion.test.tsx`                      |
| INV-32 | Only a registered tool runs, at most 4 rounds and 6 calls a round             | `server/tools/types.ts`, `manager.streamWithTools()`  | `tests/tools.test.ts`                               |
| INV-33 | Tool lookups are `tool` blocks in the canonical file, before their assistant  | `markdown.ts`, `manager.persistAssistant()`           | `tests/markdown.test.ts`, `tests/tools.test.ts`     |
| INV-34 | A library request is validated and pinned like a provider request             | `server/net/openValidated.ts`, `server/tools/*`       | `tests/ssrf.test.ts`, `tests/tools.test.ts`         |

## 14. Testing and CI

- Vitest (node) for storage, format, SSRF, generations, HTTP integration via Supertest.
- A deterministic in-process OpenAI-compatible mock (`server/testing/mockProvider.ts`) drives streaming, cancellation, failure, timeout, and reasoning tests.
- `npm run verify` builds, starts the real server against a temporary `DATA_DIR`, runs a full login → conversation → generation flow, checks canonical Markdown, deletes the index and restarts, proves rebuild, injects a malformed file, and shuts down cleanly.
- Playwright drives the real client against the mock provider (`scripts/e2e-server.ts`).
- CI runs format, lint, typecheck, tests, build, verify, E2E, and `npm audit --omit=dev --audit-level=high`; CodeQL analyses JavaScript/TypeScript.

## 15. Known limitations

- Single process only: locks, rate limits, generation coordination, and SSE replay are in memory.
- In-flight generations do not survive a restart; they are persisted once as `interrupted`.
- Token counting is conservative estimation, not the provider tokenizer (llama.cpp `/tokenize` is documented but not required).
- No PDF/Office extraction, no virus scanning, no email verification or password reset by email.
- Live llama.cpp behaviour is unverified in this environment (`docs/provider-notes.md`).
