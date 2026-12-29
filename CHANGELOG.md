# Changelog

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html), with version labels in `vMAJOR.MINOR.PATCH` form.

## [Unreleased]

## [v0.9.0] - 2026-12-29

### Added

- `search` adds optional `ignoreCase` (default `false`) for case-insensitive literal and regex-worker matching, with `ignoreCase=true` surfaced in the masked local audit summary.
- `git_diff` adds optional `includeUntracked` (default `false`) in working-tree and `baseRef` modes to emit synthetic unified `new file mode 100644` patches or merged `statOnly` counts for fenced untracked text files, bounded by `maxBytes`, omitting the trailing `untracked:` list when enabled, and surfacing `includeUntracked=true` in the masked local audit summary. Rejected when combined with `staged: true` or `commit`.

### Changed

- Clarified MCP tool schemas: `read_lines` `endLine` documents EOF clamping, and `outline` explicitly lists Luau among supported languages alongside TS/JS, Python, Rust, Go, C/C++, Kotlin, Java, C#, and Markdown ATX headings.
- Aligned package manifests, lockfile workspace versions, `SERVER_VERSION`, and documentation (`README.md`, `ARCHITECTURE.md`, `SECURITY.md`) to `0.9.0`, adding an `Upgrading to v0.9.0` section and `gitUntracked` module coverage. **`relay/src/**` is unchanged; existing `v0.8.0` Cloudflare relay Workers do not require `dirpeek perma update`.**

### Security

- `git_diff` `includeUntracked: true` routes every candidate through `WorkspaceFence.assertReadableTextFile` (canonical containment, lexical and canonical secret denylist and `.gitignore`, regular-file check, `MAX_SCANNABLE_FILE_BYTES`, and binary extension/NUL/control/UTF-8 sniffing) before reading content, increments `excludedFiles` on fence rejection, and preserves the strictly read-only invariant.

## [v0.8.0] - 2026-12-19

### Added

- Multi-Workspace Latching lets separate `dirpeek perma` sessions share one sticky URL. Stop one folder without disconnecting the others. Use `--name` with `perma`, `temp` or `serve` to set an alias.
- The read-only `workspaces` tool lists active names. All five file tools accept a case-insensitive `workspace` parameter. It is required only when multiple workspaces are latched.

### Changed

- **Existing Cloudflare relays require a one-time Worker update for multi-workspace routing.** Rebuild the CLI, run `dirpeek perma update` for a managed relay, restart sessions and **refresh the MCP connector** to discover `workspaces` and `workspace`. The sticky URL and `DIRPEEK_SECRET` stay unchanged.

### Fixed

- The relay isolates pending requests by connection, temporarily blocks retries from displaced sessions and enforces byte limits on outgoing WebSocket requests and MCP responses.
- `git_diff` no longer exposes local paths in `git ls-files` errors.

## [v0.7.0] - 2026-12-17

### Added

- Kotlin (`.kt`, `.kts`), Java (`.java`) and C# (`.cs`) support in `outline`, with declaration signatures, line ranges and optional deduplicated import summaries.
- `read_lines(symbol=...)` support for declarations in all three languages, including qualified methods and Kotlin backtick names.

### Fixed

- Unqualified type names select the type over a same-named constructor when unambiguous; qualified names still select constructors. Outline method formatting escapes regex metacharacters in symbol names.

### Changed

- Aligned package manifests, lockfile workspace versions, `SERVER_VERSION` and current documentation to `0.7.0`. **No Cloudflare relay Worker redeploy is required over v0.4.0–v0.6.2.** Just pull, run `npm run build` and restart `dirpeek`.

## [v0.6.2] - 2026-12-16

### Fixed

- `tools/list` now advertises all five MCP tools as read-only and idempotent. Each tool sets `readOnlyHint` and `idempotentHint` to `true`, and `destructiveHint` and `openWorldHint` to `false`. Clients may still prompt for approval. Local access restrictions are unchanged.
- The relay bridge test matches concurrent requests by JSON-RPC ID so it passes regardless of arrival order.

### Changed

- Aligned package manifests, lockfile workspace versions and `SERVER_VERSION` to `0.6.2`. Rebuild and restart the local CLI, then refresh or re-sync your MCP connector to pick up the updated `tools/list` annotations. **No Cloudflare relay Worker redeploy is required over v0.4.0/v0.5.0/v0.6.0/v0.6.1.**

## [v0.6.1] - 2026-12-15

### Fixed

- Multi-item `read_lines` batches preserve successful reads alongside per-item file or symbol failures, rendered as inline `[error]` blocks with sanitized requested paths and empty content for failed items. Error items count toward the response byte budget. Complete batches set MCP `isError` only when every item failed. Validation still fails before file reads, single-item errors retain their existing behavior, and unexpected filesystem errors reach the sanitized dispatcher handler.
- `git_diff` commit headers omit the repeated short hash when `commit` matches `commitInfo.hash`, ignoring case. Headers retain both values for differing refs, including `HEAD`, tags and full commit hashes.

### Changed

- Aligned package manifests, lockfile workspace versions and `SERVER_VERSION` to `0.6.1`, with regression tests and documentation for the fixes. Rebuild the local CLI and refresh the connector. **No Cloudflare relay Worker update is required over v0.4.0/v0.5.0/v0.6.0.**

## [v0.6.0] - 2026-12-15

### Added

- Markdown ATX heading outlines for `.md` and `.markdown` files, with normalized levels 1 through 6 headings, parent relationships and section ranges; fenced code headings are excluded. `read_lines` symbol selectors can read complete sections and use qualified names to disambiguate headings.
- Root `npm run verify` combines build, workspace typechecks, tests, local relay bundling and `npm run check:comments`. The TypeScript parser-based `scripts/check-comments.mjs` checks maintained source, tests and configuration while distinguishing comments from URLs, globs, regexes and strings and excluding dependencies and generated output.

### Changed

- **Breaking MCP output change:** Successful `tools/call` responses for all five tools (`tree`, `search`, `read_lines`, `git_diff`, `outline`) now place plain text with actual newlines, quotes and backslashes in `result.content[0].text` instead of JSON-stringified payloads. Parse only the outer JSON-RPC response and consume the text directly; remove the second `JSON.parse`. Typed local tool executors retain their structured results.
- Compact MCP presentation omits byte accounting, empty collections and inactive flags while preserving continuation hints, exclusions, truncation and Git availability flags. Search groups results by file with `L<n>* ` match markers and `L<n>: ` context markers; `MCP_TOOL_DEFINITIONS` uses shorter tool and argument descriptions.
- Split runtime MCP validation into `validators.ts` and CLI help into `helpFormat.ts`, retaining re-exports through `schemas.ts` and `format.ts`. Removed the `tempHotkeys.ts` compatibility aliases and their package exports; temporary sessions use `sessionHotkeys.ts` directly.
- Condensed `ARCHITECTURE.md` into a module map and contract reference; updated README, security policy and agent rules for the current modules, Markdown outlines, MCP client migration and verification workflow.
- Aligned all package manifests, lockfile workspace versions and `SERVER_VERSION` to `0.6.0`. Rebuild the local CLI and refresh MCP tool discovery. **No Cloudflare relay Worker update is required over v0.4.0/v0.5.0.**

### Security

- Markdown outlines and section reads retain path traversal and symlink escape rejection, ignore and secret filtering, binary rejection, and byte/symbol caps, with regression tests. MCP presentation adds budget tests for multibyte text, search context trimming, read continuation and escaped transport payloads. All five remote tools remain strictly read-only.

## [v0.5.0] - 2026-12-14

### Added

- `outline` adds optional `includeImports` summaries with bounded, deduplicated dependency targets and 1-based declaration ranges across supported languages.
- `tree` adds POSIX `glob` filtering that preserves matching files and their ancestors, plus direct allowed-child counts on folded directories at the depth limit.
- `read_lines` adds one-call `symbol` targeting by exact or qualified name, with bounded recovery hints and per-request file and symbol caching. Symbol selectors cannot be combined with line bounds.
- `git_diff` adds single-commit `commit` inspection against the first parent, or the empty tree for a root commit, with short hash, subject and committer date metadata. It supports literal path filters and `statOnly`, excludes untracked files and rejects combinations with `baseRef` or `staged: true`.
- Cloudflare-independent `dirpeek serve [directory]` exposes the existing authenticated MCP server on loopback with `--port`, `--public-url`, optional `--sticky` credentials, `--rotate`, masked startup output and live copy/reveal/stop hotkeys. Operators manage any external TLS tunnel or proxy separately.

### Changed

- **Breaking `outline` output shape:** Replaced structured `files[].symbols` output with an `outline` string grouped by file and language, containing compact signatures without bodies and declaration ranges. Consumers must migrate to the text output; the local `extractOutlineSymbols` API remains structured.
- **Breaking `read_lines` default:** Content lines now include their original `L<n>: ` prefixes, including blank lines and clipped previews. Set batch-level `lineNumbers: false` to retain raw text. Labels and JSON escaping count toward the serialized response budget.
- `tree` file statistics count newline bytes without decoding the entire file or allocating split-line arrays.
- Aligned package manifests, lockfile workspace versions and `SERVER_VERSION` to `0.5.0`; updated README, architecture and security documentation for Milestones 7A–7C. Rebuild the CLI and refresh MCP tool discovery. **No Cloudflare relay Worker update is required over v0.4.0.**

### Fixed

- Outline parsing now separates semicolon-free aliases and expression arrows from following bodies, and tracks declaration ranges through default parameter objects, generic constraints, inline return types, C++ initializers, Go anonymous types, Rust const generics and nested Luau blocks without treating literal text as scope boundaries.

### Security

- Symbol reads, filtered trees and historical commit diffs retain the local path, ignore, secret and binary fences and bounded output. Commit refs are validated and resolved before shell-free read-only Git execution; historical patches and stats are cross-checked against fenced paths.
- `serve` binds only to `127.0.0.1`, uses per-session tokens by default and shares constant-time HTTP authentication with `temp`. Advertised remote URLs require HTTPS. Sticky tokens are stored atomically in a separate `serve.json` with POSIX `0600` permissions; missing, invalid or rotated credentials deny subsequent authenticated requests in already-running sticky servers. All five remote MCP tools remain strictly read-only.

## [v0.4.0] - 2026-12-14

### Added

- Fifth read-only MCP tool, `outline`, returns bounded declarations and line numbers without function or method bodies for TS/JS/TSX/JSX, Python, Rust, Luau/Lua, Go, and C/C++, with glob scoping and truncation metadata.
- `tree` options `includeStats` and `includeGit` expose bounded file statistics and security-filtered Git branch, head, status, diff stat, and recent commits.
- `search` adds validated POSIX `glob` filtering and `filesOnly` per-file summaries; `git_diff` adds historical `baseRef`, `statOnly`, literal pathspecs, and fenced working-tree `untrackedFiles`.
- `dirpeek perma update` redeploys the managed relay in-place; `dirpeek perma rotate [--yes | -y]` rotates the secret and copies the new URL; `dirpeek setup --update` atomically refreshes managed `cloudflared`.
- Permanent sessions gain `c`/`r`/`Ctrl+C` hotkeys. Configuration optionally records Worker name and Cloudflare account identity for lifecycle checks.

### Changed

- **Breaking response schema:** `search` replaces `hits` with file-grouped `matches` containing merged, non-overlapping context hunks. Consumers must migrate to `path`/`hunks` with `startLine`, `endLine`, `matchLines`, and `content`.
- **Relay protocol update:** MCP POST requests now require `Content-Type: application/json` and return `415` otherwise. CLI WebSockets send `X-Dirpeek-Session-Id` and `X-Dirpeek-Reconnect` for session ownership across hibernation; legacy clients without these headers remain accepted.
- Existing managed `perma` users can run `dirpeek perma update` after updating the CLI to receive relay changes without changing their URL or secret. Refresh MCP tool discovery for the new schemas.
- Aligned package manifests, lockfile workspace versions, and `SERVER_VERSION` to `0.4.0`; updated README, architecture, and security documentation.

### Fixed

- `search` bounds long-line previews and trims surrounding context before dropping matches; `read_lines` caches repeated file slices and returns UTF-8-safe oversized-line previews with continuation metadata.
- Binary sniffing accepts valid UTF-8 sequences at the sample boundary while rejecting malformed complete-file endings.
- `git_diff` handles explicit deleted and renamed source paths and canonical diff prefixes; `tree` reports incomplete Git metadata when subcommands fail.
- Interactive prompts cancel on EOF or `Ctrl+C`; hotkeys ignore pasted chunks and fragmented terminal escape sequences. Permanent sessions resume stdin after onboarding and restore raw mode on exit.
- Relay clients enforce handshake and pong deadlines, stop reconnecting on deleted-Worker `404` responses, and exit cleanly when replaced. Reset preserves local config on ambiguous deletion failures.

### Security

- Regex searches run in deadline-bounded workers with pattern-length caps, preventing catastrophic backtracking from blocking the main event loop. Unexpected workspace errors return sanitized JSON-RPC errors.
- `.gitignore` loading rejects symlinks, escaped parent directories, non-regular files, and oversized rule files. Git metadata and diffs use shell-free read-only commands and fenced paths; diffs additionally validate refs, enforce literal pathspecs, and filter binary content.
- Lifecycle commands verify managed Worker targets and stored Cloudflare account identity; relay URL configuration rejects embedded credentials and MCP token paths. Config setup preserves permissions on pre-existing external parent directories.
- Relay session attachments prevent stale reconnects from displacing newer sessions across hibernation. Both HTTP transports share JSON-RPC and JSON media-type validation; all five MCP tools remain strictly read-only.

## [v0.3.0] - 2026-12-14

### Added

- `dirpeek temp [directory] [--reveal]` shares a folder through a local loopback MCP server and a managed cloudflared Quick Tunnel without requiring a Cloudflare account, with automatic URL clipboard copy, masked audit output, and shutdown cleanup.
- Interactive temporary-session hotkeys: `c` re-copies the URL, `r` explicitly reveals it once, and `Ctrl+C` stops sharing; terminal raw mode is restored on exit.
- Local Streamable HTTP MCP server sharing the existing read-only dispatcher, with path-token or Bearer authentication, CORS preflight, liveness checks, JSON-RPC validation, request/response byte caps, and structured audit events.
- Cross-platform cloudflared discovery through `DIRPEEK_CLOUDFLARED_PATH`, the managed config-directory binary, or PATH; automatic platform-specific downloads with a 180-second timeout, size caps, atomic installation, and temporary-file cleanup.
- Shell-free Quick Tunnel lifecycle management, trycloudflare.com URL extraction, bounded startup/shutdown waits, and cleanup after tunnel failures.
- `dirpeek perma [directory]` latches immediately when configured, or offers interactive setup of a new Cloudflare relay or connection to an existing one, then stays latched without a second command.
- `dirpeek perma reset [--yes | -y]` deletes the named dirpeek-relay Worker and local config after confirmation or an explicit confirmation flag, handles already-absent resources, and preserves the managed cloudflared binary.
- Automated tests for cloudflared discovery/installation, tunnel lifecycle, local HTTP authentication and payload limits, temporary-session hotkeys and cleanup, permanent onboarding, and reset behavior.

### Changed

- CLI command migration: bare `dirpeek` now prints a menu and exits without network calls; replace `dirpeek [directory]` folder latching with `dirpeek temp [directory]` or `dirpeek perma [directory]`. Unknown top-level arguments now report actionable usage hints.
- `dirpeek setup` now prepares the private local config directory and ensures cloudflared is available without a cloud account. The previous Cloudflare deployment workflow moves to first-run `dirpeek perma` onboarding.
- Updated help, startup banners, README, architecture, and security documentation for both transports, credential masking, and local management commands. Phase 2 `/view/` remains planned.
- Aligned root, shared, CLI, and relay package versions, lockfile entries, and `SERVER_VERSION` to `0.3.0`.

### Security

- Temporary sessions bind only to `127.0.0.1` on an ephemeral port and generate a fresh 32-byte random token. Authentication compares SHA-256 digests with `timingSafeEqual`, rejects query-string credentials, and requires both path and Bearer credentials to match when supplied together.
- Temporary-session tokens are omitted from cloudflared process arguments and masked in normal terminal output; raw and URL-encoded token forms are redacted from session errors and audit lines. Full URLs are shown only through explicit reveal controls.
- Temporary HTTP responses include no-store/no-index headers, unknown routes return empty 404 responses, and both transports retain the same four read-only MCP tools and local security fence. Setup, installation, and reset remain local CLI management actions.

## [v0.2.0] - 2026-12-14

### Added

- Interactive `dirpeek setup` automates Cloudflare authentication, relay deployment, random secret generation and upload, health verification, local configuration persistence, and sticky MCP URL clipboard copy.
- `dirpeek url` displays a masked endpoint by default; `--copy` copies the real sticky MCP URL without printing the token, and `--reveal` explicitly prints it. Added setup and URL help commands and argument validation.
- Package-relative relay directory lookup with a `DIRPEEK_RELAY_DIR` override, allowing setup from directories outside the repository.
- Shell-free Wrangler runner resolving its JavaScript entrypoint through Node, with captured, interactive, and streamed output modes; authentication detection, ANSI stripping, and workers.dev URL extraction.
- Relay health verification with request timeouts, bounded retries, and validation of HTTP 200 and `{ ok: true }`.
- Cross-platform clipboard support using `clip.exe`, `pbcopy`, or Linux clipboard utilities, with timeouts and graceful fallback when unavailable.
- Sticky MCP URL construction with URL-encoded secrets and a relay health URL helper.
- Sixteen setup tests covering argument parsing, help, Wrangler output and entrypoint resolution, relay lookup, clipboard selection, setup success and failure paths, secret redaction, health retries, and URL display/copy/reveal modes.

### Changed

- Aligned root, shared, CLI, and relay package versions, lockfile entries, and `SERVER_VERSION` to `0.2.0`.
- Updated README and architecture documentation for automated setup and URL retrieval, and security documentation for the v0.2.0 local setup and credential-handling boundary. Automatic first-run onboarding and Phase 2 `/view/` remain planned.

### Security

- Setup pipes the generated relay secret to Wrangler through stdin and redacts both raw and URL-encoded secret forms from setup error messages. Setup summaries mask the secret.
- Automated setup rejects non-interactive execution before invoking Wrangler; the existing `dirpeek init` workflow remains available for headless configuration.

## [v0.1.0] - 2026-12-13

### Added

- Node.js 20+ npm workspaces monorepo with `@dirpeek/shared`, `@dirpeek/cli`, and `@dirpeek/relay`, strict ESM TypeScript, and Vitest.
- Four bounded read-only MCP tools: `tree`, `search`, `read_lines`, and `git_diff`, with byte, line, depth, entry, hit, and batch limits, truncation metadata, and line-reading continuation.
- MCP JSON-RPC 2.0 dispatcher for `initialize`, `notifications/initialized`, `ping`, `tools/list`, and `tools/call`, with request validation and compact JSON tool output.
- Shared MCP and relay contracts, health and envelope types, route and header constants, resource limits, HTTP statuses, and workspace-offline and relay-timeout error codes.
- Cloudflare Worker and Hibernating Durable Object relay with Wrangler bindings and a `new_sqlite_classes` migration, authenticated HTTP MCP forwarding, request correlation, notification acceptance, and offline and timeout responses.
- Outbound CLI WebSocket transport with Bearer authentication, ping/pong keepalives, bounded reconnect backoff with jitter, socket recovery in the relay, and session replacement that fails orphaned requests and stops the previous CLI from reconnecting.
- Runnable `dirpeek` executable and root npm shortcut, help and version commands, current or explicit folder latching, sticky MCP endpoint presentation, and clean `SIGINT`/`SIGTERM` shutdown.
- Interactive and non-interactive `dirpeek init`, cross-platform user configuration, random 32-byte hex secrets, atomic config replacement with POSIX file permissions, and configuration/environment overrides.
- Structured audit hooks and a live terminal feed showing request metadata, tool/path/line summaries, response sizes, durations, and statuses while omitting file contents and search queries.
- Wrangler development, dry-run, and deployment scripts; self-host setup instructions; architecture, security, and contributor governance documentation.
- 63 automated tests across shared contracts, local security and tools, MCP dispatch, relay routing and forwarding, WebSocket lifecycle, CLI setup, configuration, and audit output.

### Changed

- Shared and CLI package exports resolve to compiled native ESM and type declarations in `dist/`, produced with source maps by `npm run build`.
- Root, shared, CLI, and relay package versions and lockfile entries align with `SERVER_VERSION` at `0.1.0`.
- Consolidated identical integer-bound helpers used by tree and search tools.
- Updated governance and security documentation for the implemented three-workspace system and full build, typecheck, test, relay dry-run, and source-hygiene workflow. Phase 2 `/view/` remains planned.

### Fixed

- `read_lines` reports truncation and `nextStartLine` when the default line limit leaves more content available.
- Root and nested `.gitignore` additions, edits, and deletions invalidate cached matchers without bypassing the secret denylist.
- MCP CORS preflight allows `MCP-Protocol-Version`, and MCP `405` responses include the allowed-origin header while health, WebSocket, and unknown routes omit CORS headers.
- CLI authentication fails fast without reconnecting after HTTP `401`; transient non-`401` handshake failures remain reconnectable.
- `dirpeek init --generate-secret` generates the secret when interactive setup must first prompt for the relay URL.
- Corrected README secret generation to load `node:crypto`, explained how to retrieve generated secrets from config, and restored the repository-root working directory after relay deployment instructions.

### Security

- Enforced canonical local path containment, traversal and symlink/junction escape rejection, live root/nested `.gitignore` filtering, a non-overridable secret denylist, and binary rejection before text reads.
- Constrained shell-free `git_diff` execution with external diff helpers and text conversion disabled, scrubbing secret, ignored, and binary diff sections before returning bounded output.
- Relay authentication fails closed without `DIRPEEK_SECRET`, compares SHA-256 token digests without early byte exits, accepts MCP Bearer or path tokens, rejects query-string credentials, and strips authentication secrets before MCP forwarding.
- Bounded and validated HTTP bodies and WebSocket envelopes, empty unknown-route `404` responses, minimal liveness output, and no-store/no-index headers. Relay forwarding uses memory without application cloud storage or payload logging.
- Masked the configured relay secret in terminal audit entries, disconnect reasons, and errors; sanitized terminal control characters and redacted secrets before single-line normalization.
