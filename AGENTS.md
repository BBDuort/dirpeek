# Agent operating rules

## Project identity

`dirpeek` is a lightweight, strictly read-only local-to-web folder bridge. Its built-in Cloudflare Worker and Durable Object WebSocket relay connect a local CLI to web AI clients. The goal is to eliminate Repomix context bloat and multi-turn usage waste through one-turn native MCP access, with a Phase 2 zero-JS HTML browser-agent view.

The repository uses a locked npm workspaces TypeScript/Node.js monorepo stack (Node 20+, ESM, strict TypeScript, Vitest) with `@dirpeek/shared` (`shared/`) and `@dirpeek/cli` (`cli/`). Milestone 1 implements the local read-only engine, hardwired security fence, bounded MCP tools, and JSON-RPC dispatcher; `relay/` (Milestone 2) and the interactive CLI/WebSocket daemon (Milestone 3) are subsequent milestones.

## Read-only invariant: non-negotiable

Never expose file-writing, patching, deleting, or shell-execution tools to remote AI clients. All remote operations must remain strictly read-only. No protocol, configuration option, or client request may weaken this boundary. Local development commands are distinct from the remote tool surface.

## Mandatory source hygiene

1. Source files must contain zero inline comments and zero docstrings. Use clear, self-documenting file, type, and function names.
2. Use zero magic numbers. Every timeout, byte cap, line cap, batch limit, HTTP status, and RPC code must live in a dedicated named constants module. Reuse those constants at call sites.
3. Keep files small and single-purpose, with explicit module boundaries. Do not create monolithic files.
4. Automated tests are mandatory for every security guardrail: path traversal, symlink escape, `.gitignore` filtering, the secret denylist, binary rejection, and byte/line truncation caps. Add or update the relevant tests whenever a guardrail changes.

## Mandatory Git, versioning, and release governance

1. **Never auto-push.** Never run `git push` or create release tags unless the user explicitly instructs you to push in the current turn. Bootstrap ends after one local commit; no push, tag, or remote write is permitted in that task.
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

Before reporting completion, run all relevant typechecks, linters, and test suites available for the change (`npm run typecheck` and `npm test`), plus source-hygiene verification confirming zero comments in TypeScript source and test files. Never claim a check passed unless it actually ran. Explicitly identify checks that are unavailable or inapplicable.
