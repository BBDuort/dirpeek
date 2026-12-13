# Changelog

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html), with version labels in `vMAJOR.MINOR.PATCH` form.

## [Unreleased]

Release entries are prepared manually only upon explicit user request immediately before a push, then reviewed by the user before pushing.

### Added

- npm workspaces TypeScript/Node.js 20+ monorepo with `@dirpeek/shared`, `@dirpeek/cli`, strict ESM configuration, and Vitest.
- Four bounded read-only MCP tools: `tree`, `search`, `read_lines`, and `git_diff`, with byte, line, depth, entry, hit, and batch limits plus truncation and `read_lines` continuation metadata.
- Read-only MCP JSON-RPC 2.0 dispatcher for `initialize`, `notifications/initialized`, `ping`, `tools/list`, and `tools/call`, with request validation and compact JSON tool output.
- Automated security, tool, and MCP coverage across 13 tests.

### Changed

- `read_lines` now reports truncation and `nextStartLine` when an omitted `endLine` reaches the default line limit with more content available.

### Security

- Hardwired local security fence combining `pathGuard`, `secretDenylist`, root and nested `.gitignore` filtering, `binaryGuard`, and `workspaceFence` to reject traversal, symlink escapes, secrets, ignored paths, and binary reads.
- Constrained, shell-free `git_diff` execution with external diff helpers and text conversion disabled, filtering secret, ignored, and binary diff sections before returning output.
