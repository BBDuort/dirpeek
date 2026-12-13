# Changelog

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html), with version labels in `vMAJOR.MINOR.PATCH` form.

## [Unreleased]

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
