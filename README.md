# dirpeek

A plug-and-play, strictly read-only local folder bridge for web AIs: cut Repomix context bloat through native MCP, without external tunnel binaries.

**Status: Early development — Milestone 1 (Local Read-Only Engine, Hardwired Security Fence, and Diet MCP Dispatcher), Milestone 2 (2A + 2B: Cloudflare Worker + Hibernating Durable Object Relay, Streamable HTTP CORS Polish, Wrangler/`workerd` Verification, and Self-Host Deploy Guide), and Milestone 3A (Node 20+ `dist/` TypeScript Build Pipeline, Outbound WebSocket Relay Client, and Live `.gitignore` Reload) are complete.** The `@dirpeek/shared` protocol package, `@dirpeek/cli` local read-only MCP engine + outbound WebSocket relay transport, and `@dirpeek/relay` Cloudflare Worker/Durable Object relay are implemented and verified across all three workspaces (`shared`, `cli`, `relay`). The interactive `dirpeek` CLI entrypoint / `dirpeek init` (Milestone 3B) and `/view/` HTML surface (Milestone 4) are not implemented yet.

## Local development & verification

Requires **Node.js 20+**.

```bash
npm install
npm run build
npm run typecheck
npm test
npm run relay:dry-run
```

## Self-host your private Cloudflare relay (Free Tier)

`@dirpeek/relay` runs on the **Cloudflare Workers Free Tier** using a SQLite-backed Hibernating Durable Object (`new_sqlite_classes` in [relay/wrangler.toml](relay/wrangler.toml)) with zero cloud file storage.

```bash
npm install
npx wrangler login
cd relay
npx wrangler secret put DIRPEEK_SECRET
npm run deploy
```

Tip: generate a strong random value for `DIRPEEK_SECRET` before running `npx wrangler secret put DIRPEEK_SECRET`:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Verify your deployed relay liveness (replace `<your-worker-subdomain>` with the `workers.dev` URL printed by Wrangler):

```bash
curl -i https://dirpeek-relay.<your-worker-subdomain>.workers.dev/health
```

Expected response: `HTTP 200` with `{"ok":true}` and `Cache-Control: no-store` / `X-Robots-Tag: noindex, nofollow, noarchive`. Unknown routes intentionally return an empty `404`, and authenticated `POST /mcp` requests return `503` (`WORKSPACE_OFFLINE`) until a local CLI connects on `/ws` (Milestone 3).

You can also validate the bundle locally before deploying (`npm run relay:dry-run`) or run the relay locally against `workerd` (`npm run relay:dev`).

## Planned end-to-end workflow (Milestone 3)

```text
cd my-project
dirpeek
```

Your sticky MCP URL will immediately peek at the folder where you start `dirpeek`. Press `Ctrl+C`, switch folders, and run `dirpeek` again: the same URL follows the active folder with zero client reconfiguration.

## Design pillars

- **Read-Only by Design:** Only 4 read-only MCP tools (`tree`, `search`, `read_lines`, `git_diff`); zero remote write, patch, delete, or shell-execution tools.
- **4-Tool Diet MCP Surface:** Bounded output with explicit byte/line/entry budgets and continuation metadata for focused, one-turn context retrieval.
- **Hardwired Secret Fence:** Canonical `realpath` path containment, `.gitignore` filtering, a non-overridable secret denylist, binary rejection, and `git_diff` secret scrubbing enforced locally.
- **Invisible Sticky Relay with Zero Cloud Storage:** A built-in Cloudflare Worker and Hibernating Durable Object WebSocket relay (`relay/`, configured with a Workers Free Tier `new_sqlite_classes` migration) forward requests and results purely in memory; local file contents are never stored in the cloud.
- **Planned Browser-Agent HTML View (Milestone 4):** Ephemeral-token, zero-JS HTML/plain-text views for browser-based agents.

See the [architecture and roadmap](ARCHITECTURE.md), [security policy](SECURITY.md), and [changelog](CHANGELOG.md). Licensed under [GNU GPL-3.0-only](LICENSE).
