# Changelog

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html), with version labels in `vMAJOR.MINOR.PATCH` form.

## [Unreleased]

Release entries are prepared manually only upon explicit user request immediately before a push, then reviewed by the user before pushing.

### Added

- npm workspaces TypeScript/Node.js 20+ monorepo with `@dirpeek/shared`, `@dirpeek/cli`, strict ESM configuration, and Vitest.
- Four bounded read-only MCP tools: `tree`, `search`, `read_lines`, and `git_diff`, with byte, line, depth, entry, hit, and batch limits plus truncation and `read_lines` continuation metadata.
- Read-only MCP JSON-RPC 2.0 dispatcher for `initialize`, `notifications/initialized`, `ping`, `tools/list`, and `tools/call`, with request validation and compact JSON tool output.
- Automated security, tool, and MCP coverage across 13 tests.
- Shared relay constants for routes, authentication, CORS and security headers, payload and timeout limits, WebSocket heartbeats and close codes, envelope discriminants, and the Durable Object singleton.
- Relay health response, ping, pong, and error envelope types, plus discriminated envelope unions for each transport direction.
- `RELAY_TIMEOUT` JSON-RPC error code and HTTP status constants for no content, oversized payloads, required upgrades, and gateway timeouts.
- Four shared relay contract tests covering exported routes and statuses, operational bounds, security headers, and health and envelope shapes.
- Milestone 2A `@dirpeek/relay` Cloudflare Worker and Hibernating Durable Object, with Wrangler binding and `new_sqlite_classes` migration configuration.
- Streamable HTTP MCP forwarding over the CLI WebSocket, with request correlation, notification acceptance, workspace-offline responses, and request timeouts.
- Hibernating CLI socket recovery, automatic ping/pong responses, and session replacement that closes the previous socket and immediately fails its pending requests.
- Nineteen relay tests covering routing, authentication, MCP forwarding, payload limits, timeouts, hibernation, and session replacement using a Node test shim for `cloudflare:workers`.
- Wrangler development, dry-run bundling, and deployment scripts in the relay workspace, with root `relay:dev`, `relay:dry-run`, and `relay:deploy` shortcuts.
- A self-host deployment guide covering Cloudflare authentication, `DIRPEEK_SECRET` setup, deployment, and liveness verification.
- Shared contract coverage for allowed MCP CORS headers and expanded router assertions for preflight and route-specific CORS behavior.
- Milestone 3A outbound WebSocket relay client using `ws`, with Bearer authentication, MCP request and notification dispatch, ping/pong keepalives, bounded reconnect backoff with jitter, and clean shutdown.
- Session replacement handling that stops automatic reconnection after WebSocket close code `4001`.
- Structured audit hooks reporting request metadata, tool argument summaries, response sizes, durations, and statuses without including file contents or search queries.
- Eight relay client tests covering URL and secret validation, backoff, authenticated forwarding, audit metadata, heartbeats, replacement, reconnects, shutdown, dispatcher failures, and payload caps.

### Changed

- `read_lines` now reports truncation and `nextStartLine` when an omitted `endLine` reaches the default line limit with more content available.
- Moved relay request and response envelope interfaces into `shared/src/relayTypes.ts`; exported relay constants and types through the shared package entry point.
- Included shared tests in TypeScript checking and the Vitest test suite.
- Expanded architecture documentation with the planned Milestone 2 relay protocol and security requirements, including authentication, HTTP responses, hibernation, session replacement, and in-memory forwarding.
- Registered `relay` as the third npm workspace, added Cloudflare Workers type definitions, and included relay source and tests in workspace typechecking and the Vitest suite.
- Updated README and architecture documentation to describe the implemented Milestone 2A relay and its module boundaries.
- Allowed `MCP-Protocol-Version` in MCP CORS preflight requests.
- Updated README and architecture documentation for Milestone 2B CORS behavior and the Wrangler development and deployment workflow.
- Added `npm run build` to compile shared and CLI packages to native ESM, type declarations, and source maps in `dist/`; package exports now resolve to compiled output.
- Updated README setup instructions and architecture module boundaries for Milestone 3A, with the interactive CLI entrypoint and initialization workflow remaining planned for Milestone 3B.

### Fixed

- Included `Access-Control-Allow-Origin: *` on MCP `405` responses while keeping CORS headers absent from `/health`, `/ws`, and unknown-route responses.
- Corrected the README secret-generation command to explicitly load `require('node:crypto')` before calling `randomBytes`.
- Invalidated cached root and nested `.gitignore` matchers when files are added, edited, or deleted, with regression coverage preserving secret-denylist precedence.

### Security

- Hardwired local security fence combining `pathGuard`, `secretDenylist`, root and nested `.gitignore` filtering, `binaryGuard`, and `workspaceFence` to reject traversal, symlink escapes, secrets, ignored paths, and binary reads.
- Constrained, shell-free `git_diff` execution with external diff helpers and text conversion disabled, filtering secret, ignored, and binary diff sections before returning output.
- Relay authentication fails closed without `DIRPEEK_SECRET`, compares SHA-256 token digests without early byte exits, accepts MCP Bearer or path tokens, and rejects query-string credentials; MCP forwarding strips authentication secrets.
- Relay routing defaults to empty `404` responses, exposes minimal liveness at `/health`, and applies no-store and no-index headers. HTTP bodies and WebSocket frames have byte limits and runtime validation; forwarding uses memory without cloud storage or payload logging.
- Validated inbound CLI relay envelopes and UTF-8 frames, bounded inbound and outbound payloads, and returned relay errors for malformed frames, oversized responses, and local dispatcher failures.
