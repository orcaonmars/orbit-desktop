# Security review of PR #1 (orbit/unified-desktop)

Scope: phone pairing and the bridge, fleet permissions, project rules and hooks, MCP launch, key storage and redaction, and approvals. This is a code review with tests, not a penetration test.

## What was checked, and the result

| Area | How it is protected | Result |
| --- | --- | --- |
| Phone pairing | One-time offer with a random code, expiry (5 minutes), 5 attempts, timing-safe proof comparison (`src/main/bridge/server.ts`) | No issue found |
| Phone sessions | Noise handshake; authenticated requests rate limited; device limit of 20; unpaired devices refused | No issue found |
| Phone folder scope | Tasks and fleet controls are limited to shared folders (`allows()`, `insideFolder()`) | **Fixed**: names such as `..notes` were rejected as outside their folder. Escapes such as `..\x` are still refused. Tests: `test/bridge-folder.test.ts` |
| Phone fleet start | Phone can set goal, title, model and provider only. It cannot set autonomy or a workspace, so its tasks have no file or command access | No issue found |
| Phone output privacy | `phoneText` hides key-shaped tokens, bearer tokens, passwords and pairing codes; streaming deltas are held back until a word ends | No issue found |
| Key storage | Keys are encrypted with Windows `safeStorage`; the pool file stores only masks and metadata; the phone never receives keys or paths | No issue found |
| Fleet approvals | Each change or command needs an approval unless it is on the structured command allowlist in auto mode; approved previews are re-checked against a digest before writing | No issue found |
| Shell commands | Blocked: administrator elevation. Risky commands (deletes, force pushes, registry, services, network, secrets files) need explicit approval. Commands get an allowlisted environment with secret-like names removed | Guard is a pattern classifier, so approval is the real boundary. No bypass fixed here |
| Project hooks | `.orbit/hooks.json` runs only when the owner has trusted its digest; a changed file stops the run until it is reviewed again | No issue found |
| MCP launch | Servers come only from the owner's `mcp.json` in the app data folder, not from the project. They get a fixed environment allowlist (no keys) | No issue found |
| MCP over HTTP | Same `mcp.json` source. URLs must be https, except localhost and 127.0.0.1; user names and passwords in URLs are refused. Static headers (for example `Authorization`) stay in the main process, are never shown in Fleet or sent to the phone, cannot replace transport headers, and cannot contain line breaks. Redirects are refused so headers never reach another address. Responses are capped at 1 MB. Each check uses a new session and each task keeps its own for its calls, both ended with DELETE on close (`test/mcp-http.test.ts`) | No issue found. Header values sit in `mcp.json` as plain text, like `env` values for local servers |
| Diagnostics log | Writes only fixed event names; never paths, errors or text | No issue found |

## Known limits (not fixed, recorded for later)

- The shell risk review is a regular-expression classifier. It is advisory; the owner's approval is what stops a bad command. A stronger guard would need a real command parser.
- The phone can start fleet tasks that use API keys. Starts are rate limited per session (a few per minute), but there is no cap on total spend from the phone. Consider a daily limit.
- Live-provider behaviour was not exercised in this review (no keys available).
