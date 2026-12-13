# dirpeek

Share any local folder with web AI assistants like **Gemini** and **ChatGPT** over native MCP — **strictly read-only**, zero cloud file storage, and zero Repomix copy-paste bloat.

Your AI can browse files, search text, read exact line ranges, and inspect `git diff`, while `.env` files, private keys, `.git/`, `node_modules/`, binary files, and `.gitignore` rules stay hard-blocked locally.

**Status (v0.3.0):** Dual-Mode Consumer UX (Milestones 1–5: local read-only engine, security fence, `dirpeek temp` instant Quick Tunnel with live hotkeys, `dirpeek perma` permanent Cloudflare free-tier relay with hot-swap and `dirpeek perma reset`, `dirpeek setup`, `dirpeek url`, and bare `dirpeek` command menu) is complete. Phase 2 browser-agent `/view/` HTML endpoints remain planned.

## 30-Second Quickstart

Requires **Node.js 20+**.

### Install / Build from Workspace

```bash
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

While `dirpeek temp` is running, use the live keyboard controls:

- **`c`** — re-copy your one-time MCP URL to the clipboard (keeps your secret token hidden on screen)
- **`r`** — reveal and print the full one-time MCP URL once if you need to copy it manually
- **`Ctrl+C`** — stop sharing and kill the temporary link permanently

---

### Mode 2: Permanent Sticky Link (`dirpeek perma`) — Free Cloudflare Account

Best for everyday use. You paste one sticky URL into your AI client **once**, then switch between projects anytime without ever editing your AI client settings again.

```bash
cd my-project
dirpeek perma
```

- **First run:** `dirpeek perma` asks whether you want to:
  1. **Create a new private Cloudflare relay (recommended)** — signs into your free Cloudflare account, deploys your private `dirpeek-relay` Worker (SQLite Hibernating Durable Object on Cloudflare's Free Tier), generates and uploads a 256-bit `DIRPEEK_SECRET`, verifies `/health`, saves your local config, and copies your sticky URL.
  2. **Connect an existing relay** — paste your existing relay URL and `DIRPEEK_SECRET`.
- **Stays latched immediately:** Right after setup finishes, your folder is live and ready to query — no second command needed.
- **Instant hot-swap across folders:** Run `dirpeek perma` in another project folder and the relay hands over your sticky URL automatically. Your previous terminal exits cleanly (`0`).
- **Get your sticky URL anytime:**
  ```bash
  dirpeek url          # Masked URL (safe for screen-sharing)
  dirpeek url --copy   # Copy full sticky MCP URL to clipboard without printing it
  dirpeek url --reveal # Print full sticky MCP URL to stdout
  ```
- **Reset your permanent relay from any directory:**
  ```bash
  dirpeek perma reset        # Asks for confirmation, deletes remote Worker & local config.json
  dirpeek perma reset --yes  # Non-interactive reset
  ```
  `dirpeek perma reset` leaves your local `cloudflared` binary intact so `dirpeek temp` keeps working.

---

## Connecting Your Web AI Client

Paste the copied MCP URL (either your temporary `trycloudflare.com/mcp/<token>` link or your permanent `workers.dev/mcp/<secret>` link):

- **Gemini:** Open **Connected Apps** -> **MCP** -> paste your URL -> click **Next**.
- **ChatGPT:** Open **Custom MCP** -> paste your URL -> set **Authentication** to **No authentication** (authentication is embedded in the private 256-bit path token).
- **Header-capable MCP clients:** You may also target `/mcp` with `Authorization: Bearer <secret-or-token>`.

Every remote request prints a single-line **live audit entry** in your terminal (timestamp, status, tool name, path/line summary, bytes, duration) without printing file contents, search queries, or raw secrets.

---

## Command Reference

| Command | Description |
| --- | --- |
| `dirpeek` | Print the command menu and exit cleanly (`0`) |
| `dirpeek temp [directory] [--reveal]` | Start a temporary read-only session with a one-time `trycloudflare.com` link and live `c`/`r`/`Ctrl+C` keys |
| `dirpeek perma [directory]` | Latch a folder to your permanent Cloudflare relay (guided first-run setup if not configured) |
| `dirpeek perma reset [--yes \| -y]` | Delete the remote `dirpeek-relay` Cloudflare Worker and remove local `config.json` (preserves `cloudflared`) |
| `dirpeek setup` | Prepare the local config folder and install `cloudflared` (zero cloud account required) |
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

- `DIRPEEK_CONFIG` — custom path to `config.json` (keep outside latched folders)
- `DIRPEEK_RELAY_URL` — override configured Cloudflare relay URL
- `DIRPEEK_SECRET` — override configured Cloudflare relay secret
- `DIRPEEK_RELAY_DIR` — override package-relative `relay/` path used by Cloudflare setup and `dirpeek perma reset`
- `DIRPEEK_CLOUDFLARED_PATH` — override path to an existing `cloudflared` binary

---

## Local Development & Verification

```bash
npm install
npm run build
npm run typecheck
npm test
npm run relay:dry-run
```

Run these commands from the repository root. You can run the compiled CLI directly via `node cli/dist/bin.js` or `npm run dirpeek -- <args>`, and run the relay locally against `workerd` with `npm run relay:dev`. TypeScript source, tests, and configuration must contain no comments or docstrings.

## Design Pillars

- **Strictly Read-Only by Design:** Exactly 4 bounded MCP tools (`tree`, `search`, `read_lines`, `git_diff`); zero remote write, patch, delete, or shell-execution tools.
- **Dual-Mode Consumer Transports:** Zero-account instant `dirpeek temp` (loopback HTTP + managed `cloudflared` Quick Tunnel) and permanent hot-swappable `dirpeek perma` (Cloudflare Workers Free Tier + SQLite Hibernating Durable Object).
- **Hardwired Local Security Fence:** Canonical `realpath` containment, live-reloaded `.gitignore` filtering, non-overridable secret denylist, binary rejection, and `git_diff` scrubbing enforced locally.
- **Zero Cloud File Storage:** Both transports forward requests and bounded responses purely in memory; file contents are never stored in cloud storage or application logs.
- **Planned Phase 2 Browser-Agent View:** Ephemeral-token, zero-JS HTML/plain-text views under `/view/`.

See the [architecture and roadmap](ARCHITECTURE.md), [security policy](SECURITY.md), and [changelog](CHANGELOG.md). Licensed under [GNU GPL-3.0-only](LICENSE).
