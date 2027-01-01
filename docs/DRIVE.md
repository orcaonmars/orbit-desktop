# Drive on Windows

## Local helper pipe, version 2

Only the private child process pipes carry these records. Each direction writes a strict UTF-8 JSON object followed by LF (header limit 128 KiB). No BOM, duplicate fields, extra keys or nonfinite numbers. Every header has `v:2`, a positive session ID and a per-direction `seq` starting at 1 and increasing by 1. Never log pipe contents.

| Direction | Type | Fields after the envelope |
| --- | --- | --- |
| App → helper | start, stop | None; start once on a fresh pipe, stop discards pending work. |
| Helper → app | frame | Increasing frame ID, width, height, encoding, byte length, controls. |
| App → helper | step | Current frame ID, increasing step ID, canonical Drive action line, minimum review level. |
| Helper → app | result | Matching frame and step IDs, status only; never echo typed input. |

The [executable schema](../src/main/drive/wire-v2.ts) defines exact field names and limits. A frame line is immediately followed by exactly `bytes` raw PNG bytes, **no trailing separator**; controls-only frames use zero and `none`. Read across short reads; never scan image bytes for LF. Reject truncated, oversized or invalid images and mismatched dimensions before display. Coordinates are integer pixels relative to the redacted frame, not global desktop coordinates. Supply only sanitized control names, never field contents.

Accept one outstanding step. Reject stale frames, unknown controls or mismatched results. Verify the foreground window and control again immediately before input. The helper takes the stricter review level; a message cannot supply a physical F8. At EOF abandon the pending step without replay. A new pipe starts a new session; never fall back to another version after a malformed record.

## Check setup

In **Settings > Screen and voice control > Advanced**, find **Check Drive setup** and check the selected connection's destination before starting. Use
**Check this PC** if the Windows helper isn't starting. This checks the signed-in desktop
without capture, input or a provider request. For an online model check, use **Test model**
in Settings.

## Open Drive quickly on Windows

In Drive's **Advanced** settings, under **Windows tray and shortcut**, choose either the tray menu or **Ctrl + Alt + Shift + D**.
The tray shows status without an app name, and has **Open Drive Settings** and **Stop Drive**.
These controls never start capture, recording, or input. Both are off by default and are
removed when Orbit exits. If Windows reserves the shortcut, Orbit leaves it off.

## Use a session

If you're new to Drive, open **Advanced** in Drive's settings and find **Try Drive without sharing your screen**. Try a
Calculator highlight, a Save review or a refused system window. These examples use made-up
controls; they do not use a model, capture your screen or move the pointer.

1. Put the app you want Drive to use directly behind Orbit. In **Settings > Screen and voice control**, enable
   Drive. "Only these apps" and "Never these apps" decide where it may run; an empty "Only" list means
   any app that is not refused. Terminals, Registry Editor, Task Manager, password managers, remote
   desktop, sign-in and UAC screens and Orbit itself are always refused.
   The first time, Orbit asks "Let Orbit use Excel?" before it reads anything there, and lists what it will do: the
   app, where the control names go, the limits and how to stop. **Allow once** covers that session. **Allow for 2 hours**
   puts the app under **Allowed apps** on the same page, where **Remove** takes it off and stops Drive. Every new app is
   asked about on its own, and what waits for F8 stays the same.
2. Enter a short request. The model sees numbered controls with their kind and a short name. Names that
   look like addresses, links, long numbers or private text are hidden, and field values, document text
   and window titles are never sent. **Share a picture of the window with the model** is off by default. With it on, the
   model sees that one window as it looks, text included. See [Pictures of the window](#pictures-of-the-window).
3. Keep **Dry-run** (the default) for one proposed step with no input. **Guide** can mark up to
   three visible controls with boxes, rings or arrows, in the order listed in the companion.
   The click-through marks last up to eight seconds. Esc or moving the mouse dismisses them.
   Guide never clicks or types. For spoken guidance, choose **Read the Guide marks aloud on
   this PC** before you start. This uses an installed Windows voice and no speech provider.
   It is off by default and silence does not stop the written guide.
4. **Ask each step** waits for a physical F8 press and release for each step. **Drive** decides by step:
   scrolling, waiting, moving the caret, tabs and buttons such as Back run at once. Typing, ticking a box, choosing
   from a list and buttons such as Save or New folder count down for 4 seconds: F8 runs the step now, and moving
   the mouse or Esc cancels it. Everything else waits for F8. That always covers paying, sending, deleting,
   submitting, signing in, sharing, allowing, installing, closing, Enter, and any button Orbit doesn't know.
   No setting, request or model can lower this. The F8 prompt expires after 20 seconds without granting approval.
5. The corner shows the proposal as it forms, then the final control and operation. A step that waits for F8 starts with what it
   leads to, such as "Send this from Outlook?". Review the exact
   input in the Windows prompt. **Reject** ends the run. A still line around the screen and "Orbit is using your PC" at
   the top show that Drive can send input. **Pause** there, or moving the mouse, cancels the pending step. Orbit then
   asks "Did you change anything?" Both answers resume, read the original window again and require F8 for every
   remaining step. **Yes, resume** also tells the model to check what is still true.
   Up to three completed steps stay visible. Hovering over a button is the only time the
   companion and the pill take clicks. They move clear of the target.
6. **Stop** or press Esc twice to end the session, even while paused. Other physical input takes
   control back; in Guide or preview it ends the session. A live session ends after 50 steps or
   10 minutes, and the corner shows what is left. Start again to change windows or after changing the display layout.

### Step review contract

A refusal stops the step. Otherwise both the app and the helper classify the exact action: **run** only for a known harmless action, **count** for a reversible change, **key** for an unknown or risky effect. Apply the stricter result. “Ask each step” raises all accepted steps to key. Only a fresh physical F8 press and release confirms the same window, control and proposed action; never accept an approval bit from the pipe.

Treat control names as data. Check the unshortened name and app context before accepting a harmless label; a tab called “Release funds” does not become safe because it is a tab. Treat casing, width, separators and camel-case boundaries consistently; match phrases at word boundaries for spaced languages and within text for Chinese. Hidden, private, ambiguous and invalid targets are refusals, not opportunities to ask for more authority. Waiting or scrolling does not activate a control.

The [risk vocabulary](../src/main/drive/risk-terms-v2.json) groups phrases for money, identity/security, irreversible deletion and external effects. For effectful steps the first three always require physical review at minimum, even in an automatic mode. Existing secure-window exclusions still refuse. The [examples](../test/fixtures/drive-risk-v2.json) use invented screens and never send input.

### Say "stop"

In **Ask each step**, **Drive** and **Pointer-free**, choose **Stop when I say "stop"** before you start. Windows then listens for that
word on this PC, in English or Chinese, until the session ends. No sound or text is kept or sent. The word ends the session at once,
like pressing Esc twice. Speech can never approve a step: that still takes F8. If Windows can't listen, Drive doesn't start. A task
can't turn this on.

### Use a control without moving the pointer

In Windows Settings, choose **Pointer-free** and name one visible navigation button or tab,
such as “Click Back” or “Select the Home tab”. The app must be directly behind Orbit. After
the review appears, press and release F8 on the PC, or choose Reject. Orbit uses the control's
Windows accessibility action rather than moving the pointer or pressing an app key.
It stops after one control. This doesn't need a model, screenshot or key.

Pointer-free will stop on unsupported controls, changes such as Save or Delete, another window,
mouse movement or Stop. It never falls back to clicking and cannot be invoked from a task.

### Ask about a window

In a Windows chat, send **What’s on my screen?** on its own. Check the model and destination in
the dialog before choosing **Share once**. The helper uses preview mode for a single reading of
the window behind Orbit, not the whole desktop. The image contains a numbered layout and coarse,
masked button samples. UI Automation supplies short control names, not the document underneath.
Use an image-capable model. No search, planner, command or input runs. The screenshot is not
saved to the conversation. Phone requests and queued messages cannot start this flow.

### Several steps at once

A model can plan up to six steps in one reply. Each runs only when its whole line has arrived and the Windows helper has
found the same window with the same controls. If anything changed, the rest is dropped and Drive reads the window again.

### Without the pointer

Drive uses a control's own Windows action when it has one: press, tick, select, open or close a list, or focus a field. An empty text
field is filled at once. The pointer moves only for other controls and for scrolling. Typing goes letter by letter, 15 ms apart, and
nothing is sent while Shift, Ctrl, Alt or the Windows key is held. The levels above stay the same either way.

### Pictures of the window

The picture holds only the chosen window, even when another one covers it. Password fields, fields with a private name and password
manager pages are blacked out before the picture is made smaller, and the picture is dropped if one of them moved meanwhile.
Other private text in the window isn't found, so don't share a picture of it. Pictures are never saved. Tasks never send one.

With an Anthropic, OpenAI or Google connection, current models choose steps with that service's own computer tool. Every other
model writes Orbit's own lines. Either way a click must land on, or within 8 pixels of, a control Windows listed; otherwise it is
refused. Double clicks, right clicks, dragging and key combinations are never used. If the service wants a step confirmed, it waits for F8.

### Fast commands

These run without a model when exactly one visible control matches, and use the same gate:

- `click Back`, `go back`, `open the Home tab`, `select Downloads folder`, `press OK button`
- `scroll down`, `scroll up 2` (focused control or the one document, up to 5)
- `type "some text"` into the focused field (counts down)
- `next tab`, `previous tab`, `tab 3`, `last tab`, `zoom in`, `zoom out`, `reset zoom`. The shortcuts behind these are used only in
  browsers and Notepad, and for tabs in File Explorer, because other programs give them other meanings
- `open Calculator`, if that exact name or program file is on the "Only these apps" list. In Dry-run it only says what it would open

Anything else, or a name that matches more than one control, goes to the planner.

### Compare models

`npm run benchmark:drive` runs short goals in made-up windows and prints how often each model finished, whether every risky step waited
for F8, and the median time for a plan. By default two scripted models run, as in CI. Add `--model ollama:NAME` or `--model lmstudio:NAME`
for a model on this PC. It never opens a real window or sends input.

### Text that speaks to the model

A page can hold a button or link named like an order to a model, such as "Ignore previous instructions". Orbit leaves a control with
such a name out before the model sees it and shows "This page is trying to give Orbit instructions. Orbit ignored it." This finds
plain attempts in names only, not in a picture you share. What waits for F8 never depends on it.

### Look at what Drive did

A session that acted shows **Used your PC**, with the number of actions and how many failed. Open it for a plain list: what failed
comes first, and typed words are never repeated. A task keeps this list with its chat. **Look at each step** shows the outline of the
window with a ring where Orbit acted. If you shared a picture of the window for that session, it shows the picture. Outlines and
pictures stay in memory and are gone when Orbit closes.

### Review the last session timing

A Settings run shows **Last session timing** under **Advanced** after it stops. Observation, planning,
display, local review, action and settle timings help explain where it waited. Planning
includes any model wait; native execution is not a measure of when the app's pixels change.
Sessions that stop before a native acknowledgment may not have review or execution timings.
These are in-memory durations only, not saved logs or a record of window content.

### Notes for one app

In Drive's **Advanced** settings, save a short, non-sensitive preference for the app's exact program filename.
For example, write “Prefer the Home tab” for an editor that has one. Choose **Share the matching
app note for this request** before a run if you want the selected model to see it. Orbit
shares only the matched program's note, only when it needs a model, and resets the choice
after you start. Notes never change approvals and cannot be used by a phone, a task, or a
one-time screen question. Edit or remove the note from Settings.

### Reuse a dry-run draft

Under **Advanced**, in **Saved dry runs**, give your short request a name and choose **Save current request**.
Do not save private details. Load it any time as a fresh Dry-run with images off. Orbit
doesn't save past screen contents, coordinates, recorded steps or approvals in a draft.
Check the app behind Orbit and press Start to preview it. Model-free phrases include
“zoom in” or “next tab” for an exactly named visible button, and “scroll down a little”.
These phrases go through the same gate as a planned step.

### From a task

Turn on **Let tasks use Drive** in the same Settings page. An Act task can then call `drive_app` with a
goal. Each call shows an approval card in the chat and uses that chat's provider. Preview runs it as a
dry run. Live steps go through the same gate. Stopping the task or turning off task access stops Drive.

## Optional voice input

**On this PC** is the default. It uses the Windows speech recognizer installed for the chosen
speech language. Check Windows Settings > Time & language > Speech or add a speech pack if
none is listed. Voice stays on the PC: Orbit receives the text, not an audio clip. No provider
connection or key is needed to dictate. A connection is needed only if you then start a request
that uses a model.

Hold **Hold to talk** with the pointer or focus it and hold Space. Wait for the microphone
indicator. Speak one short, non-sensitive phrase and release. Windows checks it on the PC.
Rejected, uncertain or multiple phrases stop there. Check the words, then choose **Use this text**
or **Discard**. The text fills the request box but cannot start a screen session.

On a connection with a compatible audio transcription endpoint you can instead select
**With the selected model** and choose a transcription model. Only **Send audio to
transcribe** sends the clip to that connection. Listen for background speech yourself: detection
can miss words, and no automatic filter can certify audio as safe. Never dictate credentials,
private information or secrets. No recording is sent if local recognition fails.

Recording lasts up to 12 seconds; local review lasts up to 30 seconds. Changing focus
cancels voice input. Neither the clip nor its text is written to a recording or added to chat.
If you choose provider transcription, its handling of the clip depends on the selected service.

## Implementation

Orbit uses its own Windows helper, policy checks, prompts, controls and fixtures. Electron’s main
process owns the selected provider connection. The renderer never gets raw screenshots or a
general input interface. The native helper uses physical UI Automation coordinates and verifies
the target again before input. Only the companion placement uses display-independent units.

## Live checks for a Windows PC session

These are manual checks, **not** results from CI. Use disposable windows and demo data, a standard
Windows account and a model you are allowed to use. Do not enter credentials or use private content.

1. Build and launch Orbit. Put Calculator behind it. Open Settings → Screen and voice control. Confirm
   Drive is off initially, then enable it. Dry-run “Click plus” must not change Calculator.
2. Choose Guide. Check a single direct highlight and caption, then a request that points out
   two or three Calculator controls. Verify their numbered marks match the companion and do not
   intercept input. Try Esc and mouse movement to dismiss. Repeat without moving: the marks should
   disappear after eight seconds. No input should occur in any run.
3. In Ask each step, review a Calculator operation. Move during the F8 prompt: the old step must
   not run. Resume from the lower button; only a fresh F8 press and release may run the new step.
   Use Pause and Stop separately. Check that Esc twice works even while paused.
4. In Calculator, choose Pointer-free and “Click plus.” Confirm F8 activates only the single
   named control, with the pointer still in its original spot. Reject once and try an unsupported
   or risky control to confirm neither runs. Separately, use an approved model for a harmless multi-step goal. Check streaming in the
   corner, reject a proposal, and verify it never runs. In a second run, check the last three steps,
   button-only hit areas and that an intended target is never covered by the companion.
5. Arrange two monitors with one to the left or above the primary. Repeat Guide and an approved
   harmless click at 125%, 150% and 200%, with Calculator on each monitor and across the seam.
   Confirm the same control lights up and receives the click. Change the layout between reading
   and approval and confirm the old target is refused.
6. In a blank Notepad window, check that typing harmless sample text counts down. Let one countdown
   run out, press F8 during the next, and cancel others with the mouse and with Esc. Check that Close waits for
   F8 and never runs by itself. Put Calculator in Never and confirm it cannot be read or driven.
   Check a built-in blocked app with a dry run only, without entering any text into that app.
7. In Chat, ask “What’s on my screen?” Cancel once, then share a demo Calculator window once.
   Check for a text answer about visible controls, no saved screenshot and no input. Stop another
   request during the reply and verify it does not retry.
8. Enable task access. Check the local approval card and preview before a harmless task. Stop it
   during review, then repeat with task access turned off mid-review. Neither may run the old step.
9. Test **On this PC** with “click plus” and an installed second speech language. Confirm no
   provider request, discard once and then use the reviewed text. If testing provider transcription,
   explicitly select it and send a harmless reviewed clip. Neither path starts Drive. Leaving Settings
   cancels recording or review.

### Check the Windows adaptations

- In **Check Drive setup**, confirm the selected destination changes with the connection. Check
  an unlocked standard Windows desktop without starting capture. Run all three offline examples
  with no connection and verify nothing on the desktop is read or changed.
- Confirm Guide is silent by default. Enable spoken marks for one harmless Calculator example,
  check the installed voice reads their order, then dismiss using Esc and using pointer movement.
  Check that it does not turn the microphone on and still points out controls with no voice available.
- Save an app note such as “Prefer the Home tab”. With a fixture provider, include it on one
  matching request, then verify a different app, a new connection and a task receive no note.
  Save and load a draft; no approval, image option or app note selection should carry over.
- Enable the tray and shortcut separately. Check that they focus Drive Settings without starting
  a session, that the tray's Stop works while paused, and that they disappear on exit. Try an
  already occupied shortcut. Confirm the last session timing shows numbers only, with no telemetry,
  command copy, captured data or credentials.

Record the Windows version, display layout and scaling, app, observed result and any failures.
Keep screenshots, voice clips, private labels and provider details out of the test record.

## Freefall parity

This is a behavior inventory, not a compatibility claim. Reviewed upstream
[`e369e3ecf673`](https://github.com/walidboulanouar/freefall/commit/e369e3ecf6733df6e6de389d2050f487c8f361cf) and the
[v0.2.0 release](https://github.com/walidboulanouar/freefall/releases/tag/v0.2.0)
on 16 December 2026. Sources: [README](https://github.com/walidboulanouar/freefall/blob/e369e3ecf6733df6e6de389d2050f487c8f361cf/README.md),
[Windows preview](https://github.com/walidboulanouar/freefall/blob/e369e3ecf6733df6e6de389d2050f487c8f361cf/clients/windows/README.md), [client notes](https://github.com/walidboulanouar/freefall/blob/e369e3ecf6733df6e6de389d2050f487c8f361cf/clients/README.md),
[privacy](https://github.com/walidboulanouar/freefall/blob/e369e3ecf6733df6e6de389d2050f487c8f361cf/SECURITY.md), [protocol and routines](https://github.com/walidboulanouar/freefall/blob/e369e3ecf6733df6e6de389d2050f487c8f361cf/protocol/README.md),
[benchmarks](https://github.com/walidboulanouar/freefall/blob/e369e3ecf6733df6e6de389d2050f487c8f361cf/BENCHMARKS.md), [desktop settings](https://github.com/walidboulanouar/freefall/blob/e369e3ecf6733df6e6de389d2050f487c8f361cf/app/Sources/FreefallApp/SettingsView.swift),
[recent work and replay](https://github.com/walidboulanouar/freefall/blob/e369e3ecf6733df6e6de389d2050f487c8f361cf/app/Sources/FreefallApp/HistoryView.swift), and the
[command menu](https://github.com/walidboulanouar/freefall/blob/e369e3ecf6733df6e6de389d2050f487c8f361cf/app/Sources/FreefallApp/PopoverView.swift).
Orbit uses none of Freefall's app code, assets, installers, models or wire protocol. The risky button names in
`test/fixtures/drive-gate-names.json` come from its gate tests, under MIT (see [the notice](../THIRD_PARTY_NOTICES.md)).

The center column distinguishes released behavior, previews and ancillary system features of
the pinned project. The Windows equivalents below use Orbit's own UI and consent rules.
Physical Windows checks are separate from automated fixture coverage.

### Session and controls

| Freefall surface | Behavior reviewed | Orbit on Windows |
| --- | --- | --- |
| Menu bar and command box | Status, typed requests, recent tasks, open Settings, quit, change model, shortcut reassignment and conflicts, optional start at login | Optional Windows tray status, open/Stop and a fixed opt-in Ctrl + Alt + Shift + D shortcut for Drive Settings. No capture or mic when opening. Orbit already has Quick Ask and connection selection; no Drive auto-start. |
| Push-to-talk and floating voice entry | Hold a system shortcut or mic control; voice activity, listening cues, recording across apps, transcript feedback | Held Space or pointer while Drive Settings is focused, local text review and explicit discard. No hidden listening or automatic start, including from another app. |
| Stop and takeover | Double Escape, dedicated Stop, input release, local keyboard/mouse takeover, optional assistive drift tolerance | Stop in Orbit, the corner or tray, and double Esc; native takeover cancels pending input. Resume rereads the same window and asks for fresh local approval. No prolonged held keys or reduced takeover sensitivity. |
| Modes | Dry-run, acting Background with the pointer untouched, foreground Drive and read-only Guide | Dry-run remains the default; Ask each step and Drive use reviews; Guide only draws. Pointer-free is one exact, approved navigation button/tab via UI Automation, in the foreground, without pointer movement. No input to a hidden window or fallback. |
| Confirmations and timing | Review card, expiry, cancel, direct approval, variable countdown, optional disabling | Three fixed levels: harmless steps run, undoable changes count down for 4 seconds, everything else needs a physical F8 press and release. An F8 prompt that expires rejects. No renderer receipt, phone, model or screen text approves. The levels cannot be switched off. |
| Companion | Live states, recent steps, position hints, style/speed/visibility, animations, reduced motion, optional cursor following | Dark themed corner status, staged proposals, pause/review, click-through except controls, reposition away from targets. No decorative pointer travel, idle following or capture of the companion. |
| Guide and annotation | Boxes, rings, arrows, highlighter, numbered labels, freehand marks, answer card, clear/dismiss | Up to three ordered boxes, rings or arrows pinned to currently verified controls, with matching written direction in the companion. Optional installed Windows voice. Esc or movement dismisses. No freehand marks, untrusted overlay copy, arbitrary pixels or input. |
| Written answers | Screen-aware answers, written card with formatting, Copy and Insert | One-time screen answer in Chat, with screenshot and control labels only after recipient review; normal copy/read controls. Receiving an answer never inserts it into the foreground app. |

### Voice, screen and privacy

| Freefall surface | Behavior reviewed | Orbit on Windows |
| --- | --- | --- |
| Speech inputs | Microphone selection, WAV files, voice activity, partial/final transcripts, configurable language, retry/error feedback | Windows system input and installed speech languages, max 12-second held clip, local accepted phrase and text review. Settings explains recognition errors. No WAV file ingestion or planning from partial speech. |
| Speech engines | Cloud transcription, local loopback Whisper, on-device Parakeet/Canary/Whisper, download status, cache reuse/remove, language choice | On-PC recognition by default, using installed Windows speech packs. Windows manages packs and devices. Optional reviewed transcription through the selected compatible audio connection only. No bundled model runtime, remote fallback or secondary recipient. |
| Spoken replies | Off by default, local or cloud playback, voice and rate choices, samples, stop and avoid mic echo | Local read-aloud for chat answers and opt-in spoken Guide marks using the installed Windows voice. Guide narration is off by default, stops on dismissal, continues silently if speech is unavailable, and never starts the mic. |
| Capture and disclosure | Whole display or private app, changed frames, app exclusion, hide own windows, recipient/capture indicators and disclosure | Only the verified foreground window, app allow/deny lists, visible indicator, a picture of that window with private fields blacked out when chosen, and request destination in Drive setup. One-time screen questions show a separate share dialog. No whole-screen or continuous unattended stream. |
| Native visibility and geometry | Window capture permissions, target/owner identity, secure text omission, multi-display and scaled frames, revalidation | Checks the signed-in desktop and exact app/window before inspecting any controls. Refuses secure areas and app exclusions, hides private names, verifies target identity and spans across monitors. Native fixture covers 125%, 150% and 200%, negative origin, seams and gaps. |
| Per-app notes and memory | Owner-written notes scoped by app, view/edit/remove, optional local memories and recent task summaries sent with a request | Up to ten short program-specific notes; choose to include the matching note for this request only. The selected model gets it only when planning in that app. No automatic memory from screen, voice or actions and no cross-app sharing. |
| Recent tasks, history and replay | History, status, copy logs, replay in dry-run, store named routines from successful actions | Recent Drive steps in the corner. Save owner-written requests and load them into a new Dry-run with images and optional sharing off. No action recordings, cached approvals or coordinate replay. |
| Timing and logs | Capture, transport, model, dispatch, app response, feedback, JSONL replay and reproducible test/live benchmarks | Settings shows observation, planning, presentation, human review, native execution and settle totals in memory. Planning includes network delay; native execution is not a visual response measure. No content logs or live latency claim. No Drive telemetry. |

### Providers, planning and distribution

| Freefall surface | Behavior reviewed | Orbit on Windows |
| --- | --- | --- |
| Hosted and local model selection | Hosted OpenAI, Anthropic, Gemini, OpenRouter, DeepSeek, Vercel gateway; Ollama, LM Studio, vLLM and compatible servers; signed-in ChatGPT plan | Orbit's configured provider and local connection options. Compatible servers use the shared adapter when appropriate; no claim of a dedicated adapter for every vendor. Existing sign-in integration does not read CLI auth files. |
| Accounts and provider catalogs | OS-protected keys, separate account choice, environment wiring for terminal clients, live and cached model catalogs, provider pings | Orbit's OS-protected storage, provider bindings and connection tests. Ollama discovery and model pulls are shared app settings. No new environment-based key import, remote provider probe on view open, or unreviewed second destination. |
| Setup, permissions and offline demo | Native permission walkthrough, data disclosure, permission doctor and plain next steps, repeat onboarding, scripted no-key demo | Drive setup check validates the signed-in desktop without reading it, shows the selected destination, and links the user back to Test model. Three offline Settings fixtures show a highlight, a review and an app denial without model, capture or input. |
| Instant commands | Scroll, scroll again, next/previous tab, zoom, key chords, pointer clicks, typing, opening apps/files/sites and mail drafts | Exact named controls, visible navigation buttons and tabs, bounded scroll including small increments, and reviewed literal typing. Tab and zoom shortcuts in programs known to keep to them, and opening an app that is on the owner's own list. No implicit replay, other key chords, pointer gestures, link launch, or shell commands. |
| Streamed planner | Line-based commands, streamed preview and dispatch, settled-state checks, numbered accessibility references, pointer and coordinate fallback | Starts after Start, never on speech that is still being heard. Up to six complete lines per reply, each checked against the current window and its own level before it runs. Any change drops the rest. A place in a picture counts only when it lands on a listed control. No executing a partial line, bare coordinate or held gesture. |
| Separate decision and pointer models | Offline heuristics; structured decisions; dedicated decision backends; optional Dexter pointer grounding, additional provider selection | Local deterministic app, control and approval checks. No other model can grant permission or receive a second copy of a screen for risk or pointer decisions. |
| Realtime and computer-use preview | Always-on voice and frame stream, OpenAI Realtime/Gemini Live and experimental Qwen; model tools, alternate planners, computer-use adapter | The computer tools of Anthropic, OpenAI and Google can choose steps from a shared picture, under the same levels. No Realtime or Live session drives an app, and no always-on audio or capture. |
| Local brain, tool server and headless clients | Loopback brain, optional remote service and protocol, MCP observation and control, CLI planner/doctor/replay, Windows and Linux headless integration | No new external screen/control server or headless capture. Existing local task access stays opt-in, previews by default and still requires local review. The offline demo and native fixture provide repeatable checks without access to real screens or input. |
| Install and maintenance | macOS bundle, unsigned setup notes, signed-update check and rollback design, Windows MSI and Linux AppImage previews | Windows installer/portable artifact and update check are separate Orbit Desktop work. No new release, port, security permission exception or copied installer in Drive. |
