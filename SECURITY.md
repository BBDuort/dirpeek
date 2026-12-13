# Security policy

The v0.3.0 implementation includes the local read-only engine, hardwired security fence, both remote transports (`dirpeek temp` loopback HTTP server + managed `cloudflared` Quick Tunnel, and `dirpeek perma` Cloudflare Worker + Hibernating Durable Object relay), interactive CLI lifecycle commands (`setup`, `url`, `init`, `perma reset`), and bare `dirpeek` command menu (Milestones 1–5). Release publication and tagging are separate steps. Phase 2 browser views remain planned.

## Implemented security boundary

Remote clients can invoke only four bounded read-only MCP tools across both `dirpeek temp` and `dirpeek perma`: `tree`, `search`, `read_lines`, and `git_diff`. No remote file-writing, patching, deleting, or shell-execution tool exists. Local CLI management commands — `dirpeek setup` (creating the private user config directory and downloading `cloudflared` into `<configDir>/bin/`), `dirpeek init` (writing local config), `dirpeek perma` first-run setup (invoking shell-free Wrangler to sign in, deploy `dirpeek-relay`, upload a generated `DIRPEEK_SECRET` via stdin, verify `/health`, and save config), and `dirpeek perma reset` (deleting the remote `dirpeek-relay` Worker and removing local `config.json` after explicit confirmation or `--yes`) — are strictly local user actions and are never exposed through MCP or any relay. Running bare `dirpeek` prints the command menu and makes zero network calls.

The local CLI canonicalizes its root and requested paths with `fs.realpath`, rejecting absolute requests, traversal, null bytes, and symlink or junction targets outside the latched root. Root and nested `.gitignore` rules reload after additions, edits, and deletions. Both lexical and canonical paths pass through a non-overridable secret denylist before ignore rules: `.env`, `.env.*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `id_ed25519*`, `credentials.json`, `.git/`, and `node_modules/` are denied at any depth. Ignore negations cannot restore denied access.

Text reads reject known binary extensions and sniff for null bytes, invalid UTF-8, and excessive control characters. Tools enforce named byte, line, batch, entry, depth, and hit limits, with truncation metadata. `git_diff` uses shell-free `execFile`, disables external diff helpers and text conversion, validates requested paths, and removes secret, ignored, and binary diff sections before returning bounded output.

### Transport authentication & isolation

- **Temporary Quick Tunnel (`dirpeek temp`):** Binds a local Streamable HTTP MCP server strictly to `127.0.0.1` on an ephemeral port (`0`), protected by a fresh per-session 256-bit (32-byte) cryptographically random hex token. `cloudflared` is spawned without a shell (`shell: false`) pointing only at `http://127.0.0.1:<port>`; the session token is never passed in `cloudflared` process arguments. Requests authenticate via `/mcp/<token>` or `Authorization: Bearer <token>` using SHA-256 constant-time comparison (`crypto.timingSafeEqual`), requiring both to match if both are supplied and rejecting query-string tokens (`401`). Stopping the session (`Ctrl+C`, `SIGINT`, or `SIGTERM`) closes the tunnel and loopback HTTP server and destroys the ephemeral token permanently.
- **Permanent Cloudflare Relay (`dirpeek perma`):** The Worker fails closed without `DIRPEEK_SECRET`. MCP requests authenticate through a Bearer header or `/mcp/<secret>` path; CLI WebSocket connections on `/ws` require Bearer authentication. Constant-time token comparison hashes both inputs with SHA-256 and compares fixed-length digests without early byte exits. Query-string credentials are rejected (`401`). `dirpeek perma reset` invokes shell-free `wrangler delete --name dirpeek-relay --force` and removes local `config.json` while leaving `<configDir>/bin/cloudflared` intact.
- **Shared HTTP/Protocol Hardening:** Both the Cloudflare relay and the local loopback MCP server enforce `MAX_RELAY_PAYLOAD_BYTES` streaming body limits (`413`), strict JSON-RPC 2.0 validation, dark empty `404` responses for unknown routes, minimal liveness-only `GET /health` (`{"ok":true}`), and `Cache-Control: no-store` plus `X-Robots-Tag: noindex, nofollow, noarchive` on every response.

### Data handling, secrets, and terminal masking

Forwarding uses memory only. File contents, tool payloads, paths, and secrets are not persisted to Durable Object storage, KV, R2, D1, or application cloud logs. Because network traffic passes through Cloudflare infrastructure (your Workers relay in `perma` mode, or Cloudflare Quick Tunnel edge in `temp` mode), zero storage does not hide payloads from the tunnel/relay operator or control third-party infrastructure logging.

Treat path-token MCP URLs as credentials:

- `dirpeek url` and startup banners mask tokens by default (`<DIRPEEK_SECRET>` or `<SESSION_TOKEN>`).
- Clipboard copy (`dirpeek url --copy`, automatic copy on startup/setup, and pressing `c` in `dirpeek temp`) copies the real URL to the local clipboard without printing the raw token to stdout.
- Explicit reveal (`dirpeek url --reveal`, `dirpeek temp --reveal`, or pressing `r` in `dirpeek temp`) prints the full URL to stdout only when the user asks for it.
- Generated setup secrets, session tokens, and their URL-encoded forms are redacted from error messages and live audit lines.

The local terminal audit feed reports request metadata, tool names, path/line summaries, byte counts, durations, and statuses. It omits file contents and search queries, masks active secrets/tokens in audit/status output, and sanitizes terminal control characters. Paths remain visible locally. CLI configuration defaults to the user's platform config directory and uses atomic replacement with `0600` file permissions on POSIX (`0700` for the config directory). `DIRPEEK_CONFIG` can override its location; keep it outside latched folders and protect its filesystem permissions on Windows. Interactive secret input is echoed by the terminal; summaries mask it.

Read access can disclose sensitive text outside denylisted names. The fence is not an operating-system sandbox against concurrent hostile local filesystem changes. Share credentials only with intended clients, use HTTPS/WSS for remote relays, and stop the local CLI to end folder access. In `dirpeek perma`, a replacement CLI session closes the previous session (`4001`), and HTTP `401` authentication failures stop reconnecting.

## Planned Phase 2 browser views

`/view/` is not implemented. Its planned boundary requires ephemeral 256-bit tokens, the same local security fence, and `X-Robots-Tag: noindex, nofollow, noarchive` plus `Cache-Control: no-store` responses. These are future requirements, not current endpoints.

## Reporting a vulnerability

For `BBDuort/dirpeek`, use GitHub's [private vulnerability reporting](https://github.com/BBDuort/dirpeek/security/advisories/new) when enabled. Include affected commits or versions, impact, and minimal reproduction steps using synthetic data.

If private reporting is unavailable, open a minimal [GitHub issue](https://github.com/BBDuort/dirpeek/issues/new) requesting a private reporting channel. Do not publish exploit details, secrets, access URLs, or private file contents. Coordinate disclosure with the maintainer after a fix or mitigation is ready.
