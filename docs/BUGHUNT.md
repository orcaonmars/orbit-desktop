# Bug hunt, December 2026

A full pass over Orbit Desktop on Windows. The real app ran hidden (`ORBIT_HEADLESS=1`) with demo data and a
loopback provider. The phone bridge ran live against a fresh Android emulator. The matching Android log is in
the Orbit repository at `docs/BUGHUNT.md`.

## Bugs

| # | Bug | Severity | Fix |
|---|-----|----------|-----|
| 1 | The chat recovery test failed once locally in the 214-photo stage, and printed only "false !== true", so the failing check couldn't be named. It passed in 4 later runs and has not failed in CI. | Low (test only) | #255 |
| 2 | A phone whose saved pairing the PC no longer knows (Orbit Desktop reinstalled or reset) was told to check Wi-Fi, and its retries counted as failed tries here. The fix is on the phone. | Medium | Orbit #169 |

Fix 1: the test now prints the stack, and it waits for the send state, the thumbnails and the checkbox focus
instead of reading them once.

## Code-review issues

Issues filed from a code review, each checked, fixed with a regression test and closed by the pull request. #246 is
left to the outside pull requests #252 and #253, and #251 to the outside pull request #254.

| Issue | Bug | Severity | Regression test |
|-------|-----|----------|-----------------|
| #247 | A reply cut off at the provider's output limit (`finish_reason: length`, Anthropic `max_tokens`, Gemini `MAX_TOKENS`) looked finished. It now says the model reached its output limit. | Medium | `test/output-limit.test.ts`, the `length` stage of `scripts/error-paths-fixture.cjs` |
| #249 | The Electron download was unpacked with `extract-zip`, which has a path traversal advisory. It now uses a small built-in extractor that refuses links pointing outside the folder. | Medium | `test/safe-extract.test.ts` |
| #248 | KaTeX was on a version with a known advisory. | Low | `test/dependency-floors.test.ts` |
| #250 | Vitest pulled in dev-only packages with known advisories (`npm audit` now reports 0). | Low | `test/dependency-floors.test.ts` |

## Checked and fine

Flows in the real app, through `npm run test:continuity`:

- First run: skip setup, a failed connection test and a retry, an unsent example, and a restart.
- Provider errors: bad key, expired key, rate limit, offline, and a local server that is off. Each gets a plain message and a way out. A cleared limit is answered, and a stopped reply is kept.
- Fleet planner: a plan is drafted and nothing is sent.
- A goal plan is approved twice and combined into one branch.
- Chat history import and reopen send nothing.
- 214 local photos: reviewed, paged, previewed, trimmed to 10, and confirmed before anything is shared. Photo batches are cited by photo number.
- Provider relay.
- The watch loop: stall, off, budget, close, crash, queued and restored sessions.

Phone bridge, live against Orbit for Android on an emulator:

- Pairing by code, with the last fingerprint group checked.
- Tasks and approvals.
- The PC going away mid-task and coming back.
- PC files: every folder list and text preview needs approval here. `.env` never reaches the phone.

Bad share codes and import files are covered by `history-codec-edge`, `history-import` and `phone-codes-edge`.
Snip to ask is covered by `quick-ask`, `quick-snip-picker` and `quick-window`.

Security, by reading the code:

- Every window is sandboxed, with context isolation on, Node integration off and web security on. New windows are denied, navigation is blocked and every permission request is refused.
- IPC goes through one handler that checks the sender, the main frame and the origin.
- A strict content security policy. External links open only for fixed addresses or after an address check.
- No console logging. Diagnostics record event names only, never keys or message text.
- Shared folders can't be escaped. Paths are refused for symlinks, junctions, hard links, `..`, alternate data streams, trailing dots and spaces, reserved names, UNC and drive-relative forms, and secret file names. The real path is checked again after it is resolved, so 8.3 short names are covered.
- Pairing codes are single use and expire in five minutes. A wrong proof counts against the code. An address that fails ten times in ten minutes is paused for ten minutes.

Flaky test:

- `test/command.test.ts` passed 30 of 30 runs, about 0.4 s each. No failure on main in CI since #86 (no PowerShell module search) and #220 (retry a held test folder).

Builds:

- The Windows, macOS 15 and Ubuntu 22.04 package jobs pass on main. On macOS and Ubuntu, `scripts/smoke-native.sh` installs the package and starts the app.

## Needs the owner's real PC

- Snip to ask with the real screen capture overlay. This pass avoided opening windows on the desktop.
- Pairing over a real home network and Tailscale, with the Windows firewall prompt answered.
- The macOS and Linux packages on real machines. CI starts them, but only on clean runners.
