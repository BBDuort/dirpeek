# Agent operating rules

## Project identity

`dirpeek` is a lightweight, strictly read-only local-to-web folder bridge. Its built-in Cloudflare Worker and Durable Object WebSocket relay connect a local CLI to web AI clients. The goal is to eliminate Repomix context bloat and multi-turn usage waste through one-turn native MCP access, with a Phase 2 zero-JS HTML browser-agent view.

The locked npm workspaces monorepo uses Node 20+, ESM, strict TypeScript and Vitest. At `v0.8.0`, `@dirpeek/shared` defines contracts, `@dirpeek/cli` runs the local dispatcher and security fence, and `@dirpeek/relay` provides the Worker and Hibernating Durable Object. All three transports (`serve`, `temp`, `perma`) expose six read-only tools (`tree`, `search`, `read_lines`, `git_diff`, `outline`, `workspaces`). Local dispatch uses masked terminal auditing. Kotlin, Java and C# are supported by `outline` and `read_lines` symbol selectors. Phase 2 `/view/` remains planned. Build `shared/` and `cli/` to `dist/` before checks that resolve package exports.

In v0.8.0, each process owns one root. Multiple `perma` sessions can share a sticky URL. The relay answers `workspaces` directly and requires `workspace` on each file call when multiple roots are active. Operators [upgrading to v0.8.0](README.md#upgrading-to-v080) rebuild the CLI, run `dirpeek perma update` once for an existing managed Cloudflare Worker, restart sessions and refresh the MCP connector. The sticky URL and secret stay unchanged.

## Read-only invariant: non-negotiable

Never expose file-writing, patching, deleting, or shell-execution tools to remote AI clients. All remote operations must remain strictly read-only. No protocol, configuration option, or client request may weaken this boundary. Local development commands are distinct from the remote tool surface.

## Mandatory source hygiene

1. Source files must contain zero inline comments and zero docstrings. Use clear, self-documenting file, type, and function names.
2. Use zero magic numbers. Every timeout, byte cap, line cap, batch limit, HTTP status, and RPC code must live in a dedicated named constants module. Reuse those constants at call sites.
3. Keep files small and single-purpose, with explicit module boundaries. Do not create monolithic files.
4. Automated tests are mandatory for every security guardrail: path traversal, symlink escape, `.gitignore` filtering, the secret denylist, binary rejection, and byte/line truncation caps. Add or update the relevant tests whenever a guardrail changes.

## Mandatory Git, versioning, and release governance

1. **Never auto-push.** Never run `git push` or create release tags unless the user explicitly instructs you to push in the current turn.
2. **Never auto-edit `CHANGELOG.md`.** During normal development and milestones, do not modify the changelog automatically. After its explicitly requested Phase 0 creation, update it only when the user explicitly requests changelog preparation immediately before a push. Wait for user review of the changelog before pushing.
3. **Keep architecture and setup documentation current.** Whenever a milestone changes system structure, module boundaries, protocol contracts, tool schemas, CLI commands, or setup instructions, update `ARCHITECTURE.md` and/or `README.md` in the same task so every affected description remains accurate.
4. **Use Semantic Versioning 2.0.0 with a leading `v`: `vMAJOR.MINOR.PATCH`.**
   - `MAJOR`: breaking, non-backward-compatible changes; reset minor and patch to zero.
   - `MINOR`: backward-compatible new features or functionality; reset patch to zero.
   - `PATCH`: small backward-compatible bug fixes.
   - `v0.x.y`: early development; contracts may evolve quickly.
   - Append pre-release suffixes such as `-alpha.1` or `-beta.2` for pre-release builds when appropriate.
   - Do not invent a release or create a release tag during bootstrap.

## Verification discipline

Before reporting completion, run `npm run verify` at the root. It runs `npm run build`, `npm run typecheck` across all three workspaces, `npm test` (require zero skipped tests), `npm run relay:dry-run` for local Wrangler bundling and `npm run check:comments` for maintained TypeScript source, tests and configuration. The comment check must distinguish comments and docstrings from URLs, globs, regexes and string literals and exclude dependencies and generated output.

Run any configured linters. Inspect `git status --short`, `git diff --stat`, and `git diff --check` for stray files and whitespace errors. Keep temporary verification artifacts out of the working tree. A local dry-run does not authorize a remote deployment. Never claim a check passed unless it actually ran. Explicitly identify checks that are unavailable or inapplicable.
