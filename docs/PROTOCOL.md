# Pagoda phone link protocol, version 1

The Pagoda Android app can drive Pagoda Desktop as a coding agent: start a task in a shared folder, watch the plan, steps, diffs and command output as they stream, approve or reject each step, and stop the task. This document is the contract between the two apps. The reference implementation is `src/main/bridge/` (server) and `src/main/bridge/client.ts` (a test client that the Android app mirrors).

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

The PC has one long-term X25519 key pair. Its private key is stored with Electron `safeStorage` (Windows DPAPI, or GNOME Keyring or KWallet on Linux), never in plain text. The phone has its own long-term X25519 key pair, kept in the Android keystore-backed storage. A device id is the first 12 bytes of SHA-256 of the public key, base64url. The fingerprint shown on both screens is derived from the same hash, so the user can compare.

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
{ "id": 1, "type": "hello", "protocol": 1, "app": "Pagoda Android 1.1" }
{ "type": "reply", "re": 1, "ok": true, "result": { "protocol": 1, "desk": { "name": "PC", "version": "0.2.3" },
  "device": { "id": "…", "name": "Pixel 8" }, "folders": [{ "id": "…", "name": "orbit-site" }] } }
{ "type": "reply", "re": 7, "ok": false, "error": { "code": "denied", "message": "This folder is not shared with your phone." } }
```

Error codes: `bad-request`, `not-found`, `denied`, `busy`, `rate-limited`, `unsupported`, `failed`. Messages are plain text meant for the user.

### Requests

| Type | Fields | Result |
| --- | --- | --- |
| `hello` | `protocol`, `app?` | PC name and version, the phone's id, shared folders |
| `ping` | | `{ inUse?: true }` |
| `folders.list` | | `[{ id, name, fleet?, browse? }]` |
| `files.list` | `folder`, `folderName`, `directory?` | `{ ticket, expiresInMs: 60000 }` |
| `files.preview` | `folder`, `folderName`, `file` | `{ ticket, expiresInMs: 60000 }` |
| `files.poll` | `ticket` | Pending or a one-time result, below |
| `files.cancel` | `ticket` | `{}` |
| `chats.follow`, `chats.unfollow` | | The chats the owner chose, then an event when they change. See [Syncing chosen chats](#syncing-chosen-chats) |
| `chats.get` | `chat` | One chosen chat |
| `chats.put` | `chat`, `base?`, `title`, `messages` | The new revision, or a conflict |
| `models.list`, `models.chat`, `models.stop` | | Chat with a model that runs on the PC. See [Chatting with the PC's models](#chatting-with-the-pcs-models) |
| `settings.proposal.get`, `settings.proposal.decide` | | See [Answering a settings change](#answering-a-settings-change) |
| `fleet.pulls.get`, `fleet.pulls.review`, `fleet.pulls.allow` | | See [Pull requests](#pull-requests) |
| `tasks.list` | | `[TaskSummary]`, newest first, only tasks in shared folders |
| `task.start` | `folder`, `prompt` (at most 64,000 chars) | `{ task: TaskSummary, seq: 0 }`; starts in Plan mode and subscribes |
| `task.get` | `task` | `{ task: TaskSnapshot, seq }`; subscribes |
| `task.subscribe` | `task`, `after` | `{ reset, seq }`; resends events after `after` |
| `task.unsubscribe` | `task` | `{}` |
| `task.send` | `task`, `text` | `{}`; a follow-up message |
| `task.act` | `task`, `planRevision` (optional id) | `{}`; switches a ready plan to Act. Send the `planRevision` from the view the phone shows: if the plan changed since, the PC answers `denied` and nothing starts. Without it, the current plan starts, as with older phones. |
| `step.decide` | `task`, `step`, `approve`, `note?` (at most 2,000), `confirmRisk?` | `{}` |
| `task.stop` | `task` | `{}` |

Ids are 1 to 128 characters from `A-Z a-z 0-9 _ -`. Unknown fields are ignored unless a request explicitly restricts them. A wrong type refuses the request.

`inUse: true` means someone typed or moved the mouse on the PC in the last minute and it isn't locked. A phone that watches
for alerts holds new ones back meanwhile, because the PC shows them too, and shows what still matters once the field is gone.
The PC sends only this one fact, never what was typed or in which app. Older PCs, and Linux with Wayland, always leave it out.

### Reviewing shared files

Offer browsing only with `hello.result.fileReview: true` and a selected folder
marked `browse: true`. This uses the same paired connection, independent of Fleet.
Send its opaque `id` as `folder` and exact, unique `name` as `folderName`. Old
folder grants without a disk identity need to be removed and added again on PC.
These four requests reject extra fields. Never send paths.

1. Ask for `files.list` without `directory` at the root. For a child folder, use
   its returned `ref` as `directory`. Use only a file's `ref` for `files.preview`.
2. Each request needs a new **Share once** decision in the foreground PC app.
   The receipt is not approval. Keep the channel free for ping and task traffic.
3. On **Check**, send `files.poll`. The reply is exactly one of:
   - `{ state: "pending" }`
   - `{ state: "listed", entries: [{ ref, name, kind: "folder" | "file" }], limited: boolean }`
   - `{ state: "preview", name, text }` with the selected name unchanged.
4. On exit, cancel any outstanding ticket and discard the view. Do not automatically
   replay after a lost reply or reconnect. Results are never sent as events,
   stored in history, rendered as active content or forwarded to a model.

Tickets and references are lowercase UUIDv4 values bound to this connection.
One request at a time per connection; a terminal poll consumes its ticket.
Tickets expire after 60 seconds; up to 256 recent references last up to five
minutes. Folder grant changes, disconnect and revocation clear both. The PC
checks the active grant, disk identity and selected item again at collection.

A listing is one level, up to 50 supported names (128 UTF-16 units each).
`limited` signals a capped listing. Hidden, ignored, sensitive and unsupported
entries are omitted. Previews are ordinary UTF-8 text only, at most 16 KiB.
`denied` means declined, unavailable or changed; `not-found` means a ticket is
no longer active. For `busy` or `rate-limited`, wait before asking again.
No automatic retry or alternate connection.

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
| `task` | `task`: TaskSummary, `planReady`, `planRevision?`, `todos?` |
| `error` | `message` |

`seq` grows by one per task. The PC keeps the last 1,000 events of each of the 50 most recent tasks. When a phone reconnects it sends `task.subscribe` with the last `seq` it saw. If those events are still kept they are resent; otherwise the reply has `reset: true` and the phone calls `task.get` for a fresh snapshot.

### Views

```ts
TaskSummary  { id, title, folder, mode: 'plan' | 'act', state: 'working' | 'waiting' | 'finished' | 'idle', updated, pending }
TaskSnapshot extends TaskSummary { messages: MessageView[] (last 60), steps: StepView[] (last 40), todos?, planReady, planRevision? }
MessageView  { id, role: 'user' | 'assistant' | 'tool', text (at most 20,000 chars), status }
StepView     { id, kind, status, title, command?, risks?, diff?, diffTruncated?, output? (last 8,000 chars), exitCode? }
```

`diff` is a unified diff of the proposed file change, cut at 60,000 characters with `diffTruncated: true`.

## Approvals

Pending reviews share a single decision on the desktop and phone. The first answer wins. Risky commands require a second confirmation with `confirmRisk: true`. A rejection can include a note. External tools require desktop review when set to Ask because the phone view omits their arguments. Explicit Allow and Deny rules run before a review is created.

The phone only sees tasks whose folder is inside a folder on the allowlist, and can only start tasks there. Temporary chats are never visible, and other chats only as described in [Syncing chosen chats](#syncing-chosen-chats).

### Answering a settings change

`settingsApprovals: true` in `hello` means that the owner lets paired phones answer the PC's settings agent. It is off by default
and doesn't need Fleet access. A phone can only answer. No request asks for a change or edits one.

| Request | Fields | Result |
| --- | --- | --- |
| `settings.proposal.get` | none | `{ proposal? }`. No `proposal` means nothing waits. |
| `settings.proposal.decide` | `proposal` (id), `approve` (true or false), `confirmRisk?` | `{}` |

```json
{ "proposal": { "id": "5d0c…", "risk": "high", "why": "You asked for a backup model",
  "changes": [{ "setting": "relay", "before": null, "after": ["m1", "m2"] }],
  "models": [{ "id": "m1", "name": "Writing", "model": "gpt-5.5", "here": false, "paid": true }, { "id": "m2", "name": "Reader", "model": "reader-7b", "here": true, "paid": false }] } }
```

There are 1 to 11 `changes`. When more wait on the PC, the last one comes without values, and only the PC can approve. A value is true or false, a number, a text, a model id, a list of model ids in order, a list of texts, or null for off.
`models` names the saved models in the values, never with a key or an address. `here` means the model runs on the PC, and `paid`
that it can cost money. An id without a model was removed. `risk` is `low`, `medium` or `high`. A proposal is open for ten minutes.

`relay` can come with `relayAuto` (switches without asking), `relayDailyUsd` (US dollars per day after such a switch, null for no paid models),
`relayPcOnly`, `relayCarry` (`light`, `balanced` or `full`) and `relayCache`. When `relayAuto` is true before and after, only the order or
how much of a chat goes along changes, and the PC will switch without asking. Don't say then that it asks before each switch.

Show every setting with both values. If a setting, a value or a model is unknown or missing, offer only a no: the PC leaves out
what it may not send. The PC also refuses a yes to turning on Full autonomy, to any `phone…` setting, to removing a blocked command and to letting Drive into more apps, and a high-risk yes without `confirmRisk: true`.

`id` names the proposal together with everything shown, so it changes when one of its models changes. The PC returns `denied`
when the id is no longer current, when a setting changed, or when the owner turned this off. Nothing changed then. After a lost
connection or `failed`, read the proposal again and never repeat the answer by yourself.

### Pull requests

`pullRequests: true` in `hello` means that this PC can show its work on GitHub pull requests. All three requests need Fleet access, and
they only cover projects whose own folder is shared with the phone. No request starts, stops or changes this work.

| Request | Fields | Result |
| --- | --- | --- |
| `fleet.pulls.get` | none | `{ works, mayAllow? }` |
| `fleet.pulls.review` | `work` (id) | What waits for the owner, in full |
| `fleet.pulls.allow` | `work`, `review` (the name from `fleet.pulls.review`) | `{}` |

`mayAllow: true` means that the owner turned on **Allow pushes and merges from my paired phone**. It is off by default, and without it the last two
requests answer `denied`.

Each of `works` has `id`, `folder` (the shared name), `repo`, `kind` (`merge`, `fix` or `list`), `state` (`working`, `review`, `stopped` or `done`),
`items` with `number`, `title` and `step`, and `at`, the place of the current one. `problem` says why it stopped. `attempt` and `attempts` count
fixes. `asks` is `push` or `merge` while `state` is `review`.

A review has `work`, `kind` (`push` or `merge`), `number`, `title`, `repo`, `branch`, `base` and `commit`. A push adds `from`, `files` with a unified diff as `patch`,
`touched` (files that decide what the checks do) and `conflicts` (files whose conflicts it solves). A merge adds `method` (`squash`, `merge` or `rebase`),
`checks` (`passed` or `none`) and `deletes: true` when the repository deletes the branch afterwards.

`review` names exactly what the reply shows. It is missing, and `onPc: true` is there instead, when a file can't be shown in full, when Pagoda hid
something in it, or when a file may hold keys. Show everything before you offer a yes, and leave an unknown `kind`, `method` or `checks` to the PC. Titles,
branches and files are other people's text: show them as plain text. The PC builds the review again before it acts and returns `denied`
when anything differs, when someone answered on the PC first, or when the owner turned this off. After a lost connection, read `fleet.pulls.get` again and never repeat the yes by yourself.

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
2. In Pagoda on the PC open **Phone** and tick **Also accept phones on my Tailscale network**.
3. Show a new pairing code; it now includes the PC's tailnet address. Phones that are already paired connect to that address with no new pairing.

Never forward port 18813 on a router. The PC refuses public addresses even if it is.

## Windows firewall

The first time phone access is turned on, Windows asks whether Pagoda may accept connections. Allow it on **Private networks** only.

## Syncing chosen chats

A PC that can sync chats adds `chatSync: true` to its `hello` reply. This signals support, not permission. Three choices have to
come together before a word of a chat travels: the owner turns on **Sync the chats I choose** on the PC, turns sync on in the
phone app, and chooses the chat on either device. Both switches are off by default. While the PC's is off, `chats.follow`,
`chats.get` and `chats.put` return `denied`. A phone that isn't following gets no chat events.

```ts
ChatSummary { id, title, updated, revision, count }
ChatView    { id, title, updated, revision, messages: ChatMessage[] }
ChatMessage { id, role: 'user' | 'assistant', text, stopped?: true, model?, hidden?: true }
```

1. `chats.follow` returns `{ chats: ChatSummary[] }`. After that the PC sends the whole list again when a chosen chat changed:
   `{ "type": "event", "event": "chats", "chats": [...] }`. These events have no `task` or `seq`. `off: true` instead of `chats` means
   the owner turned sync off: stop, and ask again later.
2. `revision` (32 lowercase hex characters) names the exact title and messages. Compare it with the last one you stored. When it
   differs, call `chats.get`.
3. To send a change, use `chats.put` with the whole conversation and the last `revision` you read as `base`. The reply is
   `{ revision }`. If the PC changed in the meantime it saves nothing and replies `{ "conflict": true, "revision": "..." }`: read the
   chat, combine the two on the phone, and send again only if the phone still has something new.
4. A chat has one `id` on both devices. To share a phone chat, send `chats.put` without `base` and with that chat's own id. If the PC
   already syncs it, that is a conflict; if the owner hasn't chosen it there, the PC answers `denied` and changes nothing.

What travels is the finished conversation on screen: the owner's messages and the replies. A file is only named, as `[file: name]`
at the end of its message. Thinking, tool calls and results, instructions, project files, comparisons, notes and a reply that is
still running stay on their device. Tasks and temporary chats can't be chosen.

- A message keeps its `id` on both sides. The text of a known message may change, its role may not.
- If a phone sends a new path against the current revision, the PC shows it and keeps its previous path behind the version arrows.
- If both sides changed, the phone compares the new PC view with the last shared title and digest. A rename on one side and a
  message edit on the other can travel together. A new tail that extends the other side's messages needs no copy.
- If adopting the PC path would displace phone edits, or the titles changed in different ways, the phone keeps the PC version
  in the chosen chat and saves the phone version as a separate chat labeled **Sync conflict · Phone copy**. Both saves must
  succeed together. The copy has a fresh id and stays on the phone until explicitly chosen. Its label clears on rename.
  The label and the phone's local spending records never travel in `chats.put`. A retry uses the fresh PC revision.
- `hidden: true` means the PC replaced something that looks like a key with `[hidden]`. If you have that message, keep your own text.
  Sending the hidden form back changes nothing on the PC.
- `busy` means a reply is running in that chat on the PC. Try again after the next event.
- `not-found` for a chat with a `base` means the owner stopped syncing or deleted it. Keep the phone's copy and stop sending it.
  Deleting a chat on one device never deletes it on the other.
- Limits: 50 chats, 2,000 messages and 3,000,000 bytes of messages in a chat, 200,000 characters in a message, 100 in a title. The PC leaves a longer
  chat out of the list.

Every paired phone that turned sync on sees the same chosen chats. `test/fixtures/chat-sync-v1.json` holds one example that the
tests of both apps read.

## Chatting with the PC's models

A PC that can lend its models adds `pcModels: true` to its `hello` reply. This signals support, not permission: until the owner
turns on **Let paired phones chat with these models** on the PC, `models.list` and `models.chat` return `denied`. The switch is off by
default. Older PCs answer `unsupported`.

| Request | Fields | Result |
| --- | --- | --- |
| `models.list` | none | `{ running, models }` |
| `models.chat` | `run` (a new id), `server`, `model`, `system?`, `messages` | `{}`, then events |
| `models.stop` | `run` | `{}`, also when that reply already ended |

`running` lists the programs that answered: `lmstudio`, `ollama`, both or neither. Each entry of `models` has `server` and `model`. The
PC reads this list from the two programs each time. Models that Ollama runs on its own servers and embedding models are left out.

`messages` is the whole conversation, oldest first, as `{ role: "user" | "assistant", text }`, and ends with a `user` message. Limits:
1,000 messages, 1,000,000 characters in one, 3,000,000 bytes together, 100,000 characters in `system`. Extra fields are refused. There are no
files, pictures or tools here: the model sees only these words, and Pagoda keeps no copy on the PC.

After the reply, the words arrive as events without `task` or `seq`:

```json
{ "type": "event", "event": "model", "run": "r1", "delta": "Plant them " }
```

Each has one of `delta`, `thinking`, `done: true` (with `cutOff: true` when the model reached its length limit) or `error` (plain text for the
user, in English, with `reason`: `not-running`, `not-loaded`, `slow`, `cut-off`, `rejected`, `turned-off` or `failed`, so the phone can say it in its
own language). Older PCs send no `reason`. `done` or `error` comes exactly once and last. After `models.stop` no more events come for that run. These words are the
model's own and aren't filtered for keys, because hiding parts would damage code.

- One reply at a time per connection, four for the whole PC. More return `busy`.
- `not-found` means that the program isn't running or the model is gone. Read the list again.
- `failed` means that Ollama didn't confirm that the model runs on this PC, so nothing was sent. The user can try again.
- The PC ends a reply after 60 minutes with an `error`, as long as the phone waits.
- Closing the connection, revoking the phone or turning the switch off stops the model. A lost connection loses the rest of the
  reply. Keep what arrived, and send again only when the user asks.

## Differences from the product spec

The product spec suggested WebSocket on port 18812 and a maintained Noise library. Version 1 uses length-prefixed TCP frames instead, because WebSocket adds nothing on a direct link and the Android app then needs no HTTP library. It uses port 18813 so it can run next to the Python companion on 18812. Noise IK is implemented on Node's built-in X25519, AES-GCM and SHA-256 and is checked against the published cacophony test vector (`test/fixtures/noise-ik-vector.json`); the Android client is checked against the same vector.

## Changes

A new version bumps `v` in the QR code, the handshake payload and `hello`. A PC refuses a version it does not speak with `unsupported-version`, and the phone tells the user to update.

## Fleet requests (added with the task fleet)

The phone can see and control the desktop task fleet through the same paired, encrypted session. The view omits credentials, workspace fields and endpoint URLs. It includes the provider name, model ID and a goal excerpt.

| Request | Fields | Result |
| --- | --- | --- |
| `fleet.list` | none | An array of fleet task views (up to 50) |
| `fleet.start` | `goal` (text, up to 8000 characters), `model` (text), `provider` (optional, default `any`), `title` (optional, up to 120 characters), `readPage` (optional, see below) | The new task view. Starts are rate limited with the same limit as coding tasks. This route has no workspace or interactive browser. |
| `fleet.startCappedText` | `goal`, `model`, `provider?`, `title?` as above; required numeric `spendCapUsd` (US$0.01–1000) | A text-only task with the same Fleet access and start rate limit. No folder, page or additional permissions. Older PCs return `unsupported`. Never retry as `fleet.start`. |
| `fleet.startShared` | `goal`, `model`, `provider?`, `title?` as above, `folder`, `folderName`, `maxTurns?`, `budgetHours?`, `spendCapUsd?` (US$0.01 to 1000) | A new task in the explicitly selected shared folder. See below. |
| `fleet.control` | `task` (id), `action`: `pause`, `resume` or `stop` | `{}` |
| `fleet.steer` | `task` (id), `text` (up to 2000 characters) | `{}`. The desktop queues the note. A worker that accepts live guidance gets it during the active turn. Otherwise it waits for the next turn. The reply confirms queuing, not delivery. Refused with `denied` and a plain reason when the task has ended, is waiting for an answer, or already has five unread notes. Older desktops answer `unsupported`. |
| `fleet.decide` | `task` (id), `approval` (id), `approve` (true or false), `confirmRisk?` | `{}`. Answers one request of a running agent. See [below](#answering-a-fleet-agent). |
| `fleet.answer` | `task` (id), `questionRevision` (id), `text` (up to 4000 characters) | `{}`. One explicit answer for the current question. A missing, stale or already used revision returns `denied`. |

A spending cap stops **the next turn** when the most it could cost no longer fits. Only an xAI model, or one without a known price, can go over it, by its final turn. If a turn cannot be priced, the task pauses for review. An omitted cap retains the ordinary start behavior.

A fleet task view has these fields: `id`, `title`, `goal` (up to 500 characters), `provider`, `model`, `status` (`queued`, `waiting-key`, `running`, `paused`, `needs-attention`, `done` or `stopped`), `health` (`healthy`, `stalled`, `drifting`, `looping` or `finished`), `healthNote` (up to 200 characters), `turns`, `maxTurns` and `updated` (a time in milliseconds), and, when they apply, `budget` (the time left, in words) and `question` (up to 1000 characters, only while the task waits for an answer) and `approval` (while a running agent asks for permission).

### Starting Fleet in a shared folder

Offer an optional picker with **no initial selection**. Show only entries with
`fleet: true` from `hello.folders` or `folders.list`. Display the exact selected
name before Start; never shorten it. The PC omits eligibility for ambiguous,
filtered or truncated folder labels. Send its opaque `id` as `folder` and its unchanged `name` as
`folderName`. Optional limits are `maxTurns` (integer 1–200) and `budgetHours`
(0.1–72). For example:

```json
{ "id": 13, "type": "fleet.startShared", "goal": "Review the notes", "model": "local", "folder": "project", "folderName": "Project", "maxTurns": 9, "budgetHours": 0.5 }
```

A PC checks the paired session, active Fleet access, unique folder label and saved
disk identity immediately before enqueueing. The phone never supplies a path.
Changes wait for PC review. There is no automatic editing, separate checkout,
browser or approval option on this route. Older shares without a recorded identity
need to be removed and shared again on the PC. A denied, unsupported or interrupted
start must not be retried automatically or silently changed to `fleet.start`.
Refresh the list and let the owner check whether the task already started.

### Proposing a public page

Send `readPage` only when the current encrypted `hello` reply includes
`result.fleetReadPage: true`. This signals support, not permission. Older versions
can ignore extra fields. Do not retry a page request as an ordinary text task.

```json
{ "id": 11, "type": "fleet.start", "goal": "Summarize the bulletin", "provider": "ollama", "model": "local", "readPage": "https://example.com/news" }
```

Use a built-in provider by name, not `any` or `custom`, and a direct public HTTPS
address (up to 511 characters; ASCII host and simple path, no port, sign-in,
query or fragment). A missing Fleet grant returns `fleet-disabled`. With web pages
off, the PC returns `denied`. A malformed proposal returns `bad-request`.

The new task waits in `needs-attention` for a local decision on the PC. No page
request, browser session or provider call starts on receipt. There is no phone
approval or input operation for this page. The phone may stop the task. A fresh
review is required after resume. The task view omits the page field, approval id
and page body, so put no private information in the title or goal.

### Tasks from a goal plan

A task started by **Plan** on the PC is listed only when its project folder is shared.
Its view adds `plan`: `{ "id": "<plan id>", "number": 2, "total": 3 }`. The project path,
task folder and commit stay on the PC. Group by `plan.id` and sort by `number`. The phone can
pause, resume, guide and answer each task as usual. Stopping a running plan task stops the whole
plan. Combining the results into a goal branch, and pushing it, happen only on the PC.

### Answering a Fleet question

For a complete, unredacted pending question, `fleet.list` includes `questionRevision`,
an opaque UUID that belongs to that question and task. A new question gets a new
revision even when its text and timestamp are identical. Use the revision from
the displayed question, not the time or text. For example:

```json
{ "id": 12, "type": "fleet.answer", "task": "notes", "questionRevision": "e912d538-af81-44a0-8bb5-5d29df810c47", "text": "Use the source folder." }
```

The PC checks pairing, Fleet access and folder sharing, then compares and consumes
the revision in one operation. The first valid answer wins across the PC and all
phones. After a disconnect, refresh the list. Never replay an answer, substitute
a newer revision for an old draft or fall back to a bare task id. If no revision
is present (including older desktops or a partial preview), answer on the PC.
Older phones may still view, steer and stop tasks but must update to send answers.
Other Fleet approvals stay on the PC. Missing Fleet access returns `fleet-disabled`;
a PC without Fleet returns `unsupported`.

### Answering a Fleet agent

A task with `provider: "agent"` runs a separate agent program that the owner chose on the PC. A phone can't
start or name one. When `hello` has `fleetDecide: true`, a waiting request appears as `approval`:
`{ "id": "<approval id>", "step"?: { ... } }`. `step` is an ordinary step view: a `command` with `risks`, or a `diff`.
Without `step` the phone can't show the whole request, so offer only Decline and say that the PC shows it.

```json
{ "id": 14, "type": "fleet.decide", "task": "notes", "approval": "0b9f…", "approve": true, "confirmRisk": true }
```

A `step` with `risks` needs a second confirmation, sent as `confirmRisk`. The first valid answer wins across the PC
and all phones. A missing, stale or already used id returns `denied`. Pagoda refuses blocked commands before anyone is
asked, and checks again on approval. The text is what the agent says it will do, so present it as that. Older phones ignore `approval`.

### Steering the Fleet lead

A PC with the Fleet lead adds `fleetLead: true` to its `hello` reply. This signals support, not
permission. Both requests need Fleet access, and the run's project must be exactly one of the folders
shared with `fleet: true`. A shared parent folder isn't enough.

| Request | Fields | Result |
|---|---|---|
| `fleet.lead.get` | `picks?: true`, only when `hello` has `fleetLeadPicks` | `{ run? }`. No `run` means there is none, or its project isn't shared. |
| `fleet.lead.review` | `run` (id) | The finished work with every change. See below. |
| `fleet.lead.act` | `run` (id), `action`: `approve`, `decline`, `stop` or `continue`; `revision` (required for `approve` and `decline`, refused otherwise); `note?` (up to 500 characters, `decline` only) | `{}` |

`run` has `run` (id), `phase` (`planning`, `plan-review`, `running`, `interrupted`, `ready`, `failed`,
`stopped` or `applied`), `goal`, `folder` (the shared label), `commit` (12 characters), `provider`,
`model`, `parallel`, `turns`, `minutes`, `full`, `tasks`, `log` (the last 40 decisions), and optionally
`capUsd` and `spentUsd` (absent for a model on the PC), `unknownUsd`, `unfinished`, `undone`, `branch`, `problem`, and `revision` or `reviewOnPc`.
`spentUsd` is everything counted against the cap. `unknownUsd` is the part of it held for requests whose cost never
arrived, so it is a limit, not a bill. When it is 0, part of the cost is unknown and nothing is held for it, for example
because Ollama ran a model on its own servers: say that part of the cost is unknown, and show no amount for it.
`problem` says the same in words. Without `unknownUsd`, don't say that every cost is known: older PCs never send it.
A task has `number`, `name`, `scope`, `after`, `state` and `attempt`. A decision has `seq`, `at`, `by`
(`owner`, `phone`, `lead` or `orbit`), `kind`, `task?` and `detail?`. Show an unknown value as text.

`revision` names one exact plan. It is sent only while that plan waits and only when nothing in it was
hidden or shortened. Otherwise `reviewOnPc: true` says to review it on the PC. Send back the revision
that was on screen. A changed plan returns `denied`, and an earlier or unshared run returns `not-found`.
Declining with a note asks for a new plan; without one it ends the run.

`continue` returns `denied` when Pagoda closed before a paid request of the lead or a worker was finished, because sending
it again may be billed a second time. It also returns `denied` when a paid worker was between replies, because another
worker for its task costs more. Show the message: the owner continues that run on the PC. The
`interrupted` decision in `log` names both in its `detail`, which can be shortened.

The run then has `unfinished`, the same list as on the PC. Each entry has `kind` (`plan`, `work`, `review`, `compare` or
`answer`), `provider`, `model`, and optionally `effort`, `task`, `spentUsd` (what all workers of that task had already reported),
`unknown: true` (some of its cost, or all of it when there is no `spentUsd`, never arrived) and `idle: true` (it was between
replies, so no request was cut off). `spentUsd` here is already part of the run's `spentUsd`: don't add them. `problem`
names the tasks and the amount in words for apps that don't read `unfinished`. Older PCs never send this field.

`fleetLeadPicks: true` in `hello` means workers can use different models. Send `picks: true` with
`fleet.lead.get` and with `approve` only if the app shows every task's model before approval. The run then
has `models` (each with `provider`, `model`, `effort?` and `free?`), and each task has `role`, `model` (its
place in that list, from 0), and optionally `why`, `estimateUsd` (a rough low and high), `switching` and
`raise`. Tasks that race for the same work share `race`, the number of the first one. A finished version
is `entered` until the owner keeps one on the PC. Without `picks`, a plan that uses any model other than the lead's has `reviewOnPc: true`.

To change a model, send `action: "assign"` with `task` (its number) and `model` (its place in the list).
While the plan waits, `revision` is required, and the plan gets a new one. A working task moves when its
current reply ends. A task in the state `asking` failed twice and needs a stronger model that could pass its
share of the cap: assign the model in `raise` to go on, or `model: null` to leave the task out.

A task in the state `capped` is paused near its cap or the run's. Its `capped` field has `spentMicros` and
`capMicros` (both 0 when it hasn't started), and `raise` with `addMicros` and, only when the cap for the whole
run must go up too, `runCapMicros`. Amounts are millionths of a US dollar. To continue, show both amounts, then
send `action: "raise"` with `task` and exactly those amounts. If continuing would now cost more, the PC returns
`denied`; read the run again. A cheaper `model` or `model: null` with `assign` also ends the wait.

```json
{ "id": 14, "type": "fleet.lead.act", "run": "0b0e", "action": "approve", "revision": "5a1c" }
```

A finished run (`ready`) has `check` (`running`, `passed`, `failed` or `stopped`) once the owner ran the
project's checks. It has `canReview: true` only while the owner allows approving candidates from a paired
phone, which is off by default. Then `fleet.lead.review` with `run` returns `branch` (the owner's current
one), `from` and `to` (12 characters), `moved`, `tested` (`passed`, `needed` or `off`), `expires`, and
`files`, each with `path` and a unified diff in `patch`. If the result is already in the branch, the reply is
`{ "applied": true }`. `touched` is present when the run also changed files that the project's checks rely on,
such as tests and build files. It lists up to 50 paths. Show them next to a `passed` result: it is then partly
the workers' own word. It never withholds `review`.

`review` in that reply names the exact result. It is missing when `tested` is `needed`, and when a file was
hidden, too large or not text, which also sets `applyOnPc: true`. So does a review of the whole result that found
problems; its points are in `log` under `whole-rejected`. Show every file, then send
`action: "apply"` with `review`. It works once, until `expires`. Read a new review after `denied`.

To send work back, use `action: "send-back"` with a `note` (up to 500 characters) and either `task`, with
`output: true` to include the end of a failed check, or `file` with an optional `line` in the new file.

`fleetLeadSteer: true` in `hello` means a phone can guide a run and try unfinished work again:

- `action: "steer"` with a `note` (up to 500 characters), while `phase` is `running` or `interrupted`. Add `task` to guide one task.
  Without it, the note is for every unfinished task. It sends no model request. `denied` means the work is already finished or a worker
  still has to read earlier notes.
- `action: "retry"` with an optional `note`, only while the run has `canRetry: true`. It works on tasks that failed, were skipped or were
  stopped, and keeps accepted work. Without an approved plan, the lead makes a new one, which waits for `approve`. It can cost money within the
  same cap, so say that first. It returns `denied` when a paid request was cut off, also after `stop`: the owner tries again on the PC.
  A run with Full autonomy goes on without it.

`fleetLeadUpdate: true` in `hello` means a phone can settle a conflict with the owner's branch. A finished run has `clash`, up to 50 paths,
after a review found that the branch changed the same files. It is sent only together with `canReview`. Show the files, then send
`action: "update"`. The owner's version of these files stays, and workers make their change again on top of it, within the same cap. The run
goes back to `running`, and its new result needs a new review. The branch itself doesn't change. `log` then has `updated`.

`notes` lists the guidance so far, oldest first, each with `text` and, for one task, `task`. `log` can hold `steered` and `tried-again`.
Older PCs send none of these.

`undone: true` means the owner took applied work out of their branch again, on the PC. `phase` stays `applied`, so apps
that don't know the field keep working, and `log` ends with a decision of the kind `undone`. Say that the work was undone
instead of applied. Older PCs never send it. A phone can't start or approve an undo: there is no request or action for it.

`log` can hold `branch-pushed`, `pull-opened` and `pull-updated` when the owner published a finished run on GitHub from the PC.
`detail` then has the repository or the address. A phone can't publish: there is no request or action for it.

After a disconnect, read the run again. Never resend an action automatically. Local paths and worker notes
stay on the PC, and so do changes while `canReview` is missing. A phone can't approve a
sensitive edit or turn on Full autonomy.

### Starting a Fleet goal

`fleetLeadStart: true` in `hello` means a phone can start a goal. Both requests need Fleet access.

| Request | Fields | Result |
|---|---|---|
| `fleet.lead.projects` | none | `{ projects, busy?, last?, capUsd: { min, max }, goalLength }` |
| `fleet.lead.start` | `folder` and `folderName` (as in `projects`), `goal`, `choice`, `capUsd`, `clear?` | `{ run }`, the id of the new run |

`projects` lists the folders shared with `fleet: true`. The one the lead worked in last comes first. Each has
`folder` (id) and `name`. `use` holds the models the owner last chose for it on the PC: `lead`, `workers` (each with
`provider`, `model`, `effort?` and `local?`), `preset` (`cheapest`, `balanced` or `best`), `localFirst?` and `paid`. `paid` is
true when a provider can charge for any of them. `choice` names exactly these models. `defaults: true` in `use`
means that nobody chose models for this project yet, and these are the ones the owner chose last for any project: say so.
The project they come from is never named. A project without `use` can't start from a phone yet, because no goal was ever
started on the PC: say that the first one starts there.

`busy: true` means that a run is under way. `last` is a finished run that the new goal would replace. It has
`phase`, `branch?` (this branch stays) and `copies`: work that never joined the result and would be deleted.
Each copy has `task`, `name`, and `files` (up to 20 paths) with `count`. Without `files`, the copy could not be read. Show this
list, and send its `clear` only after the owner agreed to it. A `last` without `clear` can only be cleared on the PC.

Show the project, the models and the cap before sending `fleet.lead.start`. The PC joins the lines of a goal into
one, and refuses a goal longer than `goalLength` or with something that looks like a key. It returns `denied`
when the models, the last run or the folder changed: read `projects` again. Asking the models for a plan can cost
money, within the cap. Then follow the run with `fleet.lead.get`. Its plan always waits for `approve`, also
when Full autonomy is on for runs started on the PC. After a lost connection, read the run before sending a goal again.

```json
{ "id": 15, "type": "fleet.lead.start", "folder": "project", "folderName": "Project", "goal": "Add a total to the receipt", "choice": "9c1e", "capUsd": 2 }
```

`fleetLeadPicture: true` in `hello` means that a goal can come with a screenshot. Each project in `projects` then has `look`, the one
model that would get the picture, or no `look` when none of its models reads pictures. Name that model before sending. `fleet.lead.start` takes
`picture`: one PNG or JPEG of up to 2,500,000 bytes, in base64. Make it smaller first, because the PC uses at most 1,568 pixels on the
longer side. The PC returns `denied` when it can't read the picture or no model can. A run that came with a screenshot has `shot`, up to 1,500
characters of what the model saw in it. Show it with the plan: an approval covers it, and it is all that the other models get.
