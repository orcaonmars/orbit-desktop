# Orbit phone link protocol, version 1

The Orbit Android app can drive Orbit Desktop as a coding agent: start a task in a shared folder, watch the plan, steps, diffs and command output as they stream, approve or reject each step, and stop the task. This document is the contract between the two apps. The reference implementation is `src/main/bridge/` (server) and `src/main/bridge/client.ts` (a test client that the Android app mirrors).

## Summary

| Item | Value |
| --- | --- |
| Transport | TCP, PC listens on port **18813** by default |
| Encryption | Noise `Noise_IK_25519_AESGCM_SHA256`, prologue `orbit-desk/1` |
| Pairing | QR code with a one-time code, valid 5 minutes |
| Messages | UTF-8 JSON, one request or reply or event per message |
| Reach | Loopback and private LAN; Tailscale only if turned on |

Nothing here needs a relay or a paid service. The PC never connects out to the phone; the phone always dials the PC.

## Transport and framing

Every TCP frame is a 2-byte big-endian length followed by one Noise message of at most 65,535 bytes. Before the handshake completes, the two frames are the Noise handshake messages. After it, each frame is one Noise transport message whose plaintext is a **piece**:

```
piece = flag (1 byte) || bytes
flag  = 1 if more pieces follow, 0 if this is the last
```

The receiver joins pieces until it sees flag 0; the joined bytes are one JSON message. A joined message larger than 4 MiB closes the connection. Nonces are the Noise counters, so a dropped, repeated or reordered frame fails authentication and closes the connection.

## Keys and identity

The PC has one long-term X25519 key pair. Its private key is stored with Electron `safeStorage` (Windows DPAPI), never in plain text. The phone has its own long-term X25519 key pair, kept in the Android keystore-backed storage. A device id is the first 12 bytes of SHA-256 of the public key, base64url. The fingerprint shown on both screens is derived from the same hash, so the user can compare.

## Pairing

1. On the PC the user opens **Phone**, turns on **Let paired phones connect** and selects **Show pairing code**. The PC creates an offer: a random pairing id, a random one-time code, and an expiry 5 minutes ahead.
2. The PC shows a QR code whose text is `orbit-desk:1:` followed by base64url of this JSON:

   ```json
   { "v": 1, "n": "PC name", "k": "<PC public key, base64url>", "i": "<pairing id>",
     "c": "<one-time code>", "h": ["192.168.1.20"], "p": 18813, "x": 1765432100000 }
   ```

   `h` lists the PC's reachable addresses (LAN, plus the tailnet address when Tailscale is on). `x` is the expiry in milliseconds since 1970. The same text can be copied by hand with **Copy as text**.
3. The phone scans it and connects to one of the addresses. In the first handshake message it sends:

   ```json
   { "v": 1, "device": "Pixel 8", "pair": { "id": "<pairing id>", "proof": "<base64url>" } }
   ```

   `proof = HMAC-SHA256(key = code, data = "orbit-desk-pair-1\0" + id + "\0" + phonePublicKey + pcPublicKey)`. The code itself is never sent, and the proof binds it to both keys, so a code seen by someone else is useless without the phone's key.
4. The PC checks the proof in constant time. An offer is used once and is dropped after 5 wrong tries or when it expires. On success the PC replies in the second handshake message with `{ "v": 1, "name": "PC name", "device": "<phone device id>" }`, and on failure with `{ "v": 1, "error": "pairing-failed" | "pairing-expired" | "not-paired" | "unsupported-version" }` and closes the connection.
5. The pairing is saved only when the first encrypted `hello` request arrives, which proves the phone holds its private key.

Later connections send `{ "v": 1, "device": "Pixel 8" }` with no `pair` field. Noise IK authenticates the phone's static key in the first message; an unknown key gets `not-paired`.

## Messages

After the handshake the phone must send `hello` first. Every request carries a positive integer `id` that the reply echoes in `re`.

```json
{ "id": 1, "type": "hello", "protocol": 1, "app": "Orbit Android 1.1" }
{ "type": "reply", "re": 1, "ok": true, "result": { "protocol": 1, "desk": { "name": "PC", "version": "0.2.3" },
  "device": { "id": "…", "name": "Pixel 8" }, "folders": [{ "id": "…", "name": "orbit-site" }] } }
{ "type": "reply", "re": 7, "ok": false, "error": { "code": "denied", "message": "This folder is not shared with your phone." } }
```

Error codes: `bad-request`, `not-found`, `denied`, `busy`, `rate-limited`, `unsupported`, `failed`. Messages are plain text meant for the user.

### Requests

| Type | Fields | Result |
| --- | --- | --- |
| `hello` | `protocol`, `app?` | PC name and version, the phone's id, shared folders |
| `ping` | | `{}` |
| `folders.list` | | `[{ id, name }]` |
| `tasks.list` | | `[TaskSummary]`, newest first, only tasks in shared folders |
| `task.start` | `folder`, `prompt` (≤ 64,000 chars) | `{ task: TaskSummary, seq: 0 }`; starts in Plan mode and subscribes |
| `task.get` | `task` | `{ task: TaskSnapshot, seq }`; subscribes |
| `task.subscribe` | `task`, `after` | `{ reset, seq }`; resends events after `after` |
| `task.unsubscribe` | `task` | `{}` |
| `task.send` | `task`, `text` | `{}`; a follow-up message |
| `task.act` | `task` | `{}`; switches a ready plan to Act |
| `step.decide` | `task`, `step`, `approve`, `note?` (≤ 2,000), `confirmRisk?` | `{}` |
| `task.stop` | `task` | `{}` |

Ids are 1 to 128 characters from `A-Z a-z 0-9 _ -`. Unknown fields are ignored; a wrong type refuses the request.

### Events

```json
{ "type": "event", "task": "<task id>", "seq": 42, "event": { "event": "step", "step": { … } } }
```

| `event` | Fields |
| --- | --- |
| `text` | `message`, `delta`: reply text as it streams |
| `thinking` | `message`, `delta` |
| `reply` | `message`, `status` |
| `step` | `step`: StepView, sent when a step appears or changes |
| `output` | `delta`: live command output |
| `task` | `task`: TaskSummary, `planReady`, `todos?` |
| `error` | `message` |

`seq` grows by one per task. The PC keeps the last 1,000 events of each of the 50 most recent tasks. When a phone reconnects it sends `task.subscribe` with the last `seq` it saw. If those events are still kept they are resent; otherwise the reply has `reset: true` and the phone calls `task.get` for a fresh snapshot.

### Views

```ts
TaskSummary  { id, title, folder, mode: 'plan' | 'act', state: 'working' | 'waiting' | 'finished' | 'idle', updated, pending }
TaskSnapshot extends TaskSummary { messages: MessageView[] (last 60), steps: StepView[] (last 40), todos?, planReady }
MessageView  { id, role: 'user' | 'assistant' | 'tool', text (≤ 20,000 chars), status }
StepView     { id, kind, status, title, command?, risks?, diff?, diffTruncated?, output? (last 8,000 chars), exitCode? }
```

`diff` is a unified diff of the proposed file change, cut at 60,000 characters with `diffTruncated: true`.

## Approvals

The phone uses the same approval gate as the PC screen. Nothing the agent proposes, file write or command, runs until someone approves that step on the PC or a paired phone. The first answer wins; a second answer gets `failed` with "no longer pending". A step marked **Risky** needs `confirmRisk: true` in the approval, which the phone sends only after a second tap. A rejection never runs anything and can carry a note for the agent. There is no auto-approve.

The phone only sees tasks whose folder is inside a folder on the allowlist, and can only start tasks there. Chats and temporary threads are never visible.

## Security limits

- Phone access is off until the user turns it on. When it is on the PC accepts connections only from loopback and private LAN ranges (10/8, 172.16/12, 192.168/16, 169.254/16, fc00::/7, fe80::/10). The tailnet ranges (100.64/10, fd7a:115c:a1e0::/48) are accepted only when **Also accept phones on my Tailscale network** is on. Every other address is refused before the handshake.
- Each address may open 20 connections a minute. Ten failed handshakes block it for 10 minutes. At most 16 sessions in total and 4 unauthenticated sessions per address.
- The handshake must finish within 10 seconds, and an idle session closes after 90 seconds; the phone sends `ping` every 30 seconds.
- Requests: 40 burst, then 20 a second. New tasks: 6 burst, then one every 10 seconds. A phone that stops reading is dropped once 8 MiB is waiting.
- **Revoke** in the paired phones list deletes the phone's key and closes its connections at once.
- The diagnostics log records only the event, the device id, the kind of address and a reason. Codes, keys, prompts and file contents are never logged.

## Remote access with Tailscale (optional)

To use the phone away from home without opening a port on the router:

1. Install Tailscale on the PC and the phone and sign in to the same tailnet (Tailscale's personal plan is free).
2. In Orbit on the PC open **Phone** and tick **Also accept phones on my Tailscale network**.
3. Show a new pairing code; it now includes the PC's tailnet address. Phones that are already paired connect to that address with no new pairing.

Never forward port 18813 on a router. The PC refuses public addresses even if it is.

## Windows firewall

The first time phone access is turned on, Windows asks whether Orbit may accept connections. Allow it on **Private networks** only.

## Differences from the product spec

The product spec suggested WebSocket on port 18812 and a maintained Noise library. Version 1 uses length-prefixed TCP frames instead, because WebSocket adds nothing on a direct link and the Android app then needs no HTTP library. It uses port 18813 so it can run next to the Python companion on 18812. Noise IK is implemented on Node's built-in X25519, AES-GCM and SHA-256 and is checked against the published cacophony test vector (`test/fixtures/noise-ik-vector.json`); the Android client is checked against the same vector.

## Changes

A new version bumps `v` in the QR code, the handshake payload and `hello`. A PC refuses a version it does not speak with `unsupported-version`, and the phone tells the user to update.
