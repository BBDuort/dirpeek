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

### Changed

- `read_lines` now reports truncation and `nextStartLine` when an omitted `endLine` reaches the default line limit with more content available.
- Moved relay request and response envelope interfaces into `shared/src/relayTypes.ts`; exported relay constants and types through the shared package entry point.
- Included shared tests in TypeScript checking and the Vitest test suite.
- Expanded architecture documentation with the planned Milestone 2 relay protocol and security requirements, including authentication, HTTP responses, hibernation, session replacement, and in-memory forwarding.

### Security

- Hardwired local security fence combining `pathGuard`, `secretDenylist`, root and nested `.gitignore` filtering, `binaryGuard`, and `workspaceFence` to reject traversal, symlink escapes, secrets, ignored paths, and binary reads.
- Constrained, shell-free `git_diff` execution with external diff helpers and text conversion disabled, filtering secret, ignored, and binary diff sections before returning output.
