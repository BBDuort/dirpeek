# dirpeek

A plug-and-play, strictly read-only local folder bridge for web AIs: cut Repomix context bloat through native MCP, without external tunnel binaries.

**Status: Early development — Milestone 1 (Local Read-Only Engine, Hardwired Security Fence, and Diet MCP Dispatcher), Milestone 2 (2A + 2B: Cloudflare Worker + Hibernating Durable Object Relay, Streamable HTTP CORS Polish, Wrangler/`workerd` Verification, and Self-Host Deploy Guide), and Milestone 3 (3A + 3B: Node 20+ `dist/` Build Pipeline, Outbound WebSocket Relay Client, Live `.gitignore` Reload, Fail-Fast `401` Auth, Sticky `dirpeek init` Config, Runnable `dirpeek` Binary, Hot-Swap Folder Latching, and Live Terminal Audit Feed) are complete.** Milestone 4A (`dirpeek setup` and `dirpeek url`) is implemented for v0.2.0. Automatic first-run onboarding (Pass 4B) and Phase 2 `/view/` remain planned.

## Quickstart & Usage

Requires **Node.js 20+**.

### 1. Build the CLI

```bash
npm install
npm run build
```

You can run the compiled binary directly via `node cli/dist/bin.js`, via `npm run dirpeek -- <args>`, or install `dirpeek` onto your `PATH` globally from the workspace:

```bash
npm link --workspace=@dirpeek/cli
dirpeek --version
```

### 2. Self-host your private Cloudflare relay (Free Tier)

`@dirpeek/relay` runs on the **Cloudflare Workers Free Tier** using a SQLite-backed Hibernating Durable Object (`new_sqlite_classes` in [relay/wrangler.toml](relay/wrangler.toml)) with zero cloud file storage.

#### Automated setup (`dirpeek setup`)

Run the guided local setup command from any directory to sign in to Cloudflare (if needed), deploy your private relay Worker, generate and upload `DIRPEEK_SECRET` via stdin, verify `/health`, save your config, and copy your sticky MCP URL to the clipboard:

```bash
dirpeek setup
```

Retrieve your sticky MCP URL anytime:

```bash
dirpeek url          # Masked URL (safe for screen-sharing)
dirpeek url --copy   # Copy real sticky MCP URL to clipboard without printing it
dirpeek url --reveal # Print real sticky MCP URL to stdout
```

#### Manual setup (`wrangler` + `dirpeek init`)

```bash
npx wrangler login
cd relay
npx wrangler secret put DIRPEEK_SECRET
npm run deploy
cd ..
```

Generate a 32-byte random secret with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` and supply the same value to Wrangler and `dirpeek init`. Alternatively, `dirpeek init --relay-url <your-relay-url> --generate-secret` saves a generated secret in your config file; copy it from there when Wrangler prompts. CLI summaries mask secrets.

Verify your deployed relay liveness (replace `<your-worker-subdomain>` with the `workers.dev` URL printed by Wrangler):

```bash
curl -i https://dirpeek-relay.<your-worker-subdomain>.workers.dev/health
```

Expected response: `HTTP 200` with `{"ok":true}` and `Cache-Control: no-store` / `X-Robots-Tag: noindex, nofollow, noarchive`. Unknown routes intentionally return an empty `404`, and authenticated `POST /mcp` requests return `503` (`WORKSPACE_OFFLINE`) whenever no local CLI is latched.

### 3. Configure `dirpeek` once (`dirpeek init`)

Run `dirpeek init` to save your relay URL and `DIRPEEK_SECRET` in your standard user config directory with `0600` file permissions on POSIX. Keep this file outside folders you latch; a custom `DIRPEEK_CONFIG` path can point anywhere:

```bash
# Interactive setup
dirpeek init

# Non-interactive setup with an existing secret
dirpeek init --relay-url https://dirpeek-relay.<your-worker-subdomain>.workers.dev --secret <your-secret>

# Or generate a new 32-byte hex secret automatically
dirpeek init --relay-url https://dirpeek-relay.<your-worker-subdomain>.workers.dev --generate-secret
```

For headless or CI environments, you can also override configuration via environment variables: `DIRPEEK_CONFIG` (custom `config.json` path), `DIRPEEK_RELAY_URL`, and `DIRPEEK_SECRET`.

### 4. Add your sticky MCP URL to your web AI client

Configure your web AI client once with your sticky Streamable HTTP MCP endpoint:

```text
https://dirpeek-relay.<your-worker-subdomain>.workers.dev/mcp/<DIRPEEK_SECRET>
```

(Clients that support custom headers may alternatively target `/mcp` with `Authorization: Bearer <DIRPEEK_SECRET>`.)

### 5. Latch any folder & hot-swap projects

```bash
cd my-project
dirpeek
```

Or pass a target directory explicitly:

```bash
dirpeek ./path/to/another-project
```

- **Live Audit Feed:** Every remote MCP request prints a single-line audit entry (timestamp, status, method/tool, path/line summary, byte size, duration) without ever printing file contents, secret values, or raw auth tokens.
- **Instant Hot-Swap:** Start `dirpeek` in another project folder and the relay seamlessly hands over the sticky MCP URL — your previous `dirpeek` process detects close code `4001` and exits cleanly (`0`) with zero client reconfiguration.
- **Fail-Fast Auth & Clean Unlatch:** Wrong or mismatched `DIRPEEK_SECRET` values fail fast on HTTP `401` with exit code `1`. Press `Ctrl+C` (`SIGINT`/`SIGTERM`) to unlatch cleanly; the relay immediately returns `503` (`WORKSPACE_OFFLINE`) until you latch another folder.

## Local development & verification

```bash
npm install
npm run build
npm run typecheck
npm test
npm run relay:dry-run
```

Run these commands from the repository root. You can also run the relay locally against `workerd` with `npm run relay:dev`. TypeScript source, tests, and configuration must contain no comments or docstrings; verification must distinguish comment tokens from URLs, globs, and regex/string literals.

## Design pillars

- **Read-Only by Design:** Only 4 read-only MCP tools (`tree`, `search`, `read_lines`, `git_diff`); zero remote write, patch, delete, or shell-execution tools.
- **4-Tool Diet MCP Surface:** Bounded output with explicit byte/line/entry budgets and continuation metadata for focused, one-turn context retrieval.
- **Hardwired Secret Fence:** Canonical `realpath` path containment, live-reloaded `.gitignore` filtering, a non-overridable secret denylist, binary rejection, and `git_diff` secret scrubbing enforced locally.
- **Invisible Sticky Relay with Zero Cloud Storage:** A built-in Cloudflare Worker and Hibernating Durable Object WebSocket relay (`relay/`, configured with a Workers Free Tier `new_sqlite_classes` migration) forward requests and results purely in memory; local file contents are never stored in the cloud.
- **Planned Browser-Agent HTML View (Milestone 4):** Ephemeral-token, zero-JS HTML/plain-text views for browser-based agents.

See the [architecture and roadmap](ARCHITECTURE.md), [security policy](SECURITY.md), and [changelog](CHANGELOG.md). Licensed under [GNU GPL-3.0-only](LICENSE).
