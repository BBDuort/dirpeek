# Security policy

`dirpeek` is in Phase 0. The controls below are required design boundaries; there is no implemented CLI, relay, or supported release yet.

## Required security boundary

Remote clients may only request bounded read-only operations. No file-writing, patching, deleting, or shell-execution surface may be exposed. The local CLI must enforce canonical path containment within its latched root, including protection against traversal and symlink escapes.

Every tool and browser endpoint must honor `.gitignore` filtering and a non-overridable denylist covering `.env`, `.env.*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `id_ed25519*`, `credentials.json`, `.git/`, `node_modules/`, and binary files. Requests are subject to hard line, batch, and byte budgets. A live local terminal audit feed records remote read requests without logging file contents or access tokens.

The Cloudflare relay must forward traffic only in memory, with zero cloud file storage or persistent payload logging. Phase 2 browser views require ephemeral 256-bit tokens and no-index/no-store response headers. Read access itself can disclose sensitive information, so share access URLs only with intended clients and stop the local CLI to end folder access.

## Reporting a vulnerability

For `BBDuort/dirpeek`, use GitHub's [private vulnerability reporting](https://github.com/BBDuort/dirpeek/security/advisories/new) when enabled. Include affected commits or versions, impact, and minimal reproduction steps using synthetic data.

If private reporting is unavailable, open a minimal [GitHub issue](https://github.com/BBDuort/dirpeek/issues/new) requesting a private reporting channel. Do not publish exploit details, secrets, access URLs, or private file contents. Coordinate disclosure with the maintainer after a fix or mitigation is ready.
