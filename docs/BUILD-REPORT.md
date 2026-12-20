# Build report

Date: 2026-12-19
Environment: Windows 11, Git Bash, Node v22.24.0, npm 10.9.9, Chromium via Playwright
Repository: <https://github.com/rgfs-project/chatds>

This report records what was built against the plans in `.Phases/`, the gates that were
actually run, the deviations from the phase plan, and what remains unverified. It is
deliberately factual: a gate listed as passing was executed in this working tree after the
last code change; anything not executed is listed as not verified.

## What was built

A self-hosted, multi-user chat application whose only source of truth is one Markdown file
per conversation.

- **Server** (`server/`) — Express 5 + TypeScript (NodeNext ESM), zod-validated configuration,
  canonical error contract, structured logger with redaction, cookie sessions (SHA-256 token at
  rest), CSRF for cookie-authenticated writes, helmet/CSP, rate limiting, Argon2id passwords.
- **Storage** (`server/storage/`) — atomic temp→fsync→rename writes, keyed locks, Markdown
  conversation format version 1 (strict subset parser/serializer), derived JSON chat index with
  dirty marker and rebuild, users and derived username index, sessions, settings/audit log,
  streaming attachments with magic-byte sniffing and quotas.
- **Providers** (`server/providers/`) — OpenAI-compatible client over `node:http` with pinned DNS
  `lookup`, no redirects, SSRF validation on every resolve, SSE parsing, reasoning content,
  response size caps, model list caching, normalized provider errors.
- **Generations** (`server/generations/`) — server-side prompt assembly under a byte-based token
  budget, exactly-one terminal state, persistence before terminal events are exposed, SSE ring
  buffer with `Last-Event-ID` replay and resync, checkpoints, cancellation, startup recovery to
  `interrupted`, retention/eviction.
- **Client** (`src/`) — React 19 + Vite, accessible shell, auth screen, conversation sidebar
  with a collapsible rail and an account popover, streaming transcript, conversation search,
  composer with drafts/attachments/cancel, graphite visual layer (near-black canvas, pill
  composer, raised user bubble, one system-blue accent), Markdown rendering with raw HTML disabled,
  reasoning disclosure ("Thinking" shimmer → "Thought for Ns"), model selector, one settings
  dialog that hosts the admin sections behind a role check, theme, focus management,
  reduced-motion support. Desktop-only: there is no mobile layout.
- **Operations** — `npm run verify` (real server over HTTP, CLI admin, mock generation, index
  deletion + rebuild, malformed isolation, clean shutdown), Playwright E2E, backup script,
  provider probe, load probe, CI (quality + E2E + audit) and CodeQL workflows, Dependabot.

Documentation: `README.md`, `ARCHITECTURE.md` (module map, invariants INV-01…INV-31 and the test
that covers each), `SECURITY.md` (threat review and nine accepted exceptions), `docs/DESIGN.md`
and `docs/components/*.md` (component notes), `docs/provider-notes.md` (probe output, currently
marked UNVERIFIED for live llama.cpp).

## Gates run

All commands were run from the repository root with Node 22.24.0 available on `PATH`.

| Gate | Command | Result |
| --- | --- | --- |
| Formatting | `npm run format:check` | Pass — all matched files use Prettier style |
| Lint | `npm run lint` | Pass — 0 errors, 0 warnings |
| Types | `npm run typecheck` | Pass — server (NodeNext) and client (bundler) projects |
| Unit/integration | `npm test` | Pass — 12 files, **173 tests** |
| Build | `npm run build` | Pass — Vite client + `tsc` server emit |
| End-to-end | `VERIFY_SKIP_BUILD=1 npm run verify` | Pass — **16/16** checks |
| Browser E2E | `npx playwright test` | Pass — **14/14** tests (Chromium) |
| Dependencies | `npm audit --omit=dev --audit-level=high` | Pass — 0 vulnerabilities |

Test breakdown: `tests/markdown.test.ts` 43, `tests/api.test.ts` 28, `tests/storage.test.ts` 17,
`tests/ssrf.test.ts` 27, `tests/attachments.test.ts` 14, `tests/admin.test.ts` 13,
`tests/invariants.test.ts` 6, and the client suite 25 across
`tests/client/{markdown,state,focus,motion,scroll}.test.*` (INV-22, INV-23, INV-30, INV-31,
scroll spacer and reasoning labels).

Run time: full Vitest suite ≈26 s, verify ≈a few seconds after build, Playwright ≈12 s.

### Build output note

The client bundle is a single 539.87 kB chunk (162.00 kB gzip); Vite prints its generic
">500 kB" chunk-size warning. This was accepted rather than adding route-level code splitting:
the app is a single-screen SPA for a LAN/small-team deployment and the Markdown renderer plus
icons dominate the bundle. It is a known trade-off, not a hidden failure.

## Deviations from the phase plan

1. **One continuous build session instead of fourteen phases.** The phase prompts describe
   per-phase branches, commits and tags. Given the overnight, single-operator run, the app was
   built as one coherent change and the invariants were documented in `ARCHITECTURE.md` with
   the tests that enforce them. There are no per-phase tags; the initial commit plus the feature
   commit are the history.
2. **Markdown front matter uses a strict YAML subset, not a YAML dependency.** The format only
   needs `formatVersion`, `title`, `createdAt`, `updatedAt` and an `attachments:` list. A strict
   parser with an explicit grammar rejects anything else, which also avoids a large dependency
   and keeps the canonical file predictable. Quoted attachment names are required and enforced.
3. **Auto-title is deliberately conservative.** A conversation keeps the literal title
   `New conversation` until its first successful answer, and only then is a title derived from
   the first user message. Renaming an empty conversation therefore disables auto-titling — the
   alternative (overwriting a title the user typed) was judged worse.
4. **The derived index is rebuilt at startup.** Hand-edited Markdown must be reflected after a
   restart, so startup scans each user and rebuilds `index/`. Deletion of the index remains safe
   at any time; the runtime keeps it current afterwards.
5. **Attachment sniffing buffers before writing.** Uploads are streamed by busboy and capped at
   the configured maximum, but the leading bytes needed for magic-byte detection and UTF-8
   validation are inspected in memory (bounded by that same cap) before the file is committed.
   This is simpler than a two-phase spool file; the memory bound is part of the upload limit.
6. **Import style differs by project.** The client and tests resolve shared contracts through the
   `@shared/*` alias (Vite/Vitest), while the server uses relative `.js` specifiers because it is
   compiled with NodeNext.
7. **E2E runs with rate limits disabled and a deterministic mock provider.** The Playwright
   server sets `RATE_LIMIT_ENABLED=false` and seeds the mock provider so streaming, cancel,
   reload-resume and attachment flows are reproducible without a model.
8. **Live llama.cpp is not verified.** No `LLAMA_BASE_URL`/endpoint was reachable in this
   environment, so `scripts/probe-provider.ts` recorded the probe procedure and
   `docs/provider-notes.md` marks the provider-specific behaviours UNVERIFIED. CI and the mock
   cover only the documented OpenAI-compatible shape.
9. **Client component tests were added last.** They cover INV-22 (no script/HTML execution in
   rendered Markdown), INV-23 (dedupe, owner supersession, stale response cannot replace newer
   data), INV-30 (dialog focus trap, Tab cycling, Escape, focus restoration), INV-31 (media query
   reaction and the reduced-motion CSS that neutralizes animation), plus spacer-height and
   reasoning-label maths.

## Not implemented (proposed extensions)

`PLAN.md` lists five **proposed** extension phases (15-19). None had contracts or
phase prompts in `.Phases/`, and none are part of this build:

- ~~**Media viewer**~~ — implemented: clicking a thumbnail opens a full-window viewer
  (`docs/components/media-viewer.md`) with previous/next inside a message, Escape,
  focus restore, and an "Open original" link.
- ~~**Tool-use framework**~~ — implemented: the provider call carries `tools`, the stream's
  `tool_calls` are parsed, and `GenerationManager.streamWithTools()` runs a bounded loop
  (4 rounds, 6 calls a round). See `ARCHITECTURE.md` §5a and INV-32/INV-34.
- ~~**ZIM/Kiwix**~~ — implemented as the first tools: `kiwix_search` over kiwix-serve's
  public `/search?...&format=xml` feed and `kiwix_read` over `/raw/<book>/content/<path>`,
  configured in Server settings. Lookups are `tool` blocks in the canonical Markdown
  (formatVersion 2, which still reads version 1); see INV-33. Not a `.zim` reader: the
  server talks HTTP to kiwix-serve rather than linking libzim.
- **Web browsing/search** — only `docs/research/unsloth-web-search-findings.md` exists;
  there is no search backend, page fetcher, citation model or search UI.
- **Auto compaction** — prompt assembly truncates to the context budget; it does not
  summarise older turns.

The GUI sketch in `PLAN.md` also mentions a regenerate action. It is now implemented
(`POST /api/generations/regenerate`, `POST /api/generations/edit-last`), together with an
inline edit of the last prompt; see `ARCHITECTURE.md` §5.
Conversation search **is** implemented (sidebar search filters the chat list client-side).

## Not verified

- A live llama.cpp (or other real provider) endpoint: streaming, `reasoning_content`, model list
  shape, timeouts and error mapping. `npm run probe:provider` is the tool to close this gap.
- Repeated flake runs (for example 10× `npm test` / Playwright). Each gate was run once after
  the final edits.
- Visual regression baselines. Screenshots were used during development but `screenshots/` is
  ignored and no baseline is committed.
- Automated accessibility scans (axe). Accessibility was checked manually and through the
  Playwright focus, popover and no-horizontal-scroll tests, not a full WCAG audit.
- `npm run test:load`: the load probe exists but was not executed in this build.
- The GitHub Actions workflows have not run on GitHub yet; they were validated by running the
  same commands locally. `npm run test:e2e` was executed locally on Windows/Chromium only.
- Multi-instance deployment, shared rate-limit/session stores, and durable generation state
  across processes are out of scope by design.

## Known risks and how they are handled

- **Reverse proxies buffering SSE** can delay or break streaming. `README.md` documents the
  proxy requirements (disable response buffering, long read timeouts).
- **Single process** is the supported model. In-memory replay buffers and rate limits do not
  survive a restart; partial output is persisted once as `interrupted` (SECURITY.md exception 5).
- **Provider secrets live in `_system/providers.json`.** They are write-only through the API and
  redacted from logs/responses, but the data directory must be protected like any credential
  store (SECURITY.md, backup section).
- **Startup rebuild cost** grows with conversation count per user. It is intentional for
  hand-edit correctness and acceptable at the intended personal/small-team scale; a very large
  archive would need an incremental scan keyed by mtime.
- **Token accounting is an estimate** (1 token per 3 bytes, 1024 per image) so context rejection
  can be slightly conservative; no provider tokenizer is assumed.
- **No attachment virus scanning.** Only raster images and UTF-8 text are accepted, bytes are
  never executed, and downloads are sandboxed; an external scanner is the documented
  remediation (SECURITY.md exception 4).

## Reproducing the gates

```bash
npm ci
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
VERIFY_SKIP_BUILD=1 npm run verify
npx playwright test          # needs Chromium installed; uses port 4310 and the mock provider
npm audit --omit=dev --audit-level=high
```

`npm run verify` runs a real HTTP server against a temporary `DATA_DIR`, creates the first admin
through the CLI, logs in, sends a message, waits for a mock generation, asserts the canonical
Markdown, deletes the derived index, restarts, and confirms the index is rebuilt while malformed
conversations stay isolated. It prints one line per check and the final `16/16` summary.
