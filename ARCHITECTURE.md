# Architecture

This is the initial blueprint for `dirpeek`. Phase 0 establishes repository governance and documentation; the components and contracts below are planned, not implemented.

## Two-part design

| Component | Responsibility |
| --- | --- |
| `relay/` | TypeScript Cloudflare Worker plus a Durable Object using WebSocket Hibernation. Accepts the local CLI's outbound WebSocket on `/ws` and bridges inbound Streamable HTTP MCP JSON-RPC requests on `/mcp` purely in memory. Phase 2 adds zero-JS HTML/plain-text endpoints under `/view/<ephemeral-token>/`. |
| `cli/` | Local daemon attached to one selected folder. Runtime is TBD: TypeScript/Node or Rust, to be locked in before Milestone 1. Enforces all filesystem security locally and executes only the four read-only tools. |

The CLI opens the outbound connection; no external tunnel binary is required. A sticky MCP URL routes requests to the connected CLI and its currently latched folder. The relay has zero cloud file storage: it forwards requests and bounded responses in memory, without persisting file contents or writing payloads to cloud logs. A disconnected CLI must leave no folder available through the relay.

### Local module boundaries

| Module | Responsibility |
| --- | --- |
| `constants` | Named protocol codes, HTTP statuses, timeouts, byte/line budgets, and batch limits. |
| `security` | Canonical containment, ignore rules, secret denial, binary rejection, and response limits. |
| `tools` | Bounded implementations of `tree`, `search`, `read_lines`, and `git_diff`. |
| `mcp` | Tool schemas, request validation, JSON-RPC handling, and result contracts. |
| `relay_client` | Outbound WebSocket connection lifecycle and request/response transport. |
| `cli` | Argument handling, folder latching, startup/shutdown, and live terminal audit feed. |

## Hardwired security fence

- Resolve the latched root and requested paths with canonical `realpath` containment checks. Reject `..` traversal and symlinks escaping that root. Apply the same fence to every tool and browser endpoint.
- Apply `.gitignore` filtering plus a non-overridable denylist: `.env`, `.env.*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `id_ed25519*`, `credentials.json`, `.git/`, `node_modules/`, and binary files. Ignore negation and client parameters cannot bypass denial. Search results and diff content must respect these filters too.
- Enforce hard per-file line limits, a maximum of **8 files per `read_lines` call**, and total response byte budgets. Bound tree entries, search context, and diff output. Return explicit truncation metadata when a response reaches its caps. Remaining numeric budgets must be selected before implementation and live in `constants`.
- Expose no remote write, patch, delete, or shell-execution capability. `git_diff` uses a constrained local read-only Git operation, never a client-supplied command.
- For Phase 2 `/view/`, require ephemeral, cryptographically random **256-bit path tokens**, and send `X-Robots-Tag: noindex, nofollow, noarchive` and `Cache-Control: no-store`. Token expiration and revocation must be defined before that milestone ships.
- Log every remote read request in real time to the local terminal audit feed. Never print file contents, secret values, or access tokens in audit records.
- Require automated coverage for traversal, symlink escape, ignore filtering, secret denial, binary rejection, and byte/line truncation caps before shipping the local engine.

## Diet read-only MCP surface

At most four tools may be exposed. Detailed schemas are to be specified and validated during implementation.

| Tool | Planned contract |
| --- | --- |
| `tree` | Directory tree bounded by depth and maximum entries. |
| `search` | Literal or regex search returning file paths, 1-based line numbers, and bounded context. |
| `read_lines` | Batched reader accepting up to 8 targets per call with 1-based, inclusive line ranges; results are byte-capped and include truncation metadata. |
| `git_diff` | Read-only unified diff of staged or unstaged changes, subject to the security fence and byte cap. |

`/mcp` carries Streamable HTTP MCP JSON-RPC traffic; `/ws` carries requests and results between the relay and CLI. Authentication, session routing, cancellation, reconnect behavior, and exact transport envelopes must be specified before the Cloudflare relay milestone ships. Browser-agent access uses the same local security and response budgets.

## Milestone roadmap

1. **Local Engine & Security Suite:** Select the CLI runtime, implement the modular local engine and four bounded tools, and test every security guardrail.
2. **Cloudflare Relay:** Implement the Worker/Durable Object relay, hibernating outbound CLI connection, and authenticated Streamable HTTP MCP bridge with zero cloud file storage.
3. **Plug-and-Play Hot-Swap CLI:** Deliver `dirpeek` startup, the sticky MCP URL, live audit feed, clean shutdown, and folder switching without client reconfiguration.
4. **Phase 2 Browser Agent View:** Add token-protected zero-JS HTML/plain-text access, bounded views, and the required no-index/no-store headers.
5. **Public Release:** Complete security and interoperability verification, installation and setup documentation, user-requested release notes, and a reviewed versioned release.
