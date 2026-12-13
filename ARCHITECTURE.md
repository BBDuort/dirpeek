# Architecture

This document describes the architecture of `dirpeek`. **Milestone 1** (`shared/` and `cli/` local read-only engine, security fence, four bounded tools, and MCP JSON-RPC dispatcher), **Milestone 2 (2A + 2B)** (`relay/` Cloudflare Worker + Hibernating Durable Object relay, Streamable HTTP CORS polish, Wrangler/`workerd` verification, and self-host deployment workflow), **Milestone 3 (3A + 3B)** (Node 20+ `dist/` TypeScript build pipeline for `@dirpeek/shared` and `@dirpeek/cli`, outbound WebSocket relay client with fail-fast `401` auth handling, live `.gitignore` cache invalidation, sticky `dirpeek init` user configuration, runnable `dirpeek` CLI executable, hot-swap folder latching, and live terminal audit feed), and **Milestone 4A** (package-relative relay locator, shell-free cross-platform Wrangler runner, automated `dirpeek setup`, cross-platform clipboard helper, and `dirpeek url`) are implemented; Pass 4B (automatic first-run onboarding inside bare `dirpeek`) and the Phase 2 `/view/` HTML surface remain planned.

## Monorepo and two-part design

`dirpeek` uses an npm workspaces TypeScript/Node.js monorepo (`Node >= 20`, ESM, strict TypeScript, Vitest). `@dirpeek/shared` and `@dirpeek/cli` compile via `tsc -p tsconfig.build.json` (`npm run build`) to native ESM + `.d.ts` output under `dist/`.

| Component | Status | Responsibility |
| --- | --- | --- |
| `shared/` (`@dirpeek/shared`) | Implemented (Milestone 1 + Milestone 2 contracts + Milestone 3A `dist/` build) | Shared protocol constants (`shared/src/constants.ts`), relay constants (`shared/src/relayConstants.ts`), JSON-RPC 2.0 / MCP contracts (`shared/src/types.ts`), and relay wire/HTTP contracts (`shared/src/relayTypes.ts`), compiled to `shared/dist/`. |
| `cli/` (`@dirpeek/cli`) | Implemented (Milestone 1 engine + Milestone 3A/3B CLI + Milestone 4A setup/url) | Hardwired local security fence (`cli/src/security/`) with live `.gitignore` invalidation, 4 bounded read-only tools (`cli/src/tools/`), MCP JSON-RPC dispatcher (`cli/src/mcp/`), outbound WebSocket relay client (`cli/src/relay/`), and runnable `dirpeek` CLI binary (`cli/src/cli/`, `cli/src/bin.ts`) including `dirpeek setup` and `dirpeek url`, compiled to `cli/dist/` and exposed via `"bin": { "dirpeek": "./dist/bin.js" }`. |
| `relay/` (`@dirpeek/relay`) | Implemented (Milestone 2A + 2B complete) | TypeScript Cloudflare Worker plus a Hibernating Durable Object (`DirpeekRelayDurableObject`) configured with a free-tier `new_sqlite_classes` migration (`relay/wrangler.toml`) and Wrangler scripts (`dev`, `dry-run`, `deploy`). Accepts the local CLI's outbound WebSocket on `/ws` and bridges inbound Streamable HTTP MCP JSON-RPC requests on `/mcp` and `/mcp/<secret>` purely in memory. Phase 2 adds zero-JS HTML/plain-text endpoints under `/view/<ephemeral-token>/` (Milestone 4). |

The CLI opens the outbound connection; no external tunnel binary is required. A sticky MCP URL routes requests to the connected CLI and its currently latched folder. The relay has zero cloud file storage: it forwards requests and bounded responses in memory, without persisting file contents or writing payloads to cloud logs. A disconnected CLI must leave no folder available through the relay.

### Implemented `shared/`, `cli/`, and `relay/` module boundaries

| Module | Responsibility |
| --- | --- |
| `shared/src/constants.ts` | Protocol version (`2025-03-26`), JSON-RPC version (`2.0`) and error codes (including `WORKSPACE_OFFLINE` and `RELAY_TIMEOUT`), HTTP statuses, MCP method names, tool names, numeric resource caps, and secret denylist patterns. |
| `shared/src/relayConstants.ts` | Relay route paths (`/mcp`, `/ws`, `/health`), auth/CORS/security headers, operational payload/timeout limits (`MAX_RELAY_PAYLOAD_BYTES`, `RELAY_REQUEST_TIMEOUT_MS`), WebSocket hibernation heartbeat settings, close codes, envelope discriminants, and Durable Object singleton constants. |
| `shared/src/types.ts` | Strict TypeScript interfaces for JSON-RPC 2.0, MCP `initialize`/`tools/list`/`tools/call`, and tool inputs/outputs. |
| `shared/src/relayTypes.ts` | Strict TypeScript interfaces for `RelayHealthResponse` and the discriminated `RelayEnvelope` union (`RelayRequestEnvelope`, `RelayResponseEnvelope`, `RelayPingEnvelope`, `RelayPongEnvelope`, `RelayErrorEnvelope`). |
| `cli/src/constants.ts` | Local numeric bounds, UTF-8/binary sniff thresholds, Git command constants, and `BINARY_FILE_EXTENSIONS`. |
| `cli/src/errors.ts` | `SecurityFenceError`, `InvalidParamsError`, and `ToolExecutionError`. |
| `cli/src/security/pathGuard.ts` | Canonical `fs.realpath` containment checks, null-byte/`..`/external-absolute rejection, symlink escape detection, and POSIX relative path normalization. |
| `cli/src/security/secretDenylist.ts` | Non-overridable case-insensitive segment matcher for `.env`, `.env.*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `id_ed25519*`, `credentials.json`, `.git`, and `node_modules`. |
| `cli/src/security/ignoreFilter.ts` | Root and nested `.gitignore` matcher backed by `ignore` with live `fs.stat` + racy-window cache invalidation so additions, edits, and deletions take effect immediately; evaluated after `secretDenylist` so negation rules cannot bypass secret denial. |
| `cli/src/security/binaryGuard.ts` | Known binary extension checks and `BINARY_SNIFF_BYTES` null-byte / UTF-8 / control-ratio sniffing. |
| `cli/src/security/workspaceFence.ts` | Unified `WorkspaceFence` exposing `resolveAllowedPath`, `isPathAllowed`, `assertReadableTextFile`, and deterministic filtered `listAllowedDirectoryEntries`. |
| `cli/src/tools/bounds.ts` | Shared integer bound calculation for tree and search tools. |
| `cli/src/tools/tree.ts` | Deterministic sorted directory tree walk bounded by depth, entry count, and UTF-8 byte budget. |
| `cli/src/tools/search.ts` | Literal and regex per-line search over non-binary allowed files under `MAX_SCANNABLE_FILE_BYTES`, with bounded context and hit/byte caps. |
| `cli/src/tools/readLines.ts` | Batched 1-based inclusive line reader (1 to 8 items) enforcing `MAX_LINES_PER_FILE` and total UTF-8 byte budget with line-preserving continuation metadata. |
| `cli/src/tools/gitDiff.ts` | Shell-free `child_process.execFile` `git diff --relative --no-ext-diff --no-textconv --no-color` runner that scrubs secret/ignored/binary diff sections and enforces `maxBytes`. |
| `cli/src/mcp/schemas.ts` | Exact `MCP_TOOL_DEFINITIONS` for the 4 read-only tools and strict runtime parameter validators. |
| `cli/src/mcp/dispatcher.ts` | `createMcpDispatcher(workspaceRoot)` handling `initialize`, `notifications/initialized`, `ping`, `tools/list`, and `tools/call`. |
| `cli/src/relay/constants.ts` | Named reconnect backoff, close-timeout, buffer-limit, audit-formatting, `401` auth-failure, and transport error constants. |
| `cli/src/relay/types.ts` | Types for `RelayClient`, `RelayClientOptions`, `RelayClientState` (including terminal `"auth_failed"`), `RelayAuditEvent`, `RelayAuthFailedInfo`, `RelayCloseInfo`, and `RelayReconnectInfo`. |
| `cli/src/relay/url.ts` | `buildRelayWebSocketUrl` (`http(s)` -> `ws(s)`, trailing-slash normalization, `/ws` suffix, query rejection), `buildRelayHttpBaseUrl`, `buildRelayMcpEndpointShape`, `buildRelayStickyMcpUrl`, `buildRelayHealthUrl`, and `buildRelayAuthHeaders` (`Authorization: Bearer <secret>`). |
| `cli/src/relay/backoff.ts` | Pure bounded exponential backoff with jitter (`computeReconnectDelayMs`). |
| `cli/src/relay/envelopes.ts` | Bounded WebSocket frame UTF-8 decoding (`MAX_RELAY_PAYLOAD_BYTES`), strict `RelayServerToClientEnvelope` validation, and bounded outbound envelope serialization. |
| `cli/src/relay/audit.ts` | Safe structured audit metadata builder (`createAuditEvent`) emitting timestamps, methods, tool names, bounded path/line-range summaries, byte sizes, durations, and statuses without ever logging file contents, secret values, or auth tokens. |
| `cli/src/relay/client.ts` | `createRelayClient` managing outbound `ws` connections on `/ws`, `McpDispatcher` request/notification bridging, hibernation `"ping"`/`"pong"` keepalives, fail-fast HTTP `401` handling (`unexpected-response` -> `"auth_failed"` + `onAuthFailed` without reconnecting), non-reconnecting hot-swap handling on close code `4001`, transient exponential-backoff reconnects (including transient non-`401` HTTP errors), clean shutdown (`1000`), and `onAuditEvent`. |
| `cli/src/cli/constants.ts` | Named CLI exit codes, env var names (`DIRPEEK_CONFIG`, `DIRPEEK_RELAY_URL`, `DIRPEEK_RELAY_DIR`, `APPDATA`, `XDG_CONFIG_HOME`), cross-platform user config paths, POSIX `0700`/`0600` file modes, 32-byte secret sizing, command/flag names, signal names, and audit formatting labels. |
| `cli/src/cli/setupConstants.ts` | Named constants for package-relative relay lookup, Wrangler subcommands, ANSI/URL extraction patterns, `/health` timeout/retry caps, cross-platform clipboard binaries, and setup progress/error messages. |
| `cli/src/cli/errors.ts` | `CliUsageError` and `CliConfigError` for actionable CLI error reporting without secret leakage. |
| `cli/src/cli/types.ts` | Strict TypeScript contracts for sticky user config, parsed CLI commands (`latch`, `init`, `setup`, `url`), injectable I/O streams, Wrangler runner, clipboard copier, health fetch/sleep hooks, and signal registration. |
| `cli/src/cli/config.ts` | Cross-platform user config path resolution (user directory by default, overridable via `DIRPEEK_CONFIG`), cryptographically random 32-byte hex secret generation (`node:crypto`), atomic temp-file + `0600` POSIX config writes, validation via `buildRelayWebSocketUrl`, and `DIRPEEK_RELAY_URL`/`DIRPEEK_SECRET` env overrides. |
| `cli/src/cli/relayLocator.ts` | Package-relative `relay/` directory locator (`import.meta.url`, never `process.cwd()`) verifying `wrangler.toml`, with `DIRPEEK_RELAY_DIR` override for testing. |
| `cli/src/cli/wranglerRunner.ts` | Shell-free (`shell: false`) cross-platform Wrangler runner resolving Wrangler's JS CLI entrypoint via `node` behind an injectable `WranglerRunner` interface, supporting capture, interactive login, live streaming + capture deploy, and stdin secret piping. |
| `cli/src/cli/wranglerOutput.ts` | ANSI CSI/OSC stripping, Wrangler authentication status detection, and reliable `https://*.workers.dev` URL extraction from `wrangler deploy` output. |
| `cli/src/cli/healthCheck.ts` | Bounded-timeout `GET <relayUrl>/health` verifier validating HTTP `200` and `{ ok: true }` with brief retries for edge propagation. |
| `cli/src/cli/clipboard.ts` | Zero-dependency shell-free cross-platform clipboard helper (`clip.exe`, `pbcopy`, `wl-copy`/`xclip`/`xsel`) using stdin piping and graceful `{ copied: boolean }` fallback. |
| `cli/src/cli/args.ts` | Pure CLI argument parser handling `dirpeek [directory]`, `dirpeek setup [--help\|-h]`, `dirpeek url [--copy\|--reveal\|--help\|-h]`, `dirpeek init [--relay-url] [--secret \| --generate-secret]`, `--help`/`-h`, and `--version`/`-v`. |
| `cli/src/cli/format.ts` | Safe startup banner, `init`/`setup`/`url` help and completion summaries (masked by default), secret redaction helper, and single-line live audit formatter that never prints file contents or secrets. |
| `cli/src/cli/setupCommand.ts` | Automated 5-step `dirpeek setup` engine (non-interactive guard, `wrangler whoami`/`login`, `wrangler deploy` + URL extraction, `wrangler secret put DIRPEEK_SECRET` via stdin with error redaction, `/health` liveness check, atomic config save, and automatic clipboard copy). |
| `cli/src/cli/urlCommand.ts` | `dirpeek url` command printing the masked sticky MCP URL by default, copying the real URL to clipboard with `--copy` without printing the secret, or printing the real URL on explicit `--reveal`. |
| `cli/src/cli/initCommand.ts` | Interactive (`node:readline/promises`) and non-interactive `dirpeek init` workflow persisting sticky config atomically and printing next steps. |
| `cli/src/cli/latchCommand.ts` | Folder latching workflow wiring `resolveEffectiveConfig`, `createMcpDispatcher`, `createRelayClient`, live audit streaming, clean repeated-signal `SIGINT`/`SIGTERM` shutdown (`0`), `4001` hot-swap exit (`0`), and `401` auth failure exit (`1`). |
| `cli/src/cli/run.ts` | Top-level `runCli` command dispatcher with centralized safe error handling. |
| `cli/src/bin.ts` | Executable Node 20+ ESM binary entrypoint (`#!/usr/bin/env node`) exposed as `dirpeek` in `cli/package.json`. |
| `relay/wrangler.toml` | Cloudflare Workers configuration binding `RELAY_DO` to `DirpeekRelayDurableObject` with a Workers Free Tier compatible `new_sqlite_classes` migration (`tag = "v1"`). |
| `relay/src/constants.ts` | Relay-local named HTTP, WebSocket state, SHA-256 digest, internal routing, and error-message constants (zero duplicated `@dirpeek/shared` constants). |
| `relay/src/types.ts` | `RelayEnv` (`DIRPEEK_SECRET` + `RELAY_DO`) and structural Durable Object/WebSocket runtime interfaces. |
| `relay/src/responses.ts` | Response builders enforcing `RELAY_SECURITY_HEADERS` on every response (dark `404`, `405`, `401`, `426`, `204` CORS preflight, `200 /health`, `202` accepted, and JSON-RPC HTTP responses). |
| `relay/src/auth.ts` | Fail-closed `DIRPEEK_SECRET` lookup, SHA-256 constant-time byte comparison, Bearer and `/mcp/<secret>` authentication, and explicit query-string token rejection (`401`). |
| `relay/src/mcpPayload.ts` | Bounded streaming body reader enforcing `MAX_RELAY_PAYLOAD_BYTES` (`413`), UTF-8/JSON parsing (`PARSE_ERROR -32700`), and JSON-RPC 2.0 envelope validation (`INVALID_REQUEST -32600`). |
| `relay/src/envelopes.ts` | Bounded WebSocket frame decoding and strict runtime validation/serialization for `RelayEnvelope` messages. |
| `relay/src/session.ts` | `RelaySession` hibernating Durable Object controller: singleton CLI lookup via `ctx.getWebSockets(RELAY_WS_TAG_CLI)`, auto-response ping/pong registration, `requestId` correlation with `RELAY_REQUEST_TIMEOUT_MS` timers, race-safe hot-swap (`4001` close + immediate `-32001` rejection of orphaned requests), and malformed/oversized frame guards. |
| `relay/src/worker.ts` | Worker HTTP router exposing only `GET /health`, `POST`/`OPTIONS` `/mcp` and `/mcp/<secret>`, and `GET /ws`, with dark `404` default and stripped secret forwarding to the singleton Durable Object. |
| `relay/src/durableObject.ts` | `DirpeekRelayDurableObject` (`extends DurableObject<RelayEnv>`) wiring Cloudflare Workers lifecycle hooks (`fetch`, `webSocketMessage`, `webSocketClose`, `webSocketError`) to `RelaySession`. |
| `relay/src/index.ts` | Cloudflare Worker entrypoint exporting `DirpeekRelayDurableObject` and the default `ExportedHandler<RelayEnv>`. |

### Planned Milestone 4 modules

| Module | Responsibility |
| --- | --- |
| `relay/` `/view/` surface (Milestone 4) | Phase 2 token-protected zero-JS HTML/plain-text endpoints under `/view/<ephemeral-token>/`. |

## Hardwired security fence & resource caps

- **Containment:** `resolveWorkspaceRoot` and `resolveContainedPath` canonicalize root and target paths with `fs.realpath`, rejecting null bytes, `..` traversal, all absolute requested paths, and symlinks/junctions escaping `canonicalRoot`.
- **Secret Denylist & `.gitignore`:** `isSecretDeniedPath` runs before `.gitignore` on both lexical and canonical relative paths, blocking `.env`, `.env.*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `id_ed25519*`, `credentials.json`, `.git/`, and `node_modules/` at any depth. `.gitignore` negation rules (`!.env`) cannot bypass it.
- **Binary Rejection:** `binaryGuard` rejects known binary extensions and sniffs the first `BINARY_SNIFF_BYTES` (`8192`) for null bytes, invalid UTF-8 sequences, and excessive control characters.
- **`git_diff` Scrubbing:** `gitDiff.ts` executes `git` via `execFile` without a shell, passing `--no-ext-diff`, `--no-textconv`, `--no-color`, and `--` before validated paths. Every `diff --git` section is checked against `isSecretDeniedPath`, `fence.isPathAllowed`, binary diff markers, and binary extensions before output.
- **Named Caps (`shared/src/constants.ts`):**
  - `DEFAULT_TREE_DEPTH = 4`, `MAX_TREE_DEPTH = 8`, `DEFAULT_TREE_ENTRIES = 200`, `MAX_TREE_ENTRIES = 500`
  - `DEFAULT_SEARCH_MAX_HITS = 50`, `MAX_SEARCH_HITS = 100`, `DEFAULT_SEARCH_CONTEXT_LINES = 2`, `MAX_SEARCH_CONTEXT_LINES = 5`
  - `MAX_READ_BATCH_ITEMS = 8`, `DEFAULT_READ_LINES_LIMIT = 200`, `MAX_LINES_PER_FILE = 400`
  - `DEFAULT_RESPONSE_BYTE_BUDGET = 65536`, `MAX_RESPONSE_BYTE_BUDGET = 98304`
  - `MAX_SCANNABLE_FILE_BYTES = 1048576`, `BINARY_SNIFF_BYTES = 8192`, `GIT_DIFF_TIMEOUT_MS = 5000`
- **Read-Only Invariant:** Expose no remote write, patch, delete, or shell-execution capability.
- **Phase 2 `/view/` (Planned):** Require ephemeral 256-bit path tokens and send `X-Robots-Tag: noindex, nofollow, noarchive` and `Cache-Control: no-store`.
- **Audit Feed (Implemented, Milestone 3):** Log request metadata and path/line summaries locally, omit file contents and search queries, mask the configured relay secret in audit/status output, and sanitize terminal control characters.

## Diet read-only MCP surface

Exactly four tools are exposed (`MCP_PROTOCOL_VERSION = "2025-03-26"`):

| Tool | Input Schema | Output Contract |
| --- | --- | --- |
| `tree` | `{ subpath?: string, depth?: integer (0..8, default 4), maxEntries?: integer (1..500, default 200) }` | `{ root, tree, entryCount, truncated, byteLength }` |
| `search` | `{ pattern: string (minLength 1), mode?: "literal" \| "regex" (default "literal"), subpath?: string, contextLines?: integer (0..5, default 2), maxHits?: integer (1..100, default 50) }` | `{ hits, hitCount, scannedFiles, truncated, byteLength }` |
| `read_lines` | `{ items: Array<{ path: string, startLine?: integer (>=1), endLine?: integer (>=startLine) }> (1..8 items) }` | `{ items: [{ path, startLine, endLine, totalLines, content, truncated, nextStartLine? }], truncated, remainingItems, byteLength }` |
| `git_diff` | `{ staged?: boolean (default false), paths?: string[], maxBytes?: integer (1..98304, default 65536) }` | `{ isGitRepository, staged, diff, truncated, byteLength, excludedFiles, message? }` |

JSON-RPC error codes: `PARSE_ERROR (-32700)`, `INVALID_REQUEST (-32600)`, `METHOD_NOT_FOUND (-32601)`, `INVALID_PARAMS (-32602)`, `INTERNAL_ERROR (-32603)`, `WORKSPACE_OFFLINE (-32001)`, and `RELAY_TIMEOUT (-32002)`.

## Milestone 2 Cloudflare Relay Protocol & Security Contract

The Cloudflare Worker + Durable Object relay (`relay/`) and Milestone 3 CLI transport share the constants and types in `shared/src/relayConstants.ts` and `shared/src/relayTypes.ts`:

- **Route Surface & Dark Default:** Only `/mcp` (plus `/mcp/<secret>`), `/ws`, and `GET /health` exist. Every unknown path fails closed with a dark `404` (`HTTP_STATUS_NOT_FOUND`, empty body, no banners, no stack details, no info leak) and security headers; disallowed HTTP methods return `405` (`HTTP_STATUS_METHOD_NOT_ALLOWED`). `405` responses on `/mcp` and `/mcp/<secret>` include `Access-Control-Allow-Origin: *`, while `/health`, `/ws`, and dark `404` responses omit CORS headers. `GET /health` returns `200` with `RelayHealthResponse` (`{ "ok": true }`) only — strictly liveness, never exposing CLI connection state, versions, or secrets.
- **Authentication:** The shared secret is stored in Cloudflare Wrangler secret `DIRPEEK_SECRET` (`RELAY_SECRET_ENV_VAR`). `/mcp` accepts either `Authorization: Bearer <secret>` or path token `/mcp/<secret>` using constant-time comparison; query-string tokens are explicitly rejected (`401`). `/ws` requires `Authorization: Bearer <secret>` (constant-time) and a WebSocket upgrade (`426 Upgrade Required` if missing).
- **Streamable HTTP MCP (`2025-03-26`):** `POST /mcp` enforces `MAX_RELAY_PAYLOAD_BYTES` (`262144` bytes, returning `413 Payload Too Large` when exceeded), returns JSON-RPC `PARSE_ERROR (-32700)` on malformed JSON, HTTP `202 Accepted` with an empty body for notifications (`notifications/initialized`), JSON-RPC `200` for requests, `WORKSPACE_OFFLINE (-32001)` (`503`) when no CLI is connected, and `RELAY_TIMEOUT (-32002)` (`504`) if the CLI does not respond within `RELAY_REQUEST_TIMEOUT_MS` (`15000` ms). Responses include `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow, noarchive` (`RELAY_SECURITY_HEADERS`), and `OPTIONS /mcp` returns `204 No Content` with CORS headers allowing `Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version`.
- **Hibernating Durable Object & Hot-Swap:** A singleton Durable Object (`RELAY_DO_SINGLETON_NAME = "default"`) maintains at most one active CLI WebSocket using Cloudflare's WebSocket Hibernation API (`ctx.acceptWebSocket`) with auto-response `ping`/`pong` (`RELAY_WS_PING_MESSAGE` / `RELAY_WS_PONG_MESSAGE`, `RELAY_WS_HEARTBEAT_INTERVAL_MS = 30000`). Frames use the `RelayEnvelope` union correlated by `requestId`. When a new authenticated `/ws` connection arrives, it cleanly closes any previous socket with `WS_CLOSE_REPLACED_BY_NEW_SESSION (4001)` and immediately fails any orphaned in-flight requests with `WORKSPACE_OFFLINE (-32001)` instead of hanging until timeout.
- **Zero Cloud Storage:** In-memory forwarding only; no file contents, tool payloads, workspace paths, or secrets are written to Durable Object storage, KV, R2, D1, or cloud logs.

## Milestone roadmap

1. **Local Engine & Security Suite (Implemented):** npm workspaces TypeScript monorepo (`shared/`, `cli/`), hardwired security fence, 4 bounded tools, MCP dispatcher, and Vitest security/tool/MCP test suites.
2. **Cloudflare Relay (Implemented — Milestone 2A + 2B):** Core Cloudflare Worker + Hibernating Durable Object (`relay/`), free-tier `new_sqlite_classes` Wrangler migration, constant-time auth, Streamable HTTP `/mcp` bridge with `MCP-Protocol-Version` and `405` CORS polish, hot-swap race safety, zero cloud file storage, Vitest suite, real Wrangler dry-run bundling + local `workerd` smoke verification, and self-host deployment guide.
3. **Plug-and-Play Hot-Swap CLI (Implemented — Milestone 3A + 3B):** Milestone 3A delivers the Node 20+ `dist/` TypeScript build pipeline (`@dirpeek/shared` & `@dirpeek/cli`), the outbound WebSocket relay client (`cli/src/relay/`) with Bearer auth, hibernation keepalive, non-reconnecting `4001` hot-swap handling, transient exponential-backoff reconnect, structured audit hooks, and live `.gitignore` cache invalidation. Milestone 3B adds fail-fast HTTP `401` auth handling, cross-platform sticky user configuration (`dirpeek init` interactive and flag modes, `0600` POSIX permissions, env overrides), the runnable `dirpeek` binary (`cli/dist/bin.js`), startup banner with masked secrets, single-line live terminal audit feed, clean `SIGINT`/`SIGTERM` unlatch, and real local `workerd` end-to-end verification.
4. **Automated Onboarding (Milestone 4A Implemented; Pass 4B Planned):** Milestone 4A adds package-relative relay resolution, shell-free cross-platform Wrangler execution, `dirpeek setup`, cross-platform clipboard copy, and `dirpeek url [--copy | --reveal]`. Pass 4B will wire first-run onboarding into bare `dirpeek` and polish consumer documentation.
5. **Phase 2 Browser Agent View (Planned):** Add token-protected zero-JS HTML/plain-text access, bounded views, and the required no-index/no-store headers.
6. **Public Release:** Complete security and interoperability verification, installation and setup documentation, user-requested release notes, and a reviewed versioned release.
