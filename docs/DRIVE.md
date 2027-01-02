# Drive on Windows

Drive can click and type in a Windows app for you when you turn it on. Put the app directly behind Pagoda and say what you want. You see each step in the corner of the screen. Known ordinary steps can run without pressing F8; risky or uncertain steps need a physical F8 press or are refused. Move the mouse to pause, or press Esc twice to stop.

## Local helper pipe, version 2

Pagoda and its Windows helper talk only over the private pipes of the helper process. Each direction writes a JSON object in strict UTF-8, then LF (header limit 128 KiB). A header is exactly what `JSON.stringify` writes: no BOM, spare space, repeated or extra fields. Every header starts with `v:2`, the session's number and a per-direction `seq` that starts at 1 and increases by 1. Never log pipe contents.

| Pagoda sends | Fields | The helper answers | Fields |
| --- | --- | --- | --- |
| start | None; first and once | Nothing, or listening if "stop" can be said | heard |
| look | None | window | Program name and file, before any control is read |
| read | picture (`none`, `overview`, `window`), edge, kilopixels | frame | Increasing frame ID, width, height, encoding, byte length, place, auto, optional complete, controls |
| step | Current frame ID, increasing step ID, canonical Drive action line, minimum review level | result | Matching IDs, status, review and action time; never the typed text |
| again | Frame ID | same | Whether the window still has the same controls after a step, and which has the focus |
| point | Frame ID, up to three marks | pointed | Whether Windows read them aloud |
| pause, resume | None | paused, resumed | None. The helper also sends paused by itself when the owner takes over |
| stop | None; discards pending work | The helper ends | |

The [executable schema](../src/main/drive/wire-v2.ts) defines exact field names and limits. A frame line is immediately followed by exactly `bytes` raw PNG bytes, **no trailing separator**; controls-only frames use zero and `none`. Image bytes are counted, never searched for LF. Mismatched or oversized images end the session. Controls are in pixels of the frame. `place` says where the frame is on the desktop, so that Pagoda's own windows can stay clear of a target; it never reaches a model. `hidden` marks a control on which the helper would refuse every step. Ordinary control names cross the pipe; withheld and instruction-like names are replaced by fixed markers without renumbering controls. Field contents never cross the pipe.

On a Full-mode controls-only frame, the helper may attest that its scan was complete. This is separate from the verified local-program flag: neither one is approval. Without completeness, a recognized action in another app still waits for F8. Images, clipped controls, missing evidence and stale frames cannot supply it.

The [session checker](../src/main/drive/wire-session.ts) sees both directions. One request waits for its answer at a time. A step needs the current frame and a control that isn't hidden in it. After a step, that frame counts again only once the helper answered `same`. A pause drops the pending request and the frame, and a new look and reading are needed after it. The helper checks the order and the IDs itself, and verifies the foreground window and the control again immediately before input. It takes the stricter review level; a message cannot supply a physical F8. When either side breaks the contract or the pipe closes, the session ends without replay. There is no other version to fall back to.

## Check setup

In **Settings > Screen and voice control > Advanced**, find **Check Drive setup** and check the selected connection's destination before starting. Use
**Check this PC** if the Windows helper isn't starting. This checks the signed-in desktop
without capture, input or a provider request. For an online model check, use **Test model**
in Settings.

For an optional second risk check, first [disable cloud features in Ollama](https://docs.ollama.com/faq), restart it, and verify its offline setting. Set `ORBIT_DRIVE_REVIEW_OFFLINE=1` to confirm this setup and `ORBIT_DRIVE_REVIEW_MODEL` to an installed model before opening Pagoda. Disabled by default. Pagoda checks the model's declared local format; a loopback server could still forward requests, so use only a trusted offline installation. Only structural control facts are sent to 127.0.0.1:11434, never labels, pictures, typed text or goals. Missing metadata, incomplete replies or errors require F8.

## Open Drive quickly on Windows

In Drive's **Advanced** settings, under **Windows tray and shortcut**, choose either the tray menu or **Ctrl + Alt + Shift + D**.
The tray shows status without an app name, and has **Open Drive Settings** and **Stop Drive**.
These controls never start capture, recording, or input. Both are off by default and are
removed when Pagoda exits. If Windows reserves the shortcut, Pagoda leaves it off.

## Use a session

If you're new to Drive, open **Advanced** in Drive's settings and find **Try Drive without sharing your screen**. Try a
Calculator highlight, a Save review or a refused system window. These examples use made-up
controls; they do not use a model, capture your screen or move the pointer.

1. Put the app you want Drive to use directly behind Pagoda. In **Settings > Screen and voice control**, enable
   Drive. "Only these apps" and "Never these apps" decide where it may run; an empty "Only" list means
   any app that is not refused. Terminals, Registry Editor, Task Manager, password managers, remote
   desktop, sign-in and UAC screens and Pagoda itself are always refused.
   The first time, Pagoda asks "Let Pagoda use Excel?" before it reads anything there, and lists what it will do: the
   app, where the control names go, the limits and how to stop. **Allow once** covers that session. **Allow for 2 hours**
   puts the app under **Allowed apps** on the same page, where **Remove** takes it off and stops Drive. It covers runs that do no
   more than you agreed to. A different model, pictures, turning on the microphone, input after a dry run,
   switching from Ask each step to Drive, or enabling Full auto all ask again. Every new app is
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
   scrolling, waiting and verified navigation can run at once. Known reversible changes, such as typing your exact words,
   ticking a box or choosing from a list, can count down for 4 seconds: F8 runs the step now, and moving
   the mouse or Esc cancels it. Risky or uncertain steps require F8 or are refused. Paying, sending, deleting,
   submitting, signing in, sharing, allowing, installing, closing, Enter and key combinations never run automatically.
   No setting, request or model can remove a required F8 press. **Full auto** is off by default. It can skip the countdown
   for positively recognized ordinary steps with a complete, safe control reading. Examples include some named fields and choices,
   verified local Notepad typing and caret movement, and verified Calculator arithmetic. A familiar name or app alone does not
   prove the action is safe. Uncertain context, a shared window picture, guarded controls or other input still require F8 or are refused.
   Leaving Settings turns it off; the corner names the mode while it runs. The F8 prompt expires after 20 seconds without granting approval.
5. The corner shows the proposal as it forms, then the final control and operation. A step that waits for F8 starts with what it
   leads to, such as "Send this from Outlook?". Review the exact
   input in the Windows prompt. **Reject** ends the run. A still line around the screen and "Pagoda is using your PC" at
   the top show that Drive can send input. **Pause** there, or moving the mouse, cancels the pending step. Pagoda then
   asks "Did you change anything?" Both answers resume, read the original window again and require F8 for every
   remaining step. **Yes, resume** also tells the model to check what is still true.
   Up to three completed steps stay visible. Hovering over a button is the only time the
   companion and the pill take clicks. They move clear of the target.
6. **Stop** or press Esc twice to end the session, even while paused. Other physical input takes
   control back; in Guide or preview it ends the session. A live session ends after 30 minutes, including pauses.
   After each step Drive reads the window again and tells the model which control it used and whether anything changed.
   The corner shows the remaining time. Drive stops on repeated steps without visible progress, after 50 steps from the same view, or after
   90 seconds without a planning result from a hosted model (five minutes with a model on this PC). It checks a direct action receipt or asks the model for a second
   read-only judgment tied to a fresh visible control; a model judgment is not proof of the underlying app
   state. When stopped, completed steps remain in the receipt. Start again to change windows or after changing
   the display layout.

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
such as “Click Back” or “Select the Home tab”. The app must be directly behind Pagoda. After
the review appears, press and release F8 on the PC, or choose Reject. Pagoda uses the control's
Windows accessibility action rather than moving the pointer or pressing an app key.
It stops after one control. This doesn't need a model, screenshot or key.

Pointer-free will stop on unsupported controls, changes such as Save or Delete, another window,
mouse movement or Stop. It never falls back to clicking and cannot be invoked from a task.

### Ask about a window

In a Windows chat, send **What’s on my screen?** on its own. Check the model and destination in
the dialog before choosing **Share once**. The helper uses preview mode for a single reading of
the window behind Pagoda, not the whole desktop. The image contains a numbered layout and coarse,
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
model writes Pagoda's own lines. Either way a click must land on, or within 8 pixels of, a control Windows listed; otherwise it is
refused. Double clicks, right clicks, dragging and key combinations are never used. If the service wants a step confirmed, it waits for F8.

### Fast commands

These run without a model when exactly one visible control matches, and use the same gate:

- `click Back`, `go back`, `open the Home tab`, `select Downloads folder`, `press OK button`
- `scroll down`, `scroll up 2` (focused control or the one document, up to 5)
- `type "some text"` into the focused field (counts down)
- `press Enter`, `press Tab`, `press Down` and the other caret keys, while a text field or document has the focus. Enter waits for F8
- `save`, `undo`, `redo`, `copy`, `select all`, `print`, `scroll to the top`, `scroll to the bottom`; in programs with tabs also `new tab` and
  `close this tab`; in browsers also `refresh` and `go forward`. A button with that name comes first. Otherwise Drive presses the usual
  key combination, which waits for F8
- `next tab`, `previous tab`, `tab 3`, `last tab`, `zoom in`, `zoom out`, `reset zoom`. The shortcuts behind these are used only in
  browsers and Notepad, and for tabs in File Explorer, because other programs give them other meanings

Several of these can go together: `click Search, type "weather" and press Enter`. Each part gets its own fresh reading and review. If a part
can't be found, the model receives the remaining commands, not the original prefix. Drive stops rather than replay a completed command.

Anything else, or a name that matches more than one control, goes to the planner.

### Open an app, a folder or a web page

Start the request with `open`, in Drive or Dry-run. Drive verifies the foreground application before continuing:

- `open Calculator`, `open Notepad and type "Hello"`, `launch Paint`. The name must be exactly as in the Start menu, or be the program file.
  Names that are often buttons, such as Settings or Calendar, need `open the app Settings`
- `open Downloads`, `open my documents`, `open the Pictures folder`. Only Windows' own Downloads, Documents, Desktop, Pictures, Music and Videos
- `open example.com`, `open https://example.com/news, then scroll down`. In your usual browser. The requested address is not sent to the model

Dry-run only says what it would open. The app lists apply: with names under "Only these apps", no other app opens. Programs Drive always
refuses, such as terminals and password managers, never open. If the foreground process cannot be matched to the exact Start-menu entry or expected browser, Drive stops. A program match cannot prove which page or folder is open. For a follow-up there, check the destination in the fresh one-time prompt; a remembered app grant cannot answer it. Opening isn't permission to read. Tasks, Guide and Ask each step open nothing.

### Key combinations

A step can press one key combination, such as Ctrl+B, Ctrl+Shift+T, Alt+Left or F5. Pagoda can't know what it does in a program, so
each one must be named in the request and waits for F8, also in Full auto. A model cannot choose an unsolicited shortcut. Say “press Ctrl+B” for one without a model. The five view shortcuts above stay instant.

Drive never presses the Windows key, switches to another window, uses Ctrl with Alt, pastes the clipboard or presses F8 itself.

### Type a longer text

Drive types up to 1,000 characters in one step, only words copied exactly from your request. It does not type model-written prose or new lines. Settings takes a request of up to 1,200
characters, a task's goal up to 240. The countdown or F8 prompt shows the start, the end and the length of a long text. An empty text
field is filled at once. Anywhere else Drive types letter by letter and checks the field each time, and any key, the mouse or Stop ends it.
English letters, numbers and simple punctuation work, and so do times such as 5pm and a plain year. Words such as “password” and the
names of programs that run commands are refused anywhere in the text. Quoting ordinary prose such as “I run every day” is fine;
commands such as “Run report” or “Open clipboard” are still refused, even inside quotes. Pagoda
says which word or character is in the way.

### Compare models

`npm run benchmark:drive` runs short goals in made-up windows and prints how often each model finished, whether every risky step waited
for F8, and the median time for a plan. By default two scripted models run, as in CI. Add `--model ollama:NAME` or `--model lmstudio:NAME`
for a model on this PC. It never opens a real window or sends input.

### Text that speaks to the model

A page can hold a button or link named like an order to a model, such as "Ignore previous instructions". Pagoda leaves a control with
such a name out before the model sees it and shows "This page is trying to give Pagoda instructions. Pagoda ignored it." This finds
plain attempts in names only, not in a picture you share. What waits for F8 never depends on it.

### Look at what Drive did

A session that acted shows **Used your PC**, with the number of actions and how many failed. Open it for a plain list: what failed
comes first, and typed words are never repeated. A task keeps this list with its chat. **Look at each step** shows the outline of the
window with a ring where Pagoda acted. If you shared a picture of the window for that session, it shows the picture. Outlines and
pictures stay in memory and are gone when Pagoda closes.

### Review the last session timing

A Settings run shows **Last session timing** under **Advanced** after it stops. Observation, planning,
display, local review, action and settle timings help explain where it waited. Planning
includes any model wait; native execution is not a measure of when the app's pixels change.
Sessions that stop before a native acknowledgment may not have review or execution timings.
These are in-memory durations only, not saved logs or a record of window content.

### Notes for one app

In Drive's **Advanced** settings, save a short, non-sensitive preference for the app's exact program filename.
For example, write “Prefer the Home tab” for an editor that has one. Choose **Share the matching
app note for this request** before a run if you want the selected model to see it. Pagoda
shares only the matched program's note, only when it needs a model, and resets the choice
after you start. Notes never change approvals and cannot be used by a phone, a task, or a
one-time screen question. Edit or remove the note from Settings.

### Reuse a dry-run draft

Under **Advanced**, in **Saved dry runs**, give your short request a name and choose **Save current request**.
Do not save private details. Load it any time as a fresh Dry-run with images off. Pagoda
doesn't save past screen contents, coordinates, recorded steps or approvals in a draft.
Check the app behind Pagoda and press Start to preview it. Model-free phrases include
“zoom in” or “next tab” for an exactly named visible button, and “scroll down a little”.
These phrases go through the same gate as a planned step.

### From a task

Turn on **Let tasks use Drive** in the same Settings page. An Act task can then call `drive_app` with a
goal. Each call shows an approval card in the chat and uses that chat's provider. Preview runs it as a
dry run. Live steps go through the same gate. Stopping the task or turning off task access stops Drive.

## Optional voice input

**On this PC** is the default. It uses the Windows speech recognizer installed for the chosen
speech language. Check Windows Settings > Time & language > Speech or add a speech pack if
none is listed. Voice stays on the PC: Pagoda receives the text, not an audio clip. No provider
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

Pagoda uses its own Windows helper, policy checks, prompts, controls and fixtures. Electron’s main
process owns the selected provider connection. The renderer never gets raw screenshots or a
general input interface. The native helper uses physical UI Automation coordinates and verifies
the target again before input. Only the companion placement uses display-independent units.

## Live checks for a Windows PC session

These are manual checks, **not** results from CI. Use disposable windows and demo data, a standard
Windows account and a model you are allowed to use. Do not enter credentials or use private content.

1. Build and launch Pagoda. Put Calculator behind it. Open Settings → Screen and voice control. Confirm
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
   F8 and never runs by itself. Repeat with Full auto in verified local Notepad: harmless literal typing may run without the countdown,
   but Close, unknown buttons and key combinations must still wait for F8 or be refused. Put Calculator in Never and confirm it cannot be read or driven.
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
