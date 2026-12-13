# Security policy

The v0.2.0 implementation includes the local read-only engine, Cloudflare relay, interactive CLI, and automated setup and URL commands (Milestones 1-3 and 4A). Release publication and tagging are separate steps. Phase 2 browser views remain planned.

## Implemented security boundary

Remote clients can invoke only four bounded read-only MCP tools: `tree`, `search`, `read_lines`, and `git_diff`. No remote file-writing, patching, deleting, or shell-execution tool exists. Local `dirpeek init` writes user configuration. Local `dirpeek setup` additionally invokes Wrangler to authenticate, deploy the relay, upload a generated secret via stdin, verify liveness, and save config. These local setup actions are not exposed through MCP or the relay.

The local CLI canonicalizes its root and requested paths with `fs.realpath`, rejecting absolute requests, traversal, null bytes, and symlink or junction targets outside the latched root. Root and nested `.gitignore` rules reload after additions, edits, and deletions. Both lexical and canonical paths pass through a non-overridable secret denylist before ignore rules: `.env`, `.env.*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `id_ed25519*`, `credentials.json`, `.git/`, and `node_modules/` are denied at any depth. Ignore negations cannot restore denied access.

Text reads reject known binary extensions and sniff for null bytes, invalid UTF-8, and excessive control characters. Tools enforce named byte, line, batch, entry, depth, and hit limits, with truncation metadata. `git_diff` uses shell-free `execFile`, disables external diff helpers and text conversion, validates requested paths, and removes secret, ignored, and binary diff sections before returning bounded output.

The relay fails closed without `DIRPEEK_SECRET`. MCP requests authenticate through a Bearer header or `/mcp/<secret>` path; CLI WebSocket connections require Bearer authentication. Constant-time token comparison hashes both inputs with SHA-256 and compares fixed-length digests without early byte exits. Query-string credentials are rejected. HTTP bodies and WebSocket frames have byte limits and runtime validation. Unknown routes return an empty `404`; `/health` exposes only liveness. Responses carry no-store and no-index headers.

Forwarding uses memory only. File contents, tool payloads, paths, and secrets are not persisted to Durable Object storage, KV, R2, D1, or application cloud logs. The Worker receives application payloads over TLS; zero storage does not hide them from the relay operator or control third-party infrastructure logging. Treat path-token MCP URLs as credentials. `dirpeek url` masks the token by default; `--copy` and successful setup copy the real URL to the local clipboard, while `--reveal` explicitly prints it. Generated setup secrets and their URL-encoded forms are redacted from setup error messages.

The local terminal audit feed reports request metadata, tool names, path/line summaries, byte counts, durations, and statuses. It omits file contents and search queries, masks the configured relay secret in audit/status output, and sanitizes terminal control characters. Paths remain visible locally. CLI configuration defaults to the user's platform config directory and uses atomic replacement with `0600` file permissions on POSIX. `DIRPEEK_CONFIG` can override its location; keep it outside latched folders and protect its filesystem permissions on Windows. Interactive secret input is echoed by the terminal; summaries mask it.

Read access can disclose sensitive text outside denylisted names. The fence is not an operating-system sandbox against concurrent hostile local filesystem changes. Share credentials only with intended clients, use HTTPS/WSS for remote relays, and stop the local CLI to end folder access. A replacement CLI session closes the previous session; authentication failures stop reconnecting.

## Planned Phase 2 browser views

`/view/` is not implemented. Its planned boundary requires ephemeral 256-bit tokens, the same local security fence, and `X-Robots-Tag: noindex, nofollow, noarchive` plus `Cache-Control: no-store` responses. These are future requirements, not current endpoints.

## Reporting a vulnerability

For `BBDuort/dirpeek`, use GitHub's [private vulnerability reporting](https://github.com/BBDuort/dirpeek/security/advisories/new) when enabled. Include affected commits or versions, impact, and minimal reproduction steps using synthetic data.

If private reporting is unavailable, open a minimal [GitHub issue](https://github.com/BBDuort/dirpeek/issues/new) requesting a private reporting channel. Do not publish exploit details, secrets, access URLs, or private file contents. Coordinate disclosure with the maintainer after a fix or mitigation is ready.
