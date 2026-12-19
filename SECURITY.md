# Security

This document records the security review of ChatDS and every accepted exception. Everything claimed here is backed by code and a test; see `ARCHITECTURE.md` §13 for the invariant → test map.

## Threat model in one paragraph

A ChatDS deployment is a single process on a single host, serving a small set of authenticated users. Markdown files in `DATA_DIR` are the user's property. The browser is untrusted: it can send arbitrary ids, models, filenames, and bodies. Providers are semi-trusted HTTP endpoints that may be malicious (SSRF, hostile payloads, redirects) or compromised (leaking secrets). The assets are conversation content, account records, provider credentials, and session tokens.

## Review results

| Area                 | Result                                                                                                                                      | Evidence                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Session fixation     | Login destroys any pre-login session and mints a new token; tokens rotate on privilege change                                               | `server/http/routes/auth.ts`, `tests/api.test.ts`     |
| Session storage      | Only SHA-256 of the token is stored; cookie is `HttpOnly`, `SameSite=Lax`, `Secure` in production                                           | `server/storage/sessions.ts`, `tests/storage.test.ts` |
| Expiry               | Absolute and sliding idle expiry enforced on every request; expired records deleted                                                         | `tests/storage.test.ts`                               |
| Revocation           | Disable, demotion, password change, admin reset, and deletion revoke sessions; sessions for missing/disabled users are rejected             | `tests/api.test.ts`, `tests/admin.test.ts`            |
| Password storage     | Argon2id via `@node-rs/argon2`, memory 19 MiB, time cost 2, parallelism 1; hashes never leave storage                                       | `server/storage/users.ts`, `tests/invariants.test.ts` |
| Authorization        | Ownership enforced in service functions that require `userId`; cross-user → 404                                                             | `tests/api.test.ts`, `tests/attachments.test.ts`      |
| Admin authorization  | Server-side `requireAdmin` on the router, fresh role lookup, enumerated tests for 401/403/200                                               | `tests/admin.test.ts`                                 |
| CSRF                 | Synchronizer token on every non-GET route, enumerated; login/register require same-origin                                                   | `tests/invariants.test.ts`                            |
| Body validation      | Strict Zod schemas reject unknown fields on every JSON route, enumerated                                                                    | `tests/invariants.test.ts`                            |
| DTO leakage          | DTOs are explicit; no `passwordHash`, `apiKey`, `tokenHash`, or `DATA_DIR` path in responses                                                | `tests/invariants.test.ts`                            |
| SSRF                 | Scheme/credential/fragment policy, full address classification, DNS checked per request, socket pinned to the checked address, no redirects | `tests/ssrf.test.ts`, `tests/admin.test.ts`           |
| Model validation     | `(providerId, modelId)` validated against the server cache, refreshed once on a miss; hidden models rejected for non-admins                 | `tests/api.test.ts`, `tests/admin.test.ts`            |
| Filesystem traversal | One path constructor; UUID validation; containment assertion; attachment names are display-only                                             | `tests/storage.test.ts`, `tests/attachments.test.ts`  |
| Upload attacks       | Magic-byte sniffing, UTF-8 validation, SVG/HTML/XML rejected, image dimension cap, streaming size enforcement, quota                        | `tests/attachments.test.ts`                           |
| Attachment serving   | Sniffed type, `nosniff`, sandbox CSP, `private` cache, `attachment` disposition for text                                                    | `tests/attachments.test.ts`                           |
| XSS in Markdown      | Raw HTML disabled, URL filtering, `rel="noopener noreferrer"`                                                                               | `tests/client/markdown.test.tsx`                      |
| Rate limiting        | Login (per IP + username), registration, password change, generation start, uploads, admin mutations                                        | `tests/api.test.ts`                                   |
| Resource limits      | JSON body, header/keep-alive timeouts, attachment size/quota, provider response cap, SSE per user/global, generations per user              | `server/config.ts`, `server/generations/manager.ts`   |
| Error leakage        | Normalised errors only; upstream bodies dropped; stack traces never serialised                                                              | `tests/api.test.ts`, `tests/invariants.test.ts`       |
| Log leakage          | Secret-name redaction; message content is never logged at default level                                                                     | `server/logger.ts`                                    |
| Secrets at rest      | `providers.json` mode `0600`, documented as secret; write-only through the API                                                              | `tests/admin.test.ts`                                 |
| Dependency audit     | `npm audit --omit=dev` reports 0 vulnerabilities                                                                                            | CI job `audit`                                        |

## Security headers

`helmet` with an explicit CSP:

```text
default-src 'self'; base-uri 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none';
frame-ancestors 'none'; form-action 'self'; media-src 'self'; worker-src 'self' blob:
```

In development only, `script-src` additionally allows `'unsafe-inline'` and `connect-src` allows the Vite dev origin and websocket, because Vite HMR requires them. Production is never weakened for tests. `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, and a restrictive `Permissions-Policy` are set for every response.

## Accepted exceptions

Each entry lists the requirement, why it is unresolved, the residual risk, the compensating control, and what remediation would look like.

1. **`style-src 'unsafe-inline'`** — React writes a handful of style attributes and the theme is applied from a tiny inline bootstrap script in `index.html`; a nonce-based CSP would require templating the HTML per request. Risk: style injection cannot execute script. Compensating: `script-src` has no `unsafe-inline` in production, and Markdown rendering is HTML-free. Remediation: nonce the bootstrap script and move the remaining inline styles to classes.
2. **No CSRF token on login/register** — no session exists yet, so there is nothing to bind a token to. Compensating: same-origin check via `Origin`/`Sec-Fetch-Site`, and login has no side effect other than issuing a session. Remediation: pre-session cookie + double-submit if the threat model changes.
3. **Rate limits are per process** — the deployment model is one process. Compensating: bounded memory, lazy pruning, and documented single-process support. Remediation: a shared store (Redis) if the app ever scales out.
4. **No virus scanning of attachments** — scanning is a deployment concern and outside the app's dependency surface. Compensating: only raster images and UTF-8 text are accepted, nothing is executed, bytes are served with a sandbox CSP and `nosniff`, and text is always an attachment. Remediation: hook an ICAP/ClamAV scanner into the upload path behind a feature flag.
5. **In-memory SSE replay and generations** — a restart loses in-flight streams; partial output is persisted exactly once as `interrupted`. Compensating: documented in `ARCHITECTURE.md` §5. Remediation: durable generation coordination if multi-process support is ever added.
6. **Token accounting is an estimate** — no provider tokenizer is required, so context truncation can be conservative. Risk: a request may be rejected as `CONTEXT_TOO_LARGE` slightly early. Compensating: at least 1 token per 3 bytes. Remediation: call `/tokenize` when the probe shows it exists.
7. **`LLAMA_BASE_URL` bootstrap** — the first admin inherits a provider from the environment. Compensating: after `providers.json` exists, it is authoritative; values are validated like any other provider. Remediation: require the admin UI for production installs.
8. **Live llama.cpp behaviour unverified** — no endpoint was reachable in the build environment. Compensating: a deterministic mock covers the documented OpenAI-compatible shape; `npm run probe:provider` records real behaviour into `docs/provider-notes.md`. Risk: a provider variant may differ; normalisation and error mapping are defensive.
9. **No email verification / password reset by email** — out of scope for a self-hosted single-host deployment; the first admin and admin-created users are the supported path. Compensating: admins can reset passwords, which revokes sessions.

## Backup and restore

`data/` is the complete persistent state.

- **Back up:** everything under `data/`, including `_system/providers.json` (secrets) and user content.
- **Optional to skip:** `*/index/` (derived, rebuilt on start), `_system/sessions/` (logging everyone out is acceptable), `_system/generations/` (disposable; skipping it means in-flight generations are simply gone).
- **Consistency:** stop the server or snapshot the filesystem atomically; writes are atomic per file, but a backup taken mid-generation may contain the user message without its reply.
- **Encryption:** `scripts/backup.sh` supports optional `age` encryption via `BACKUP_AGE_RECIPIENT`. `gpg` or full-disk encryption are equivalent alternatives. Treat every backup as a secret.
- **Restore:** extract into a fresh directory, point `DATA_DIR` at it, start the server, confirm `GET /api/health`, sign in, and load a conversation. Derived indexes rebuild automatically.

```bash
BACKUP_AGE_RECIPIENT=age1... npm run backup          # encrypted archive
tar -xzf backup-*.tar.gz -C /srv/chatds-restore      # restore
DATA_DIR=/srv/chatds-restore/data npm start          # verify
```

## Limits and load

Defaults are listed in the README. Server-side caps that matter under attack:

- JSON body 1 MiB; multipart uploads are capped while streaming and never buffered unbounded.
- Provider responses are capped (`MAX_PROVIDER_RESPONSE_BYTES`, 16 MiB by default) on both JSON and SSE streams.
- At most 2 concurrent generations per user; 100 SSE connections per user; 500 globally.
- Express `headersTimeout` 66 s and `keepAliveTimeout` 65 s.
- Rate-limit buckets are pruned lazily and capped so memory cannot grow without bound.

`npm run test:load` opens concurrent event streams against a running instance and reports failures and latency. It is a manual probe, not a blocking CI job; multiprocess load generators (k6/Artillery) are not dependencies of this project.

## Reporting

This is a self-hosted project without a security response team. Report issues privately to the repository owner rather than in a public issue, and include a reproduction against a temporary `DATA_DIR`.
