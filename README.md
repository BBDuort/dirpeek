# dirpeek

A plug-and-play, strictly read-only local folder bridge for web AIs: cut Repomix context bloat through native MCP, without external tunnel binaries.

**Status: Early development — Phase 0 — Bootstrap.** This repository currently contains governance and design documentation. The CLI and relay are not implemented, and no release is available yet.

## Planned workflow

```text
cd my-project
dirpeek
```

Your sticky MCP URL immediately peeks at the folder where you start `dirpeek`. Press `Ctrl+C`, switch folders, and run `dirpeek` again: the same URL follows the active folder with zero client reconfiguration. This is the intended workflow; installation and setup instructions will be added when the CLI is available.

## Design pillars

- **Read-Only by Design:** No remote write, patch, delete, or shell-execution tools.
- **4-Tool Diet MCP Surface:** Only `tree`, `search`, `read_lines`, and `git_diff`, with bounded output for focused, one-turn context retrieval.
- **Invisible Sticky Relay with Zero Cloud Storage:** A built-in Cloudflare Worker and Durable Object WebSocket relay forward requests and results in memory; local file contents are never stored in the cloud.
- **Hardwired Secret Fence:** Canonical path containment, `.gitignore` filtering, a non-overridable secret denylist, binary rejection, and byte/line limits enforced locally.
- **Planned Browser-Agent HTML View:** Phase 2 adds ephemeral-token, zero-JS HTML/plain-text views for browser-based agents.

See the [architecture and roadmap](ARCHITECTURE.md), [security policy](SECURITY.md), and [changelog](CHANGELOG.md). Licensed under [GNU GPL-3.0-only](LICENSE).
