# Architecture

This document describes the architecture of `dirpeek`. **Milestone 1** is implemented (`shared/` and `cli/` local read-only engine, security fence, four bounded tools, and MCP JSON-RPC dispatcher); `relay/` (Milestone 2), the interactive `dirpeek` CLI/WebSocket daemon (Milestone 3), and the `/view/` HTML surface (Milestone 4) remain planned.

## Monorepo and two-part design

`dirpeek` uses an npm workspaces TypeScript/Node.js monorepo (`Node >= 20`, ESM, strict TypeScript, Vitest).

| Component | Status | Responsibility |
| --- | --- | --- |
| `shared/` (`@dirpeek/shared`) | Implemented (Milestone 1) | Shared protocol constants (`shared/src/constants.ts`), JSON-RPC 2.0 / MCP contracts, tool input/output types, and forward-compatible relay envelopes (`shared/src/types.ts`). |
| `cli/` (`@dirpeek/cli`) | Implemented (Milestone 1 engine) | Hardwired local security fence (`cli/src/security/`), 4 bounded read-only tools (`cli/src/tools/`), and MCP JSON-RPC dispatcher (`cli/src/mcp/`). Interactive daemon & WebSocket client belong to Milestone 3. |
| `relay/` | Planned (Milestone 2) | TypeScript Cloudflare Worker plus a Durable Object using WebSocket Hibernation. Accepts the local CLI's outbound WebSocket on `/ws` and bridges inbound Streamable HTTP MCP JSON-RPC requests on `/mcp` purely in memory. Phase 2 adds zero-JS HTML/plain-text endpoints under `/view/<ephemeral-token>/`. |

The CLI opens the outbound connection; no external tunnel binary is required. A sticky MCP URL routes requests to the connected CLI and its currently latched folder. The relay has zero cloud file storage: it forwards requests and bounded responses in memory, without persisting file contents or writing payloads to cloud logs. A disconnected CLI must leave no folder available through the relay.

### Implemented `shared/` and `cli/` module boundaries

| Module | Responsibility |
| --- | --- |
| `shared/src/constants.ts` | Protocol version (`2025-03-26`), JSON-RPC version (`2.0`) and error codes, HTTP statuses, MCP method names, tool names, numeric resource caps, and secret denylist patterns. |
| `shared/src/types.ts` | Strict TypeScript interfaces for JSON-RPC 2.0, MCP `initialize`/`tools/list`/`tools/call`, tool inputs/outputs, and Milestone 2 `RelayRequestEnvelope` / `RelayResponseEnvelope`. |
| `cli/src/constants.ts` | Local numeric bounds, UTF-8/binary sniff thresholds, Git command constants, and `BINARY_FILE_EXTENSIONS`. |
| `cli/src/errors.ts` | `SecurityFenceError`, `InvalidParamsError`, and `ToolExecutionError`. |
| `cli/src/security/pathGuard.ts` | Canonical `fs.realpath` containment checks, null-byte/`..`/external-absolute rejection, symlink escape detection, and POSIX relative path normalization. |
| `cli/src/security/secretDenylist.ts` | Non-overridable case-insensitive segment matcher for `.env`, `.env.*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `id_ed25519*`, `credentials.json`, `.git`, and `node_modules`. |
| `cli/src/security/ignoreFilter.ts` | Root and nested `.gitignore` matcher backed by `ignore`; evaluated after `secretDenylist` so negation rules cannot bypass secret denial. |
| `cli/src/security/binaryGuard.ts` | Known binary extension checks and `BINARY_SNIFF_BYTES` null-byte / UTF-8 / control-ratio sniffing. |
| `cli/src/security/workspaceFence.ts` | Unified `WorkspaceFence` exposing `resolveAllowedPath`, `isPathAllowed`, `assertReadableTextFile`, and deterministic filtered `listAllowedDirectoryEntries`. |
| `cli/src/tools/tree.ts` | Deterministic sorted directory tree walk bounded by depth, entry count, and UTF-8 byte budget. |
| `cli/src/tools/search.ts` | Literal and regex per-line search over non-binary allowed files under `MAX_SCANNABLE_FILE_BYTES`, with bounded context and hit/byte caps. |
| `cli/src/tools/readLines.ts` | Batched 1-based inclusive line reader (1 to 8 items) enforcing `MAX_LINES_PER_FILE` and total UTF-8 byte budget with line-preserving continuation metadata. |
| `cli/src/tools/gitDiff.ts` | Shell-free `child_process.execFile` `git diff --relative --no-ext-diff --no-textconv --no-color` runner that scrubs secret/ignored/binary diff sections and enforces `maxBytes`. |
| `cli/src/mcp/schemas.ts` | Exact `MCP_TOOL_DEFINITIONS` for the 4 read-only tools and strict runtime parameter validators. |
| `cli/src/mcp/dispatcher.ts` | `createMcpDispatcher(workspaceRoot)` handling `initialize`, `notifications/initialized`, `ping`, `tools/list`, and `tools/call`. |

### Planned Milestone 2–4 modules

| Module | Responsibility |
| --- | --- |
| `relay_client` (Milestone 3) | Outbound WebSocket connection lifecycle and request/response transport. |
| `cli` daemon (Milestone 3) | Argument handling, folder latching, startup/shutdown, and live terminal audit feed. |
| `relay/` Worker + DO (Milestone 2/4) | Streamable HTTP `/mcp`, WebSocket `/ws`, and Phase 2 `/view/<ephemeral-token>/`. |

## Hardwired security fence & resource caps

- **Containment:** `resolveWorkspaceRoot` and `resolveContainedPath` canonicalize root and target paths with `fs.realpath`, rejecting null bytes, `..` traversal, absolute paths outside root, and symlinks/junctions escaping `canonicalRoot`.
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
- **Audit Feed (Milestone 3):** Log remote read requests in real time to the local terminal without printing file contents, secret values, or access tokens.

## Diet read-only MCP surface

Exactly four tools are exposed (`MCP_PROTOCOL_VERSION = "2025-03-26"`):

| Tool | Input Schema | Output Contract |
| --- | --- | --- |
| `tree` | `{ subpath?: string, depth?: integer (0..8, default 4), maxEntries?: integer (1..500, default 200) }` | `{ root, tree, entryCount, truncated, byteLength }` |
| `search` | `{ pattern: string (minLength 1), mode?: "literal" \| "regex" (default "literal"), subpath?: string, contextLines?: integer (0..5, default 2), maxHits?: integer (1..100, default 50) }` | `{ hits, hitCount, scannedFiles, truncated, byteLength }` |
| `read_lines` | `{ items: Array<{ path: string, startLine?: integer (>=1), endLine?: integer (>=startLine) }> (1..8 items) }` | `{ items: [{ path, startLine, endLine, totalLines, content, truncated, nextStartLine? }], truncated, remainingItems, byteLength }` |
| `git_diff` | `{ staged?: boolean (default false), paths?: string[], maxBytes?: integer (1..98304, default 65536) }` | `{ isGitRepository, staged, diff, truncated, byteLength, excludedFiles, message? }` |

JSON-RPC error codes: `PARSE_ERROR (-32700)`, `INVALID_REQUEST (-32600)`, `METHOD_NOT_FOUND (-32601)`, `INVALID_PARAMS (-32602)`, `INTERNAL_ERROR (-32603)`, and `WORKSPACE_OFFLINE (-32001)`.

## Milestone roadmap

1. **Local Engine & Security Suite (Implemented):** npm workspaces TypeScript monorepo (`shared/`, `cli/`), hardwired security fence, 4 bounded tools, MCP dispatcher, and Vitest security/tool/MCP test suites.
2. **Cloudflare Relay (Next):** Implement the Worker/Durable Object relay, hibernating outbound CLI connection, and authenticated Streamable HTTP MCP bridge with zero cloud file storage.
3. **Plug-and-Play Hot-Swap CLI:** Deliver `dirpeek` startup, the sticky MCP URL, live audit feed, clean shutdown, and folder switching without client reconfiguration.
4. **Phase 2 Browser Agent View:** Add token-protected zero-JS HTML/plain-text access, bounded views, and the required no-index/no-store headers.
5. **Public Release:** Complete security and interoperability verification, installation and setup documentation, user-requested release notes, and a reviewed versioned release.
