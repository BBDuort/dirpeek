# dirpeek

A plug-and-play, strictly read-only local folder bridge for web AIs: cut Repomix context bloat through native MCP, without external tunnel binaries.

**Status: Early development — Milestone 1 (Local Read-Only Engine, Hardwired Security Fence, and Diet MCP Dispatcher) and Milestone 2A (Cloudflare Worker + Hibernating Durable Object Relay).** The `@dirpeek/shared` protocol package, `@dirpeek/cli` local read-only MCP engine, and `@dirpeek/relay` Cloudflare Worker/Durable Object relay are implemented and tested across all three workspaces (`shared`, `cli`, `relay`). The interactive `dirpeek` CLI daemon (Milestone 3) and `/view/` HTML surface (Milestone 4) are not implemented yet.

## Local development & verification

Requires **Node.js 20+**.

```bash
npm install
npm run typecheck
npm test
```

## Planned end-to-end workflow (Milestones 2–3)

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
