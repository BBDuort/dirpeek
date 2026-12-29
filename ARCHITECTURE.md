# Architecture

Each local Node process owns one workspace through `McpDispatcher` and `WorkspaceFence`. Multiple `dirpeek perma` processes can share a relay. The local operator selects the folder each process exposes. MCP clients get six read-only tools. Remote writes, patches, deletes, shell execution and credential management remain unavailable.

**v0.9.0 — Tool Ergonomics.** Package versions and `SERVER_VERSION` are `0.9.0`. See [setup](README.md), [security](SECURITY.md) and [history](CHANGELOG.md).

For the [v0.9.0 upgrade](README.md#upgrading-to-v090), rebuild the CLI, restart sessions and refresh the MCP connector. `relay/src/**` is unchanged, so existing `v0.8.0` managed Cloudflare relays do not require `dirpeek perma update`. For older relays, follow the [v0.8.0 upgrade](README.md#upgrading-to-v080).

## Module map

Node 20+, npm workspaces, strict TypeScript, ESM and Vitest. `npm run verify` builds shared then CLI to `dist/` with declarations, typechecks all workspaces, runs tests, bundles the Worker locally with Wrangler and runs `npm run check:comments`. `scripts/check-comments.mjs` parses maintained workspace and root TypeScript, excluding dependencies and builds.

Paths below are relative to each package's `src/`. File names omit `.ts`.

| Package | Start here |
| --- | --- |
| `@dirpeek/shared` | `constants` and `types` cover RPC, MCP, caps and denied names. `relayConstants` and `relayTypes` define routes, headers, timing and envelopes. `workspace` validates, sanitizes and normalizes workspace names. `mcpHttp` validates HTTP payloads across all modes. |
| `@dirpeek/cli` | `index` exports the library. `bin` starts `cli/run`. `constants` and `errors` define limits and failures. |
| `@dirpeek/relay` | `index` exports `worker` (routing, `auth`, `mcpPayload`, `responses`) and `durableObject` (`session`, `workspaceAssignment`, `supersededSessions`, `workspaceSockets`, `workspaceRouting`, `envelopes`, `types`, `constants`). `relay/wrangler.toml` binds `RELAY_DO` to `DirpeekRelayDurableObject` via `new_sqlite_classes`. |

| CLI directory | Responsibility |
| --- | --- |
| `mcp/` | `dispatcher` routes calls. `schemas` publishes `MCP_TOOL_DEFINITIONS` and re-exports runtime checks in `validators`. `present` and `presentSearch` format typed results. `presentBudget` bounds tree and diff text. |
| `security/` | `workspaceFence` combines `pathGuard`, `secretDenylist`, `ignoreFilter` and `binaryGuard` for direct reads and sorted directory walks. |
| `tools/` | `tree`, `treeWalk`, `treeGit`. `search` uses `regexWorker`. `readLines` uses `readSymbols`. `gitDiff` uses `gitDiffArgs`, `gitPatch`, `gitRunner`, `gitFence` and `gitUntracked`. Helpers include `bounds`, `glob`, `lineSplitter` and `textPreview`. |
| `tools/outline/` | `index` dispatches by `language` and `constants`, including `extractKotlin`, `extractJava` and `extractCSharp`. `stripper` aligns lines for code extractors and `imports`. `braceScopes` tracks bodies. `extractMarkdown` reads raw lines. `format` budgets output. |
| `temp/` | `server`, `auth`, `payload` and `responses` implement loopback HTTP for both local modes. `cloudflaredInstaller`, `tunnelRunner` and `tunnelOutput` manage Quick Tunnels. |
| `relay/` | `client` owns outbound WebSocket state. `url` builds endpoints and auth headers, `envelopes` checks frames, `backoff` schedules retries and `audit` builds local request summaries. |
| `cli/` | `args`, `serveArgs` and `run` dispatch commands. `workspaceArgs` validates aliases and `workspaceTarget` creates a dispatcher for all three transports. `format` re-exports `helpFormat` (menus and help) and handles banners, summaries, redaction and audits. See also `serveFormat`, `sessionHotkeys`, `prompt`, `clipboard`, `config` and `serveToken`. |

## Read-only MCP contract

MCP `2025-03-26` over JSON-RPC `2.0` supports `initialize`, `notifications/initialized`, `ping`, `tools/list` and `tools/call`. Unknown tools and unexpected argument keys fail validation.

All six `tools/list` entries share the frozen `READ_ONLY_TOOL_ANNOTATIONS` object. Each tool's `annotations` set `readOnlyHint` and `idempotentHint` to `true`, and `destructiveHint` and `openWorldHint` to `false`. The dispatcher omits the optional `title`.

**v0.6.0 breaking change.** The dispatcher places plain text in `result.content[0].text` for successful calls across all transports. Decode only the outer JSON-RPC message. The previous inner JSON serialization is gone. `tools/list` still returns structured schemas with shorter descriptions.

`createMcpDispatcher(root, { workspaceName })` exposes the canonical root and local name. Without `--name <alias>` or `--name=<alias>`, it sanitizes the canonical basename and falls back to `default`. Names allow 1–64 ASCII letters, digits, dots, underscores and hyphens.

`workspaces` accepts omitted arguments or `{}`. Local dispatch returns `workspaces (1):` and the name on the next line. The relay lists names sorted by case-insensitive key, even when no CLI is connected (then it returns `No workspaces are currently latched.`). The five file tools accept an optional top-level `workspace`. The relay or local validator checks it case-insensitively and removes it before file execution. Invalid selectors and invalid discovery arguments return `-32602`. Unknown names and ambiguous calls return `isError: true` with the active names. Each batch targets one root.

The table describes the **local TypeScript executors**. A `?` marks an optional field, `=` gives a default and booleans default to false except `lineNumbers`.

| Tool | Input | Local result fields |
| --- | --- | --- |
| `tree` | `subpath?`, `glob?`, `depth?=4` (0–8), `maxEntries?=200` (1–500), `includeStats?`, `includeGit?` | `root, tree, entryCount, truncated, byteLength, git?: TreeGitInfo` |
| `search` | `pattern` (1–256), `mode?=literal` or `regex`, `ignoreCase?`, `subpath?`, `glob?`, `filesOnly?`, `contextLines?=2` (0–5), `maxHits?=50` (1–100) | `matches: [{path, hunks: [{startLine, endLine, matchLines, content, lineTruncated?}]}], files?, hitCount, scannedFiles, truncated, byteLength` |
| `read_lines` | `lineNumbers?=true`, `items: [{path, symbol?, startLine?, endLine?}]` (1–8; `endLine` clamps to EOF) | `items: [{path, symbol?, error?, startLine, endLine, totalLines, content, truncated, lineTruncated?, oversizedLines?, nextStartLine?}], truncated, remainingItems, byteLength` |
| `git_diff` | `staged?`, `baseRef?`, `commit?`, `statOnly?`, `includeUntracked?`, `paths?: string[]`, `maxBytes?=65536` (1–98304) | `isGitRepository, staged, baseRef?, commit?, commitInfo?: {hash, subject, date}, statOnly?, includeUntracked?, diff, truncated, byteLength, excludedFiles, untrackedFiles?, message?` |
| `outline` | `subpath?`, `glob?`, `maxFiles?=30` (1–100), `includeImports?` | `outline, fileCount, skippedFiles, truncated, byteLength` |

### MCP text presentation

Presenters use only the fields returned by the fenced executors. They omit `byteLength`, empty collections and inactive flags. All line ranges are 1-based and inclusive.

- `tree` preserves the indented tree. Optional `[git]` details show repository state, rename arrows, stats, recent commits, exclusions and availability flags. A final `[truncated]` applies to the combined result.
- `search` groups hits under `=== path ===`. `L<n>* ` marks a hit, `L<n>: ` marks context and `---` separates gaps. Clipped hunks carry `[line truncated]`. A truncation footer counts displayed hits and scanned files. `filesOnly` gives counts and first lines per path. Empty results report the scan count.
- `read_lines` prefixes content with `=== path#symbol [Lstart-end/total] ===`, omitting `#symbol` for ranges. Headers carry `nextStartLine`, `lineTruncated` and `oversized=L<n>` when applicable. Empty content shows `(empty)`. A batch footer reports pending `remainingItems` or otherwise unmarked truncation.
  Multi-item reads preserve successful items and show fence or symbol failures as `=== path#symbol [error] ===` followed by the message. The dispatcher sets `isError` for a batch only when every item failed and `remainingItems` is zero.
- `git_diff` shows a non-repository message or the patch/stat text with optional comparison metadata (`statOnly`, `includeUntracked`), exclusions, trailing `untracked:` paths (omitted when `includeUntracked` is true) and truncation. The header omits the short hash when it matches the requested commit ignoring case. An empty comparison shows `(no changes)`.
- `outline` preserves formatted sections or reports no symbols. A single status line summarizes truncation and skipped files, inline for an empty result.

### Limits and execution

The default budget is 65,536 UTF-8 bytes. Search, outline, batched reads and trees with Git budget the serialized local result including escapes and metadata. Plain trees measure tree text. Git diffs apply `maxBytes` to patch or stat text.

The compact read and outline formats fit inside their serialized budgets. If search labels would overflow, the presenter removes context first, then bounds hits and reports the displayed count. Trees and diffs reserve space for status and cut whole lines if the text or its JSON encoding grows too large. The combined diff presentation uses the larger of the default budget and `maxBytes`, up to 98,304 bytes. Transport checks still bound the complete HTTP response and relay frame.

- **Globs** accept `*`, `?`, `**` and simple brace groups. Reject blank, control-bearing, malformed or over-256-character patterns. Slash-free patterns match basenames. Slashes select workspace-relative POSIX paths and `./` anchors at the root.
- **Tree** walks sorted entries depth first. Depth zero shows only the root. Globs keep matches and ancestors, searching below display depth if needed. Folded counts include all allowed direct children. Stats count LF bytes plus an unterminated final line, size only for binary or oversized files. Subpath-scoped Git reports repository presence, branch, head, detached state, up to 100 status entries, excluded count, 4,096 stat bytes, five recent commits and truncation. Failures set `incomplete` and `statusUnavailable`, `diffStatUnavailable` or `recentCommitsUnavailable`.
- **Search** matches lines literally on the main thread or by regex in a terminable worker (2 s deadline), with optional `ignoreCase` (default `false`; lowercase comparison for literal, `"i"` flag in the regex worker). Merge overlapping context per file, clip previews to 500 characters and trim context first. `filesOnly` limits files, returning empty `matches` and `files` with `path, matchCount, firstLineNumber`.
- **Outline** emits `=== path [language] ===` and whole lines like `L10-42 ## Usage`. Single numbers denote one-line or unknown ranges. Supports TS/JS including JSX/TSX, Python, Rust, Lua/Luau, Go, C/C++, Kotlin (`.kt`, `.kts`), Java (`.java`) and C# (`.cs`). Target TS declaration files explicitly. Count binary, oversized and unsupported files as skipped. Cap each file at 100 symbols and 30 distinct imports in source order (256 characters each, never loaded). Mark partial files `[truncated]` and flag any overflow.
- **Markdown** (`.md`, `.markdown`) yields `section` symbols from `extractOutlineSymbols` for ATX levels 1–6. Backtick and tilde fences hide headings until a matching run at least as long closes them. Normalize spacing and closing hashes. A stack tracks immediate parents. Sections end before the next equal or shallower heading or at EOF, excluding trailing blanks. Omit prose and imports.
- **Reads** check each path and cache text, lines and lazy symbols per canonical file per batch. Choose a range or a nonblank, control-free `symbol` (≤256 characters) in any supported outline language, including Kotlin, Java and C#. Match case exactly with `name`, `Parent.name`, `Parent::name` or `Parent:name`. An unqualified type name selects the type over a same-named constructor when this leaves one match; use `Type.Type` to select its constructor. Offer up to 15 hints with ranges for ambiguity. Unknown ends select one line. Unsupported files need ranges. Open ranges default to 200 lines. Cap items at 400. Label even blank lines (`L42: `) unless disabled. Resume at `nextStartLine` without `symbol` after a cut, skipping the remainder of a UTF-8-safe first-line preview. `remainingItems` counts pending items.
- **Diff** defaults to working changes and lists up to 100 fenced untracked paths. Choose at most one of `staged: true`, `baseRef` (to working tree) or `commit` (against first parent or empty tree for roots). `includeUntracked: true` is allowed in working-tree and `baseRef` modes (rejected with `staged: true` or `commit`); `gitUntracked` routes each candidate through `WorkspaceFence.assertReadableTextFile` to emit synthetic unified `new file mode 100644` patches or merged `statOnly` counts bounded by `maxBytes`. Return short commit hash, subject (≤256 characters) and ISO committer date. Cut at line boundaries.

## Local security boundary

1. Resolve the root and targets with `realpath`. Reject absolute requests, NUL, `..` and escaping symlinks or junctions. Check both lexical and canonical paths.
2. Deny case-insensitive segments at every depth before ignore rules. The list covers `.env`, `.env.*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `id_ed25519*`, `credentials.json`, `.git` and `node_modules`. Negations cannot override it. Root and nested `.gitignore` caches reload live. Verify parent containment, `lstat` regular files only, reject symlinks and bound reads to 262,144 bytes.
3. Text scans cap files at 1,048,576 bytes. Reject binary extensions, NUL, excessive controls or invalid UTF-8 within the first 8,192 bytes. Each fatal decoder streams only when the sample is partial so split characters remain valid.
4. Run Git via shell-free `execFile` with a five-second timeout, bounded buffer, prompts, optional locks and fsmonitor disabled. Reject blank, control-bearing, dash-prefixed or over-256-character refs. Resolve once with `rev-parse --verify --end-of-options <ref>^{commit}`. Use literal pathspecs after `--` and disable external diff, text conversion and color. Check status, stats, untracked and both rename paths against the current fence, including contained ancestors for missing files. Exclude binary paths from patches, stats and untracked lists. Cross-check canonical `a/` and `b/` patch pairs against fenced `--numstat -z` for the same comparison.
5. Tool failures use `isError`. Unexpected OS errors become `Internal workspace read error`. RPC codes cover parse (`-32700`), invalid request (`-32600`), missing method (`-32601`), invalid params (`-32602`) and internal failure (`-32603`). Allowed files and commit subjects can still contain sensitive text.

## Transport contracts

### Shared HTTP

`POST /mcp` accepts a Bearer token and `POST /mcp/<token>` accepts a path credential. If both are present both must match. Compare SHA-256 digests in constant time. Missing credentials, mismatches and query tokens fail with `401`. Require `application/json` (`415`), limit streaming bodies to 262,144 bytes (`413`) and validate UTF-8 and JSON-RPC (`400`). Bound outgoing payloads too. Requests return JSON (`200`), accepted notifications an empty `202`.

`GET /health` returns only `{"ok":true}`. Unknown routes return empty `404`, wrong methods `405`. MCP alone enables wildcard CORS including `405` and `OPTIONS` (`204`) with Authorization, Content-Type, Accept, Mcp-Session-Id and MCP-Protocol-Version. HTTP responses set `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow, noarchive`.

### `serve` and `temp`

Both bind only `127.0.0.1`, use a fresh 32-byte random hex token by default and copy the URL at startup. `serveCommand` and `tempCommand` share `createLocalMcpHttpServer`. Shutdown closes local listeners.

- **Serve** starts no provider or tunnel. Decimal `--port` accepts 0–65535 (default 0 selects a free port). `--public-url` changes only the advertised base. Require HTTPS except HTTP on `127.0.0.1`, `localhost` or `[::1]`. Reject credentials, queries, fragments, ambiguous paths and `/mcp` segments. The operator owns TLS and proxy lifetime and strips any retained path prefix before forwarding.
- **Sticky serve** validates the workspace first. `--sticky` publishes private `serve.json` by exclusive hard link for concurrent starts. `--sticky --rotate` replaces it atomically before binding. Missing, corrupt or changed files fail authentication on every port independently of relay config.
- **Temp** opens an account-free Quick Tunnel to an ephemeral loopback port. Try `DIRPEEK_CLOUDFLARED_PATH`, managed `bin/`, PATH, then an atomic official GitHub download (180 s). `setupCommand` prepares config and binary. `--update` refreshes it and rejects overrides. Launch `cloudflared` without shell or token arguments. Require a timely `trycloudflare.com` URL. Stop the tunnel on shutdown and fail on unexpected loss.

### `perma`

`permaCommand` offers setup or existing config before `latchCommand` connects. Unconfigured noninteractive starts fail. Reject credentials, queries and MCP paths in relay bases. The Worker requires `DIRPEEK_SECRET` and strips MCP credentials before forwarding. `GET /ws` requires Bearer auth and upgrade (`426`).

**Treat the sticky MCP URL as an operator-only credential.** Since v0.8.0, `/mcp` and `/ws` share `DIRPEEK_SECRET`. Anyone with the URL can read every latched workspace and use the secret to connect or replace sessions on `/ws`. Separate MCP read tokens and WebSocket registration tokens are planned for a future release.

- The singleton `default` supports concurrent hibernating sockets without a dirpeek workspace count cap. `workspaceSockets` restores active entries from socket attachments. `workspaceRouting` validates tool names, argument objects and workspace selectors before routing. Discovery and routing errors bypass local audit. Relay-handled `tools/call` notifications with an omitted ID receive an empty `202`, including validation failures. Explicit `id: null` receives a JSON-RPC response. Other MCP methods go to the first sorted workspace.
- The CLI sends `X-Dirpeek-Workspace`, a latch UUID in `X-Dirpeek-Session-Id` and the SHA-256 hex digest of the canonical root in `X-Dirpeek-Workspace-Key`. The raw root stays local during registration. Only a user-supplied alias sets `X-Dirpeek-Workspace-Explicit: 1`. Attachments preserve the assigned name, key, explicit flag and session ID across hibernation.
- `workspaceAssignment` suffixes automatic collisions starting at `-2`, shortening the base as needed. A conflicting explicit alias closes with `4002` and no assignment header. The client exits with an error without retrying. A successful upgrade returns `X-Dirpeek-Assigned-Workspace`. The CLI displays the validated assignment and reuses it with `X-Dirpeek-Reconnect: 1`. Without a valid assignment it waits for a WebSocket pong before announcing a legacy connection.
- A fresh latch with the same key replaces the prior socket (`4001`). Keyed reconnects must match the active session for that key. If the key is free, normal name assignment applies, including suffixes and explicit conflicts. `supersededSessions` rejects displaced retries while the [in-memory guard](SECURITY.md#workspace-visibility-and-isolation) retains their IDs. Legacy clients without workspace headers use a default name and retain legacy replacement behavior.
- `RelaySession` checks the full UTF-8 WebSocket envelope against the 262,144-byte frame cap before sending or starting a timer. Oversized requests receive `413`. Oversized relay results return a bounded `413` error (`INTERNAL_ERROR -32603`) with the original ID when it fits. Requests correlate by socket and request ID. Closing a socket fails only its pending requests. Offline requests return `503` (`WORKSPACE_OFFLINE -32001`), and a 15-second timeout returns `504` (`RELAY_TIMEOUT -32002`). The relay forwards file payloads in memory only.
- Without a valid assignment header, a separate 10-second deadline requires a WebSocket control-frame pong. Text and JSON pongs only acknowledge heartbeats. An unconfirmed connection closes and retries with backoff.
- Auto-respond to `ping` with `pong`. Heartbeats run every 30 seconds with 10-second pong and handshake deadlines. Retry transient loss with bounded exponential backoff and jitter. Stop on replacement, `401` (`auth_failed`) or `404` (`relay_not_found`). Normal shutdown (`1000`) and replacement exit cleanly.

## Local controls and configuration

Bare `dirpeek` prints the menu offline. Single `c` copies and `r` reveals the URL. Ignore pastes and fragmented ANSI. Ctrl+C, SIGINT and SIGTERM restore terminal state. EOF or interrupt cancels prompts. Mask credentials by default. Sanitize controls in audits showing timing, sizes, method, tool, status and bounded path, range, symbol and ref summaries. Omit bodies, queries and secrets.

`initCommand` saves `config.json`. `urlCommand` masks the URL unless `--reveal` and supports `--copy`. Overrides are `DIRPEEK_CONFIG` (path), `DIRPEEK_RELAY_URL` and `DIRPEEK_SECRET`. Publish files atomically outside shared roots (`0600` on POSIX). Only created or owned directories get `0700`.

`relayLocator` finds the bundled relay or `DIRPEEK_RELAY_DIR`. `wranglerRunner` uses Node without a shell. `wranglerOutput` parses sanitized output. `cloudflareAuth` checks `whoami` and supports login. `cloudflareSetup` deploys, uploads via stdin, retries `/health` via `healthCheck`, saves Worker/account identity and copies the URL.

`cloudflareTarget` verifies `dirpeek-relay.<subdomain>.workers.dev` and stored account identity. `permaUpdateCommand` redeploys and checks health without changing secret or config. `permaRotateCommand` uploads via stdin, replaces config, copies the URL and warns on environment override. `permaResetCommand` deletes Worker and relay config, keeping `cloudflared` and `serve.json`. Only explicit absence or `10007` counts as deleted. Ambiguous failures preserve config. Rotate and reset require confirmation or `--yes`.

## Milestone roadmap

1. Local engine, security fence, bounded tools and dispatcher.
2. Worker and Hibernating Durable Object relay.
3. Outbound WebSocket client, sticky configuration and masked audit.
4. Automated relay onboarding and URL management.
5. Temporary Quick Tunnels, permanent sessions and CLI menu.
6. Git context, outlines, search improvements and session hardening.
7. Compact ranges, imports, numbered symbol reads, commit diffs and `serve`.
8. Kotlin, Java and C# outlines and symbol reads.
9. Multi-workspace latching, discovery and selection on a shared permanent URL.
10. Tool ergonomics: `search` `ignoreCase`, `git_diff` fenced `includeUntracked` patches and stats, and clearer `read_lines`/`outline` schemas.

Future work includes a zero-JS `/view/` with ephemeral 256-bit tokens, the same fence, no indexing and no caching. Public release follows security, interoperability and release review.
