# dirpeek

**dirpeek** is a strictly read-only Model Context Protocol (MCP) CLI and relay that gives local or web AI assistants (Gemini, ChatGPT, Claude) safe, bounded access to a local folder. The assistant can inspect a tree, find symbols, search text, read selected lines, and review Git changes without uploading a repository snapshot.

Choose `dirpeek serve` for localhost or your own HTTPS tunnel, `dirpeek temp` for a one-time Cloudflare Quick Tunnel, or `dirpeek perma` for a reusable Cloudflare relay. All three enforce the same local file restrictions.

**v0.9.0 — Tool Ergonomics.** Adds `ignoreCase` to `search`, fenced `includeUntracked` patches and stats to `git_diff`, `endLine` EOF clamping clarification on `read_lines`, and Luau in the `outline` schema description. Multi-Workspace Latching from v0.8.0 stays intact. Upgrading from v0.8.0 needs no relay redeploy — see [Upgrading to v0.9.0](#upgrading-to-v090). If upgrading from an older relay, follow the [v0.8.0 upgrade steps](#upgrading-to-v080).

## 30-Second Quickstart

Requires **Node.js 20+**.

### Install / Build from Workspace

```bash
git clone https://github.com/BBDuort/dirpeek.git
cd dirpeek
npm install
npm run build
npm link --workspace=@dirpeek/cli
```

Run `dirpeek` with no arguments anytime to see the command menu:

```bash
dirpeek
```

---

### Mode 1: Instant One-Time Link (`dirpeek temp`) — No Account Needed

Best when you want to share a folder right now without creating any cloud account.

```bash
# Optional one-time prep (downloads cloudflared into dirpeek's private config folder)
dirpeek setup

# Open an instant read-only link for your current folder (auto-copies to clipboard)
cd my-project
dirpeek temp
```

You can also target a specific folder: `dirpeek temp ./path/to/folder`.
To force-refresh dirpeek's managed `cloudflared` binary later, run `dirpeek setup --update`.

While `dirpeek temp` is running, use the live keyboard controls:

- **`c`** — re-copy your one-time MCP URL to the clipboard (keeps your secret token hidden on screen)
- **`r`** — reveal and print the full one-time MCP URL once if you need to copy it manually
- **`Ctrl+C`** — stop sharing and kill the temporary link permanently

---

### Mode 2: Permanent Sticky Link (`dirpeek perma`) — Free Cloudflare Account

Use one sticky URL for multiple projects. Run `dirpeek perma` in a separate terminal for each folder. Dirpeek sets no workspace count limit. Each process keeps its own read-only file restrictions.

```bash
cd my-project
dirpeek perma
```

- **First run:** `dirpeek perma` asks whether you want to:
  1. **Create a new private Cloudflare relay (recommended)** — signs into your free Cloudflare account, deploys your private `dirpeek-relay` Worker (SQLite Hibernating Durable Object on Cloudflare's Free Tier), generates and uploads a 256-bit `DIRPEEK_SECRET`, verifies `/health`, saves your local config, and copies your sticky URL.
  2. **Connect an existing relay** — paste your existing relay URL and `DIRPEEK_SECRET`.
- **Stays latched immediately:** Right after setup finishes, your folder is live and ready to query — no second command needed.
- **Live keyboard controls:** While `dirpeek perma` is running, press **`c`** to re-copy your sticky MCP URL (masked confirmation), **`r`** to reveal the full sticky URL once, or **`Ctrl+C`** to unlatch and exit cleanly.
- **Independent sessions** let you stop one folder with `Ctrl+C` while the others stay available. Starting another session for the same canonical path replaces its previous session, which exits cleanly (`4001`).
- **Get your sticky URL anytime:**
  ```bash
  dirpeek url          # Masked URL (safe for screen-sharing)
  dirpeek url --copy   # Copy full sticky MCP URL to clipboard without printing it
  dirpeek url --reveal # Print full sticky MCP URL to stdout
  ```
- **Future-proof lifecycle management from any directory:**
  ```bash
  dirpeek perma update        # Redeploy relay Worker in-place (keeps DIRPEEK_SECRET & sticky URL unchanged)
  dirpeek perma rotate        # Rotate DIRPEEK_SECRET in-place, revoke old URLs, and copy new sticky URL
  dirpeek perma rotate --yes  # Non-interactive secret rotation
  dirpeek perma reset         # Asks for confirmation, deletes remote Worker & local config.json
  dirpeek perma reset --yes   # Non-interactive reset
  ```
  `dirpeek perma reset` preserves both the local `cloudflared` binary and the independent `serve.json` token.

#### Choosing a workspace

Run `dirpeek perma ./frontend/app` in one terminal and `dirpeek perma ./backend/app` in another. The first gets `app`, the second gets `app-2`. The startup banner shows the requested name. Check the `CONNECTED` line for the assigned name. Reconnects request the last assignment. If another folder took the name during a disconnect, an automatic name gets a new suffix. For a predictable alias, use `dirpeek perma ./backend/app --name api`. If an explicit name is taken by another folder, the command exits with an error (`4002`). Pick another alias.

All three modes accept `--name <alias>` or `--name=<alias>` with 1–64 ASCII letters, digits, dots, underscores or hyphens. Otherwise dirpeek sanitizes the canonical folder name and falls back to `default` if needed. The permanent relay receives this name and a SHA-256 hex digest of the canonical path as the workspace key. The raw absolute path stays local during registration.

For aliases starting with `-`, use `--name=-alias`. The management subcommands `perma update`, `perma rotate` and `perma reset` do not accept `--name` in either position. To share a folder with one of those names, give its path, for example `dirpeek perma ./update --name docs`.

**Treat the sticky URL as an operator-only credential.** Since v0.8.0, `/mcp` and `/ws` share `DIRPEEK_SECRET`. Anyone with the URL can read every latched workspace and connect or replace relay sessions. Use only trusted connectors and choose aliases that are safe to share. Stop each session when you finish.

**Existing managed relays** need a one-time `dirpeek perma update` for multi-workspace routing. Restart the CLI sessions and refresh the MCP connector to load the new schemas. The sticky URL and secret stay the same.

---

### Mode 3 — Local HTTP or your own HTTPS tunnel (`dirpeek serve`)

Run without a Cloudflare account, Worker, Wrangler or `cloudflared`. A client on this computer can use the copied URL directly.

```bash
dirpeek serve
dirpeek serve ./my-project --port 8787
dirpeek serve ./my-project --port=8787 --sticky
dirpeek serve ./my-project --port 8787 --sticky --rotate
```

Run one command at a time. The server always listens on `127.0.0.1`. The default `--port 0` asks the OS for a free port. The banner shows the actual address, token mode and masked MCP URL. Press **c** to copy again, **r** to print once or **Ctrl+C** to stop. If clipboard access fails, use **r** or start with `--reveal` in a private terminal.

A fresh 256-bit token expires on shutdown. `--sticky` reuses the token in `<configDir>/serve.json` across folders and restarts. Keep the port or public base stable to keep the entire URL stable. `--sticky --rotate` replaces the token **before binding**, even if that port later proves busy. Update your clients with the new URL. `dirpeek url` and `perma reset` manage only the permanent relay.

#### Connecting through a tunnel or reverse proxy

Web clients need an externally reachable HTTPS endpoint. Choose a fixed local port and run one of these independently. Substitute your hostname and use a TLS endpoint you trust.

| Option | Example for port 8787 |
| --- | --- |
| [Tailscale Funnel](https://tailscale.com/docs/reference/tailscale-cli/funnel) | `tailscale funnel 8787` |
| [ngrok](https://ngrok.com/docs/gateway/agent/cli) | `ngrok http 8787` |
| [Caddy](https://caddyserver.com/docs/quick-starts/reverse-proxy) | `caddy reverse-proxy --from mcp.example.com --to 127.0.0.1:8787` |
| [SSH reverse forwarding](https://man.openbsd.org/ssh.1) | `ssh -N -R 127.0.0.1:8787:127.0.0.1:8787 user@proxy.example.com` with an HTTPS proxy such as Caddy or Nginx on that host forwarding to its loopback port |

Once you know the external base URL, start the server with that address.

```bash
dirpeek serve ./my-project --port 8787 --public-url https://my-box.ts.net
dirpeek serve ./my-project --port=8787 --public-url=https://mcp.example.com --sticky
```

`--public-url` changes the advertised address only. You manage the proxy, TLS, logging and teardown. The copied URL becomes `<base>/mcp/<token>`. For a base like `https://example.com/project/`, strip `/project` at the proxy so the local server receives `/mcp/<token>`. Omit credentials, query strings, fragments and `/mcp` segments. HTTP bases are allowed only for `127.0.0.1`, `localhost` or `[::1]`. Keep credentials out of proxy logs and stop the tunnel separately when finished.

---

## Connecting Your Web AI Client

Paste the copied HTTPS MCP URL from `temp`, `perma` or your own tunnel. A loopback URL works only for clients that can reach the same machine.

- **Gemini:** Open **Connected Apps** -> **MCP** -> paste your URL -> click **Next**.
- **ChatGPT:** Open **Custom MCP** -> paste your URL -> set **Authentication** to **No authentication** (authentication is embedded in the private 256-bit path token).
- **Header-capable MCP clients:** You may also target `/mcp` with `Authorization: Bearer <secret-or-token>`.

Each dispatched MCP request produces a single-line **live audit entry** with time, status, method or tool, argument summary, bytes and duration. The feed omits file contents, search patterns and active tokens. The permanent relay answers `workspaces` and routing errors directly, so these calls produce no local audit entry.

---

## Six Read-Only MCP Tools

`tools/list` marks all six tools as read-only through MCP `annotations`. Your client may still ask for approval.

Call `workspaces` with `{}` to discover the available names. The other five tools accept a top-level `workspace` argument, matched case-insensitively. Omit it for a single workspace, including `temp` and `serve`. When several folders are latched, supply it on each file call. A missing choice or unknown name returns a tool error listing available names.

All three transports return the same plain text. Headers identify files, and brief status tags appear only when needed. A `[truncated]` marker means the result is partial. Narrow the request or follow the read continuation hints.

| Tool | What It Gives Your AI |
| --- | --- |
| `workspaces` | Lists the currently latched names, one per line. Returns an empty-state message when the relay has no sessions. |
| `tree` | Filter files and ancestors with a POSIX `glob`. Folded directories count all allowed direct children. `includeStats` adds bytes and text line counts, with size alone for binary or oversized files. `includeGit` appends a fenced `[git]` block with branch, head, status, diff stats, recent commits and any `incomplete` or unavailable flags. |
| `outline` | Each `=== path [language] ===` section lists signatures and 1-based ranges for TS/JS/TSX/JSX, Python, Rust, Lua/Luau, Go, C/C++, Kotlin (`.kt`, `.kts`), Java (`.java`) and C# (`.cs`). Markdown (`.md`, `.markdown`) shows ATX headings outside code fences, without prose. `includeImports: true` adds distinct dependency targets for code only. `skipped=N` counts skipped files. |
| `search` | Search allowed text by literal or regex (`ignoreCase: true` for case-insensitive matching, default `false`), optionally filtered by POSIX `glob`. Under each `=== path ===`, `L12* ` marks a hit and `L13: ` marks context. `---` separates gaps. Previews are bounded and context is trimmed before hits. `filesOnly: true` gives lines like `src/app.ts (2 matches, first L12)`. |
| `read_lines` | Request up to eight inclusive ranges (`endLine` clamps to EOF), named declarations or Markdown sections. Headers like `=== src/app.ts#run [L3-8/20] ===` give the range and file length. `lineNumbers: false` removes the default `L<n>: ` labels. `lineTruncated` and `oversized=L3` flag previews. Resume at `nextStartLine` without `symbol` and resubmit any `remainingItems`. |
| `git_diff` | Inspect working changes, the index (`staged: true`), a revision against the working tree (`baseRef`), or one `commit`. Optionally add literal `paths`, `statOnly` and `includeUntracked` (default `false`). When `includeUntracked: true`, working-tree and `baseRef` modes emit synthetic unified `new file` patches or merged `statOnly` counts for fenced untracked text files, bounded by `maxBytes` and omitting the trailing `untracked:` list; disallowed with `staged: true` or `commit`. A header gives active options, commit details and any `excluded=N` count. |

In a multi-item `read_lines` request, missing or blocked files and failed symbol lookups appear as inline `[error]` blocks alongside successful reads. Check each block because `isError` is set only when the entire batch has finished and every item failed.

For Markdown, call `outline` with `{"subpath":"guide.md"}`. A line like `L10-42 ## Usage` identifies the section and its descendants. Pass `{"items":[{"path":"guide.md","symbol":"Usage"}]}` to `read_lines`. If more than one section has that name, use the immediate parent, for example `"Install.Usage"`.

### Example calls

These are tool arguments. Use the tool name in the first column.

| Tool | Arguments | Result |
| --- | --- | --- |
| `workspaces` | `{}` | `workspaces (2):` followed by `app` and `app-2` on separate lines. |
| `tree` | `{"workspace":"app-2","depth":1}` | The second project’s top-level entries. |
| `tree` | `{"glob":"src/**/*.ts","depth":1,"includeStats":true}` | Matching branches with counts such as `src/ (12 items)` at the depth limit. Counts include allowed children outside the glob. |
| `outline` | `{"subpath":"src/session.ts","includeImports":true}` | A file header, optional `imports: ./connect` and signatures such as `L3-5 method Session.open()`. |
| `search` | `{"pattern":"connect","glob":"src/**/*.ts","contextLines":1}` | File-grouped matches with one surrounding line on each side when available. |
| `read_lines` | `{"items":[{"path":"src/session.ts","symbol":"Session.open"}]}` | The declaration and body in one call, subject to size limits. Names are case-sensitive. Omit line bounds on a symbol item. |
| `read_lines` | `{"lineNumbers":false,"items":[{"path":"src/session.ts","startLine":3,"endLine":5}]}` | Lines 3 through 5 without labels. |
| `git_diff` | `{"commit":"HEAD","statOnly":true}` | Changes from the first parent, or the empty tree for a root commit, plus short hash, subject and committer date. |

---

## Command Reference

| Command | Description |
| --- | --- |
| `dirpeek` | Print the command menu and exit cleanly (`0`) |
| `dirpeek temp [directory] [--name <alias>] [--reveal]` | Start a temporary read-only session with a one-time `trycloudflare.com` link and live `c`/`r`/`Ctrl+C` keys |
| `dirpeek serve [directory] [--name <alias>] [--port <n>] [--public-url <url>] [--sticky] [--rotate] [--reveal]` | Serve on loopback. All value flags also accept `=`. See `dirpeek serve --help`. |
| `dirpeek perma [directory] [--name <alias>]` | Latch a folder to your permanent Cloudflare relay with live `c`/`r`/`Ctrl+C` keys (guided first-run setup if not configured) |
| `dirpeek perma update` | Redeploy your Cloudflare relay Worker in-place without changing `DIRPEEK_SECRET` or your sticky URL |
| `dirpeek perma rotate [--yes \| -y]` | Rotate `DIRPEEK_SECRET` in-place on Cloudflare and `config.json`, revoking old URLs and copying the new sticky URL |
| `dirpeek perma reset [--yes \| -y]` | Delete the remote `dirpeek-relay` Cloudflare Worker and remove local `config.json` (preserves `cloudflared`) |
| `dirpeek setup [--update]` | Prepare the local config folder and install (or `--update` force-refresh) `cloudflared` (zero cloud account required) |
| `dirpeek url [--copy \| --reveal]` | Show masked sticky MCP URL, copy real URL to clipboard, or print it explicitly |
| `dirpeek init [options]` | Manually configure relay URL and `DIRPEEK_SECRET` |
| `dirpeek --help \| -h` | Show detailed usage and environment variables |
| `dirpeek --version \| -v` | Print version |

---

## Manual Setup & Environment Overrides

If you prefer deploying the Cloudflare Worker yourself or running in headless/CI environments:

```bash
npx wrangler login
cd relay
npx wrangler secret put DIRPEEK_SECRET
npm run deploy
cd ..
```

Verify relay liveness (`HTTP 200` with `{"ok":true}`):

```bash
curl -i https://dirpeek-relay.<your-worker-subdomain>.workers.dev/health
```

Save your config manually with `dirpeek init`:

```bash
# Interactive
dirpeek init

# Non-interactive with an existing secret
dirpeek init --relay-url https://dirpeek-relay.<your-worker-subdomain>.workers.dev --secret <your-secret>

# Generate a new 32-byte hex secret automatically
dirpeek init --relay-url https://dirpeek-relay.<your-worker-subdomain>.workers.dev --generate-secret
```

Config is stored in your platform's user config directory (`0600` permissions on POSIX) outside your project folders.

### Environment Variables

- `DIRPEEK_CONFIG` — custom path to the permanent relay configuration. Its directory also holds `serve.json`. Keep both files outside shared folders.
- `DIRPEEK_RELAY_URL` — override configured Cloudflare relay URL
- `DIRPEEK_SECRET` — override configured Cloudflare relay secret
- `DIRPEEK_RELAY_DIR` — override package-relative `relay/` path used by Cloudflare setup, `perma update`, `perma rotate`, and `perma reset`
- `DIRPEEK_CLOUDFLARED_PATH` — override path to an existing `cloudflared` binary

---

## Upgrading

### Upgrading to v0.9.0

1. Pull the v0.9.0 changes and run `npm run build` from the repository root.
2. Restart your CLI sessions and **refresh the MCP connector** to pick up `search` `ignoreCase`, `git_diff` `includeUntracked`, the `read_lines` `endLine` EOF clamping description, and Luau in the `outline` schema description.
3. **`relay/src/**` did not change in v0.9.0.** Existing `v0.8.0` Cloudflare relay Workers do **not** require `dirpeek perma update`.

### Upgrading to v0.8.0

1. Pull the v0.8.0 changes and run `npm run build` from the repository root.
2. **Update your existing Cloudflare relay Worker once** for multi-workspace routing. Run `dirpeek perma update` for a managed relay. Your sticky URL and `DIRPEEK_SECRET` stay unchanged. Skip this step if you only use `temp` or `serve`.
3. Restart your CLI sessions and **refresh the MCP connector** to discover the `workspaces` tool and the `workspace` parameter on all five file tools. Existing calls still work with a single workspace.

### Upgrading to v0.7.0

Pull the latest changes, run `npm run build` and restart `dirpeek` for Kotlin (`.kt`, `.kts`), Java (`.java`) and C# (`.cs`) support in `outline` and `read_lines(symbol=...)`. **No Cloudflare relay Worker redeploy is required over v0.4.0–v0.6.2.** Earlier MCP output migrations below still apply when upgrading from older clients.

### Upgrading to v0.6.2

Rebuild and restart the local CLI, then refresh or re-sync your MCP connector to pick up the updated `tools/list` annotations. **No Cloudflare relay Worker redeploy is required over v0.4.0/v0.5.0/v0.6.0/v0.6.1.**

### Upgrading to v0.6.1

Rebuild the local CLI and refresh the connector for partial-success reads and corrected commit headers. **No Cloudflare relay Worker update is required over v0.4.0/v0.5.0/v0.6.0.**

### Upgrading to v0.6.0

**Breaking change for MCP clients.** Parse the JSON-RPC response once and use `result.content[0].text` directly. Successful `tools/call` responses now contain plain text with real newlines, quotes and backslashes. Remove any second `JSON.parse` on that field. Check `result.isError` as before. The five tools and their input schemas are unchanged apart from shorter descriptions.

Rebuild the CLI and refresh the connector. **No Cloudflare relay Worker update is required over v0.4.0/v0.5.0.** Local TypeScript callers can still use the typed tool executors.

### Upgrading to v0.5.0

Rebuild the CLI and refresh your MCP connector to discover the new schemas. Clients parsing tool output must migrate from `files[].symbols` to the `outline` string. `read_lines` now prefixes content lines with `L<n>: ` by default; set `lineNumbers: false` for raw text. **No Cloudflare relay Worker update is required over v0.4.0.**

### Upgrading to v0.4.0

Update and rebuild the local CLI, then refresh your MCP connector or open a fresh chat to discover the five-tool schemas. The `search` response replaces `hits` with file-grouped `matches` containing merged context hunks; clients consuming the old response must migrate.

The v0.4.0 release also changed `relay/`: MCP POST requests require `Content-Type: application/json` (otherwise `415`), and CLI WebSockets use `X-Dirpeek-Session-Id` and `X-Dirpeek-Reconnect` headers to prevent displaced sessions from reclaiming the relay. When upgrading a managed relay older than v0.4.0, run `dirpeek perma update` after updating the CLI to redeploy in-place without changing the sticky URL or `DIRPEEK_SECRET`. Legacy clients without session headers remain accepted, but need the updated CLI for reconnect ownership protection.

---

## Local Development & Verification

```bash
npm install
npm run verify
```

From the repository root, `npm run verify` builds shared and CLI, typechecks all workspaces, runs Vitest, bundles the Worker locally with Wrangler and checks TypeScript for comments and docstrings. Run the last check alone with `npm run check:comments`.

Run the compiled CLI via `node cli/dist/bin.js` or `npm run dirpeek -- <args>`, and run the relay locally against `workerd` with `npm run relay:dev`.

## Design Pillars

- **Strictly read-only** access includes five bounded file tools and `workspaces`. Remote clients cannot write, patch, delete or execute shell commands.
- **Three transports** share the local MCP dispatcher and interactive controls. Only `temp` and `perma` require Cloudflare infrastructure.
- **Hardwired Local Security Fence:** Canonical `realpath` containment, live-reloaded `.gitignore` filtering, non-overridable secret denylist, binary rejection, and `git_diff` scrubbing enforced locally.
- **In-memory forwarding** keeps payloads out of dirpeek cloud storage. Tunnel operators, proxies and clients have their own data handling policies.
- **Planned Phase 2 Browser-Agent View:** Ephemeral-token, zero-JS HTML/plain-text views under `/view/`.

See the [architecture and roadmap](ARCHITECTURE.md), [security policy](SECURITY.md), and [changelog](CHANGELOG.md). Licensed under [GNU GPL-3.0-only](LICENSE).
