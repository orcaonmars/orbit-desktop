# Handoff

## Waiting on owner

- Upload `docs/social-preview.png` under **Settings → General → Social preview** on GitHub.
- Run one live goal with Gemini CLI: sign in with `gemini` first, then **Task fleet → New task → Gemini CLI** on a throwaway project. Check a request, Stop, and **Keep as branch**.
- Read and accept Anthropic's Commercial Terms before a release that offers **Claude Code (your install)** or **Claude Code (your API key)**: https://code.claude.com/docs/en/legal-and-compliance. If you don't, remove both entries from `knownAgents` in `src/main/fleet/agents.ts` first.
- Run one live goal with **Claude Code (your install)**: sign in with `claude` first, then try a command, an edit, a yes from the phone, and Stop.
- After pictures are merged: make one picture with an OpenAI key and one with a Google key (a few cents), and compare the shown price with the bill.

- Set a budget for the reviewer benchmark here, in US dollars, and name the models. Then `node scripts/review-benchmark.mjs` can run ([how](docs/REVIEW-BENCHMARK.md)). Nothing has been sent yet.
- Try chat sync on a real phone and PC: turn it on in both, tick one chat, write on each side, then write on both with Wi-Fi off.

## Reviewer benchmark

`fleet/lead-review.ts` holds the reviewer's instructions, and `test/review-benchmark/` sends the same ones about 12 cases. A changed prompt or case gives a new case set number,
and the table refuses older results. Run it only with a budget from the list above.

## Chat sync

`bridge/chats.ts` decides what a phone may read and how its version joins the PC's chat tree; `docs/PROTOCOL.md` has the rules and `phoneSync` on a
chat is the owner's choice. The Phone page holds the list because the first window has no room left. `test/fixtures/chat-sync-v1.json` is read
by the tests of both apps: change it in both or not at all.

## Pictures

`src/pictures.ts` holds the image models, their published prices and token counts (read on 2026-12-23): update them there. `picture-maker.ts` sends one
request and never repeats it, and `picture-chat.ts` accepts only the price that was on screen. Both turns are `displayOnly`, which keeps them away from
chat models. The code loads on demand because the first window is 291 bytes under its size limit. No real account has been used yet.

## Profiles

`src/main/profiles.ts` gives each profile a whole data folder under `profiles/`, and `index.ts` points `userData` at the chosen one before
anything reads it. Always use `app.getPath('userData')`, never a path kept from elsewhere. Switching restarts Orbit.

## Crash reports

`crash-report.ts` writes the error type and code locations to `crash-report.txt` in the profile, never the error message, and offers it at
the next start. A start counts as "after a crash" without a report only when a dump exists and `orbit.log` doesn't end in
`desktop-closed`. Windows opens addresses up to 2,081 characters, so a long report is cut in the link but not in **Copy diagnostics**.

## Fleet and continuity

### Agent programs

A Fleet task can run a program that speaks the Agent Client Protocol. `src/main/fleet/acp.ts` is Orbit's own client and ends the process tree,
`agent-request.ts` judges each permission request, `agent-run.ts` runs one session and `agents.ts` finds programs without starting them.
The task's provider is `agent`, so no key or model ever stands in for it, and older versions of Orbit skip it.
Agents are ordinary tasks only. Lead workers, plans, schedules and phones can't start one. The Android app needs `fleet.decide` (docs/PROTOCOL.md) to answer.
Tests use the fake agent in `test/fixtures/acp-agent.mjs`: `npm test -- test/fleet-agents.test.ts test/fleet-agent-requests.test.ts test/fleet-agent-review.test.ts`.

`claude.ts` runs the owner's own `claude` with its documented flags (`claudeArgs`). `prompt-server.ts` is a server on 127.0.0.1 for one run with a random token, through which `claude` asks for permission; `permissionGate` in `agent-run.ts` then treats the request like any other.
Orbit never opens the settings or sign-in files of `claude`. The adapter entry is an ACP agent that gets one Anthropic key from Keys in its environment. Tests: `npm test -- test/fleet-claude.test.ts`.

`codex.ts` runs the owner's own `codex` through its App Server and the same gate. Chats, and tasks with the ChatGPT provider, stay on `codex exec`, because the App Server has no way to leave out the owner's own Codex settings.

`ssh.ts` gives a Fleet task a folder on a server through the owner's own `ssh`. A `task.server` never has a `workspace`, so local file code can't touch it, and every edit and command there is reviewed.
CI runs `test/fleet-ssh.test.ts` against a real sshd on Linux and macOS (`ORBIT_TEST_SSHD=1`). On Windows it uses the stand-in `test/fixtures/ssh.mjs`.
Tests: `npm test -- test/fleet-codex.test.ts`. The stand-in in `test/fixtures/codex-cli.mjs` has the message shapes of codex-cli 0.180.0. When Codex changes, compare them again with `codex app-server generate-ts`.

### What a run can touch

`src/main/fleet/run-access.ts` builds the panel shown before a run starts or continues, from the rules that enforce it.
Change a Fleet limit and `test/fleet-run-access.test.ts` compares the panel with real tasks, commands and lead workers.

### Plan a goal

**Task fleet → Plan a goal** drafts a local outline for a project. Adjust the suggested
paths, task names, dependencies and limits. **Preview plan** groups independent tasks
and totals their budgets. **Copy plan** omits the selected folder. Closing Fleet clears
the draft. Drafting does not read the project, call a model or start a task.

**Draft with a local model** asks a model loaded in LM Studio on this PC to write the tasks.
It sends the goal and the committed folder names, three levels deep, with no hidden or build
folders and no file names or contents. The reply must be strict JSON with 2 to 6 tasks, folders
from that list and dependencies on earlier tasks only. Anything else is refused, not repaired.
The draft lands in the same editor, so the owner still edits, previews, checks and starts it.
`test/fleet-goal-planner.test.ts` covers this.

**List local models** uses LM Studio on loopback. **Check project** binds a two-minute,
single-use review to the chosen Git root, commit, folder scopes, available slots and
loaded model. Only **Start plan** runs tasks. Use trusted local projects with ordinary
committed text. Each task gets a detached worktree populated only with its scoped
text files. Edits wait for PC review and stay in the copies. There is no shell,
web access, automatic commit or push. Existing phone controls apply only to tasks in
an already shared project. Stopping a task ends its plan. Task cards are session-only;
after an interruption, inspect the copies in Fleet or with Git's worktree list.
No plan restarts automatically.

Check the isolated renderer at 200% with Windows continuity; it changes models
and refreshes a preview without starting anything. The Fleet goal tests use a
throwaway project and stubbed requests for actual task starts and Stop.

### Review a plan in Tasks

Open each task in the latest plan to read its report. The edit list comes from
successful PC approvals, not the model's text. **Review edit** shows the approved
before and after in that copy, not a live comparison or a way to apply it.
For large edits or interrupted work, inspect the copies directly. Removing a task,
starting another plan or quitting clears the corresponding session previews.
Reports never start work, merge a file or grant the phone new access.

**Combine into a goal branch** appears under the results once a plan stops. It reads each
finished copy's changes from Git status and refuses changes outside the task's folder, links,
non-regular files and files over 4 MB. A task that didn't finish is left out, and so is any task
that waits for one that was left out. A task that touches a file an earlier task changed is
flagged as a conflict and left out whole. Passing tasks are committed in plan order onto a new
`orbit/goal-<id>` branch from the plan's commit. Only Git plumbing runs, with a private index
file: no checkout, hook, merge driver or push. The owner's branch, index and files don't change.
Commits use the project's local Git name and email, or "Orbit Fleet" when it has none.
A branch with the same name stops the step. Copy roots are kept for the session only, so an
interrupted plan can't be combined. `test/fleet-goal-merge.test.ts` uses real worktrees.

### Fleet lead

**Task fleet → Fleet lead** takes one goal. The lead model drafts 2 to 6 tasks, the owner approves
that exact plan, and workers run it in their own copies of the commit it was reviewed against. The
lead reviews each result and Orbit commits accepted work to `orbit/lead-<id>`. The owner's
branch, index and files don't change. **Review changes** shows the diff, and **Apply to my branch**
opens a system prompt on the PC. That review works once and expires after five minutes. **Undo** takes
applied work out again with a new commit, after the same two steps (`src/main/fleet/lead-undo.ts`).
The review and the prompt name applied files that later commits changed too.
A goal can start from a GitHub issue, and **Prepare a pull request** publishes the finished branch, after the same
two steps (`github.ts` runs the owner's `gh`, `lead-pull.ts` reviews and pushes). Tests use a fake `gh` and a local Git server.
A goal can span up to four projects (`lead-set.ts`). Each has its own run, and only the one on view (`#run`) can work. Finished ones wait in `#parked`,
`show()` swaps them, and the cap of the run on view holds what is left for all. `test/fleet-lead-projects.test.ts` covers it.
A project's setup commands, variables and services for separate copies are in `environment.ts` and `environments.json`. They are never read
from the repository, and lead checks don't use them.

- A failed worker starts again in a fresh copy. When it keeps failing, its task and the ones waiting
  for it are left out, and finished work is kept.
- When two or more tasks changed files, one request inside the cap reviews all changes together (`#judgeWhole` in `lead-engine.ts`).
  It only advises. It is saved before it is sent, so it is never sent twice. Problems keep the final approval on the PC.
- When two workers edit the same file, the first accepted result stays and the other task is
  redone on top of it.
- A result with a link that leads outside the copy is refused and names the link. Links inside the copy keep working.
  `src/main/links.ts` holds these checks and how Orbit deletes a copy. `test/fleet-links.test.ts` covers them.
- After a restart the run is marked interrupted. **Continue** checks the branch and starts from the
  accepted work. With Full autonomy on, it continues by itself.
- Workers read and edit files in their task's folder. They have no shell, web access or push.
  Sensitive files, such as package settings, wait for the owner.
- The cap covers planning, workers and reviews. `src/main/fleet/reply-limit.ts` works out the most a reply can cost; that is
  held before it is sent, for capped tasks too (`test/fleet-spend-guard.test.ts`, and `test/fleet-key-guard.test.ts` for keys and commands).
  Models without a known price, custom endpoints and Codex are refused or end the run. LM Studio and Ollama cost nothing.

**Settings → Full autonomy** is off by default and needs its red warning confirmed. The lead then
approves its own plans, sensitive edits and questions. The cap, the separate branch and the project
folder still limit it, and applying the result still needs the PC prompt. A badge shows while it is
on, and the decision log lists who decided what.

`src/main/fleet/lead-engine.ts` owns the run and `lead-git.ts` the branch. The earlier
`lead-reducer`, `lead-coordinator` and `lead-projection` aren't part of it. The native proof build in CI
(`lead-native-host.ts`) and the phone timeline fixture still use them, so they stay.
Tests: `test/fleet-lead-engine.test.ts`, `test/fleet-lead-service.test.ts`,
`test/fleet-lead-panel.test.tsx` and `test/bridge-fleet-lead.test.ts`. They use fake models; no hosted
model or physical phone has been used yet.

### A provider that stops responding

Stopping a task or detecting a stall releases its Fleet slot even if a provider
doesn't acknowledge cancellation. Late replies and progress are ignored. Once
an action has started, Orbit still waits for real cleanup before releasing it.

### Answer a terminal task

`--task` can take `--interactive` for one explicit answer per question in a
connected terminal. Typeahead between questions is discarded. Check a real
Windows console and redirected input. Without
a terminal, with empty input or on any approval, expect exit code 2. Providing a
value for `--auto` or `--interactive` is refused.

### One start per schedule

Run now and the timer share a single start. Orbit saves the run id before
opening the folder. After an interruption, check Run history: an existing task
keeps its place and an uncertain start is marked failed instead of replayed.
Unfinished tasks still block later runs after twenty skipped entries.

### Start in a shared folder

A paired phone can opt in to a named, previously shared folder with
[`fleet.startShared`](docs/PROTOCOL.md#starting-fleet-in-a-shared-folder).
Older shares must be removed and added again to record the disk identity.
On a PC, confirm that turning Fleet access off or unsharing during a start
prevents it, and that changes still wait for review on the PC.

### Review files from a paired phone

The [paired file contract](docs/PROTOCOL.md#reviewing-shared-files) uses
the existing Desktop connection. The owner must keep Orbit in front and
approve each folder listing and each text preview separately. On Windows,
check that Decline is the default, Cancel closes the prompt, and unsharing
or disconnecting prevents collection. Use a throwaway folder with test notes.
Only the encrypted loopback and dialog fixtures have been exercised here.

### Recover after interruption

Fleet writes a checkpoint before an approved step, automatic edit or automatic
page open. When the outcome is uncertain, inspect the result before Resume.
Automatic file and page permissions fall back to review. A request waiting only
for a provider can still continue from its checkpoint. Test with a disposable
folder: end the app mid-step, reopen, and confirm no pending action repeats.

### Keep tasks independent

A review only starts when a Fleet slot is free. If all slots are busy, the
request stays visible and needs another explicit approval. Removing or finishing
a separate copy waits for that task alone. Passive cards never replace the goal
used for project notes or continuity.

### Answer the question you reviewed

The desktop and paired phones now submit the displayed question revision. Only the
first matching answer continues the task. Another question with identical wording
gets a fresh draft. Pending questions and reviews take priority over completion text.
Check two paired phones, reconnect and answer once; a stale reply must change nothing.
For an older phone or partial preview, answer on the PC. Fleet approvals remain local, except requests from an agent program.
See [the v1 contract](docs/PROTOCOL.md#answering-a-fleet-question).

## Context and tools

### Windows region picker

The standalone **Snip to ask** picker takes no region arguments. It checks the
foreground app against Orbit’s exclusions and the owner’s lists, then waits for
the person to drag a rectangle or mark two corners with Space and the arrow keys.
It uses physical pixels inside one client area on the display under the pointer.
Escape, focus loss, a display change, an overlapping window or a detected protected
field cancels the selection. The helper itself does not register a shortcut or
contact a model. The Windows fixture tests synthetic geometry and pixels only.

**Snip to ask** (Settings > General) uses this picker. It's off by default and only works while
Quick ask is on. The snip shortcut (Alt+Shift+S, Ctrl+Alt+S or Ctrl+Shift+Alt+S) hides Quick
ask and runs the picker. A snip is saved as an image attachment and opens in Quick ask with a
thumbnail and Remove. It's sent only with the next question, as a normal photo in the new chat.
Remove, a new snip or turning the setting off deletes an unsent snip. A taken shortcut turns only
Snip to ask off and says so. If the picker fails, Quick ask shows why. The Drive for Windows app
lists apply. Unit tests cover the options and the attachment. Never press the shortcut on
someone else's PC. Check it on a test machine with a non-sensitive window.

On a real PC, use a non-sensitive test drawing. Check both drag directions and an
Escape cancellation, display scaling at 125%, 150% and 200%, a left-hand monitor,
a pointer on a different display from the active app, the visible notice and
focus returning to the original app. Never select sensitive information. Windows
cannot identify every secret in an image.

### Provider relay decisions

The route policy is off by default. It recognizes two to five distinct saved services,
not a list of accounts on the same host. A short busy retry can precede an offer.
A context rejection needs a larger declared window. Credit, quota and service waits
respect Retry-After. Review binds one exact destination and turn, and expires when
settings change or the turn stops. This policy alone cannot make a provider request.
Check with `npm test -- test/relay-policy.test.ts`.

The text handoff builder only accepts direct saved chats with the ordinary prompt. Light and
Balanced keep four and ten complete exchanges plus local excerpts; Full never silently shortens
text. Counts are estimates. Private context and files do not qualify. Only an opted-in, explicit
server rejection can carry a typed reason. Dropped sockets, broken error bodies, thought or tool
fragments and Stop cannot. Test with `npm test -- test/relay-carry.test.ts test/relay-transport.test.ts`.
The chat dispatcher requires an explicit local review callback. Each approval applies to
one request on the displayed service. Stop, stale settings, a changed message or refused
review cancels the transfer. The original selection stays in place for the next turn.
Relay turns never restart after silence or a crash. Verify the mock flow with
`npm test -- test/relay-chat.test.ts`.

Open **Settings → Model connection → Advanced → Provider relay** and pick two saved text connections on different
servers. Select the first in a regular chat. A confirmed refusal can offer one text
request to the next service. Compare the destination, instructions and text; Cancel
is focused. Leaving the chat, editing settings or waiting two minutes cancels the
offer. Saving a connection in the order turns relay off. No request is made when
enabling the order. The Windows continuity check uses simulated replies at 200%
in high contrast, verifies one continuation and refuses an unfocused approval.

For an approved photo batch, a confirmed refusal of the **final text request**
can offer the question and numbered notes to another service. Review them for
private details. No files, draft metadata or earlier messages switch providers.
Decline, Stop or an uncertain reply leaves confirmed notes in chat. Test with
`npm test -- test/photo-batches.test.ts test/relay-ui.test.tsx` (synthetic images).

**Prompt caching** is a separate, optional request for the text in the review.
For supported Anthropic destinations, direct or via OpenRouter, enable the
five-minute option in the order. Each matching review mentions the cache,
the possible write fee and the refresh on reuse. The receipt records the request,
not a promised hit. Short inputs can miss. Other services can already cache
prompts automatically. See `npm test -- test/relay-cache.test.tsx`.

### Sharing files

Photo stacks prepare up to 500 photos locally, one at a time, within a 200 MB draft photo budget.
The range and ring show **local preparation**, not model activity. Expand the stack to inspect or
remove photos by number. Ordinary Send requires explicit confirmation and at most ten files with
12 MB of resized images per message. Keeping just the first photos edits the draft, never the
originals. The Windows fixture stages 214 synthetic receipts, checks the 37th and sends nothing.
In a short window at 200%, the photo list scrolls before the sharing notice or destination
disclosure is squeezed. The offline fixture checks both notices with the list open, with keyboard
focus on its last photo and again after narrowing the selection to ten.

Add or paste a photo, open its preview to check the normalized dimensions, then confirm the files,
model and host above the composer. Send shares those files for up to six user turns, not with a
different endpoint, fallback model or web search. Earlier chats without a matching confirmation
need fresh attachments. The 12 MB batch limit applies after resizing; newer photos take priority.
On Windows, check paste, drag and drop, a temporary chat and switching models before Send.

A confirmed chat message numbers its photos for that connection and model. An answer's
**photo 37** opens only a local image actually included with that reply. Old, ambiguous,
unavailable or differently scoped references cannot launch a file or remote link. The offline
Windows check sends four separately approved groups of ten to a loopback fixture, then opens
receipt 37 without another request. This is not automatic batch sending.

### Large photo reviews

In desktop Chat, select a [supported direct vision model](docs/PHOTO-BATCHES.md), add 11–500
photos and a short question, then choose **Review batches**. Verify the destination, request count,
group boundaries and billing notice. Cancel returns to the draft. Only **Send all N requests** starts
the run. Unlike local preparation, the reading ring advances on confirmed notes. The final request
contains the question and numbered notes, not photos or earlier turns. Stop keeps confirmed notes;
reopening or retrying a reply never repeats a batch. This isolated exchange does not become chat context.

`npm run test:continuity` covers 200 synthetic receipts, 20 reads, one text request, opening photo 37,
stopping a later run after ten confirmed notes, and reopening with no replay. At 200% with high
contrast, the latest answer or stop receipt starts in view when following. The fake transport runs
inside the test driver only. No live account is required.

### Screenshot results

`src/screenshot-results.ts` defines the receipt, chat timeline and note formats. Only a completed
reply bound to its own approved, numbered photo set qualifies. A malformed row leaves the whole
answer unstructured. The formatter produces inert text or quoted UTF-8 CSV, not a send or file write.
Run `npm test -- test/screenshot-results.test.ts` for direct and 200-photo fixtures.

### README fare demo

`npm run build && npm run pictures` draws the README, setup, site, banner and social preview pictures again from the real app, with
the made-up data in `test/ui-flows/pictures-host.cjs` and a fixed clock. Add `-- --check` to compare only. Another PC can draw
text slightly differently, so update them all from one PC. Look at each new picture before you commit it.

The [ten-second walkthrough](docs/brand/photo-fares.gif) uses 200 fictional train fares and a simulated reply.
`npm run build && npm run pictures:fares` draws it again from the built app and needs ffmpeg on the PATH. It drops 200 pictures,
reviews the batches, shows the progress and the answer, then opens **photo 37**. Nothing is read or sent.
Keep the [still image](docs/brand/photo-fares.png) for reduced motion.

### Desktop landing page

The [project page](https://orcaonmars.github.io/orbit-desktop/) is live, built by GitHub Pages from `main`, `/docs`. This repository is the
front door for both apps: the page and both READMEs lead with Fleet and phone control and link the Android repository. The static page
uses relative assets and real app captures only: no video, glow or gradients, and one Tide
button (the download). The README keeps the fare GIF. Keep Geist and its license in `docs/site/fonts` identical to
`public/fonts`; the page uses no other typeface. Run `npm test -- test/desktop-pages.test.ts`.
When a stable build is published, switch the primary download to the release.
See [contributor checks](CONTRIBUTING.md) and the [FAQ](docs/FAQ.md).

### Desktop downloads

Keep [English](README.md) and [简体中文](README.zh-CN.md) in sync. Both use the same demo files.
The Download link follows the latest release. Keep the signed-in Windows package route for builds
from `main` and the direct model requirement for the photo demo.

### Web search

Turn on **Search the web** in Chat or Task controls. Each direct question goes to the selected
provider on its own, without earlier turns, project notes, uploads, tools or automatic retries.
The answer stays out of task context. Expand **Cited pages** to copy an address. Search results
without citations are labeled separately. No sources means a live lookup is unconfirmed.
Verify Stop and a provider that returns no pages with disposable questions only.

### Usage by reply

A reply has one cost line; hover or focus opens its details (`ReplyCost` in `src/ui/chat-usage.tsx`). Expand **This chat** at the end for the current branch. Change branches and reopen
a saved chat to check the totals. Only completed replies with a usage receipt are tracked.
Provider credits and standard token cost estimates stay separate. See [Usage](docs/USAGE.md)
for coverage and pricing assumptions.

## Sessions and review

### Read an exported conversation file

Open **Library → Chat backups → Import ChatGPT history** and choose one
[extracted conversation JSON](https://help.openai.com/en/articles/9106926) file, including numbered
files. A local worker reads the selection. Review the counts and latest date before importing.
Cancel, Escape, closing the review or letting it expire makes no change. After saving, open the
latest chat or find archived chats in Settings. Imported turns are plain text, excluded from
model requests, retry, comparison and Canvas. They do not start a task or contact any provider.
Only visible text on the selected branch is kept. A missing branch pointer requires one
unbroken path. Hidden messages, instructions, tools and files stay out. Repeated chats
keep their local edits. Run `npm test -- test/history-import.test.ts` with synthetic data.
Limits per file: 128 MB, 5,000 chats, 50,000 saved turns and 10 million text characters.
Each record is limited to 16 MB, 10,000 nodes and two million characters of conversation.
Run `npm run test:continuity` after building on Windows: the offline fixture cancels and saves
at 200% with high contrast, renames a chat and reopens the same file in a different order.

### Diagrams in Canvas

A `mermaid` block opens drawn in the Canvas sandbox. `src/diagram/render.ts` is the page's only script, `src/main/diagram-page.ts` sets its policy, and nothing loads before a diagram opens.
Run `npm test -- test/diagram.test.tsx`; `npm run test:ui-flows` draws math and a flowchart in both themes and checks hostile text and network use. Reread both when changing the pinned Mermaid version.

### Choose changes in a review

In a desktop file or restore review, expand **Choose changes**. Uncheck edits to leave
them out of both previews. The approval button shows the selected count. A new or removed
file is one decision. Very large or slow diffs stay whole. Ordinary review, workspace checks
and checkpoints still run. Only the selected edits enter the undo history.

### Slash commands

The command list belongs to the current chat and folder. Orbit checks a command again
when you send it. If it changed or the check fails, the draft stays in the composer.
A pasted command works even if you never opened the list.

### Project notes

Folder tasks read notes from the project root down to the selected folder, then along
the paths you mention and the last few approved file steps. A standalone folder does not
inherit unrelated parent notes. A nested note's path patterns start in its own folder.
Use **Task controls** to switch off individual notes. They supply context, not permission
to act. Changing or removing a note takes effect on the next turn.

### File checkpoints

Each approved edit saves a versioned receipt before changing files. Undo prepares a review,
not a write. It checks the task, folder, step, file history and current text. Older receipts
still work. Choose a more recent checkpoint for long histories: one review covers up to
128 steps and 128 files, 8 MiB per receipt and 32 MiB of checkpoint input. Undo itself
saves a checkpoint, so reviewing the latest restore can bring the changes back.

### Resume and branch

- `/resume` opens recent saved chats and tasks. Add search words or `archived:` to narrow the list.
- `/branch` copies just the visible conversation. Add a title after the command. A folder task
  starts back in Plan in the same folder, without transferring approvals, hooks or queued work.
  `/fork` still copies all versions of a saved chat.
  Files stay visible in a copy. Attach and confirm them again to share them in that chat.
  Deleting either copy keeps files that another chat or project still uses.
- `/undo` opens a review of the most recent file change. It never writes by itself.
- `/instructions` opens project controls. Custom commands with these names keep working.

The Windows continuity check also opens an isolated sample task, previews two changes,
undoes just one, undoes that restore, branches into Plan and returns to the original.
None of those steps sends a message to the model.

## Task engine

### Planning stays read-only

Plan can inspect workspace files, update its checklist and gather delegated advice, but it never launches project hooks. Approving a plan checks that its latest reply, folder, controls and model connection are still current when Act starts. Start sends the plan's revision (the id of its last reply) from the desktop and from phones that know it, so a plan that changed after it was shown is refused instead of started; older phones without it start the current plan. Previously staged steps still have to pass the current mode and permission checks.

### Delegated reader limits

Delegated work asks by default, so a request is reviewed before it reaches the provider; choose Allow in Task controls to skip that. An approval runs only while the task keeps the folder, mode and connection it was requested in, and never after delegation is set to Deny. Reviewers can use only the task's allowed list, read and search operations. The runtime pairs requests with their results, caps read context, and discards late output after Stop. At most four reviewer calls run across the app at once.

### Requests for other lanes

- Updates: guard **Restart to update** for an active Fleet plan, including preparation
  and waits for PC review. The current `restartToUpdate` Fleet predicate checks only
  running or queued tasks. A local predicate check returned false both before the
  first card and with a sole `needs-attention` approval, despite the plan still
  running. Add mocked restart coverage for these states and completion. No live
  installer or update was run for this check.

- For larger photo sends, first design a provider-specific size and count contract, cost review,
  cancellation and retry boundaries. Do not split or dispatch a selection automatically.
- Android phone steering: offer the optional Fleet page address only when the handshake advertises `fleetReadPage`. Show the PC review as waiting, never as a question the phone can approve. See [the public-page request](docs/PROTOCOL.md#proposing-a-public-page).
- Shared task entrypoint: show the live states of an opt-in two-reviewer batch (no batch exists yet). Hook programs now run in the Windows task write scope and stop when hook trust is revoked mid-run; review receipts for hook dispatch are still open. Keep browser and desktop-input approvals unchanged.

## Drive for Windows

Drive reads the window behind Orbit through UI Automation and acts on it with gated mouse and keyboard
input. The first five stages (#90 to #94) built the helper, planner, hands, modes and push-to-talk for
Calculator, Notepad and Paint. The next three made it part of Orbit:

- **#96 Any app the lists allow.** Settings > Drive for Windows has "Only these apps" and "Never these
  apps" lists. Terminals, Registry Editor, Task Manager, password managers, remote desktop, sign-in and
  UAC screens and Orbit itself are always refused. The helper names the app from its process (UWP apps
  through ApplicationFrameHost), shares up to 150 controls by kind and short name, and hides names that
  look private. Risky words (send, delete, pay, sign in, save, close and more) always ask, in both the
  TypeScript gate and the C# helper. Mocked trees for Chrome, File Explorer, Word and Settings are in
  `test/drive-apps.test.ts`.
- **#97 Drive from a task.** With "Let tasks use Drive" on (off by default), an Act task can call the
  `drive_app` tool. It always shows an approval card, uses the chat's provider and key, and stopping the
  task stops Drive. Preview keeps it a dry run.
- **#98 Companion and fast commands.** A small always-on-top Orbit window shows the app, what Drive is
  doing, the step the model is writing as it streams, the step about to run and a Stop button. It never
  takes focus, is left out of screen captures and lets clicks through except over its controls. Requests like
  "click Back", "open the Home tab", "scroll down 2" or `type "budget"` skip the model when exactly one
  visible control matches, and still pass the same gate and confirmations.

Dry-run stays the default. Each start lasts up to two minutes or 12 steps. Any real mouse or key input
pauses Drive, Esc twice stops it and F8 allows one asked step.

**#112 Guide:** In Settings, choose Guide and name one control. The read-only helper marks it with
a click-through outline and caption for up to eight seconds. Moving the pointer dismisses it.
No control is clicked, and tasks cannot request this mode. Guide can now show up to three numbered
boxes, rings or arrows with an ordered companion list. It plans marks separately from input,
checks all target identities again and clears all marks on Esc, pointer movement or eight seconds.
Optionally read the names aloud on the PC. Check that the default is silent, the installed
voice reads the marks in order and that dismissal stops the narration.

**#115 Companion:** Pause or move the mouse to cancel the current reading, plan or F8 prompt.
Resume is separate from Pause, stays with the same window and reads it again. Every step
after Resume asks for F8. The last three completed steps stay visible. Stop and the original
two-minute limit keep working while paused. Previews and Guide dismiss on takeover.

**#118 Multiple displays:** Window inspection, Guide and pointer input use physical coordinates.
Only the companion converts a target to display-independent units to move clear. A change
in monitor bounds ends the current run. The Windows fixture covers 125%, 150% and 200%,
a negative origin, a seam, gaps and a window spanning two displays.

**#121 Review a step:** The corner shows the action and control as the request streams, without
typed text or raw replies. Reject ends the run, including after moving the pointer pauses it.
Every planned step, including a scroll or wait, needs a fresh F8. Only an exact, direct,
low-risk navigation request from Settings can proceed without that key.

**#124 Ask about the screen:** In Windows Chat, send “What’s on my screen?” on its own. Confirm
the selected model and host in the one-time dialog. Orbit reads the window behind it in
preview mode and closes the helper before sending the masked screenshot and short UI
Automation labels. No saved image, task planner, action, search or automatic retry.

**#126 Drive boundaries:** Each observation now starts with just the foreground app identity.
The parent checks its lists before requesting any controls or masked pixels, then checks
again on receipt and before input. Policy changes stop active work. Private editor names
cannot become generic typing targets. Disabling task access cancels a pending task review.

**Pointer-free:** A local Settings-only mode confirms one visible navigation button or tab in
a verified foreground window, then uses its Windows accessibility action without moving the
pointer. No model, screenshot or fallback input. F8 is required for every start.

**Check Drive setup** shows the selected connection destination and can check the normal,
unlocked Windows desktop without capturing it. It does not contact the provider.

### Live checks for a Windows PC session

**Try Drive without sharing your screen**, under Advanced in Drive's settings, uses three demo fixtures and the action
gate without a model, screen capture, audio or input. It also works without a saved connection.

CI uses mock screen, UI Automation, input and provider fixtures. **Physical Windows checks are
still required**; see [the full procedure](docs/DRIVE.md#live-checks-for-a-windows-pc-session).
Use a standard account, disposable windows and demo data only.

1. Build and launch. Confirm Drive starts off, Dry-run is selected and “Click plus” sends no input.
2. Guide: verify one Calculator highlight and a numbered set of two or three marks, linked to
   the companion list. Check Esc, pointer dismissal and eight-second expiry. No input is sent.
3. Ask: move during review. Pause/Resume must discard the old step and require fresh F8. Test
   Stop and Esc twice while paused, plus the two-minute and 12-step ceilings.
4. Pointer-free: confirm one Calculator button using F8, and verify the pointer stays put.
   Reject and try a risky control. In Drive, check the streamed proposal and the last three completed steps,
   click-through outside buttons and companion movement away from the target.
5. Two displays: test 125%, 150% and 200%, negative origins and a spanning window. Check both
   the outline and a harmless approved click. Changing the layout must invalidate stale input.
6. Confirm typing and Save require F8. Reject Save. Verify a Never-listed demo app and a built-in
   blocked app are refused without sharing screen data.
7. Ask “What’s on my screen?” in Chat. Test cancel, a one-time masked reading and Stop.
   Expect a text answer only, no clicks and no saved screenshot.
8. Verify a task cannot start without local approval and that Stop or disabling access cancels review.
9. Test local voice review in two installed Windows speech languages, then discard and use the
   text. Only the separately selected provider mode may share a reviewed clip. A transcript cannot
   start a session.

The optional Windows tray and Ctrl + Alt + Shift + D open Drive Settings only. The tray can
stop a run. Verify both are opt-in, focus the Drive heading, do not start capture and disappear
when Orbit exits. Test an occupied shortcut without taking it from another app.

The last Drive Settings run exposes aggregate, in-memory phase timings. Planning includes
provider wait; native action time is not a visual result metric. These timings are not logged
and include no control names, prompt or screen data.

App notes are local opt-in preferences. Test a note with its exact program filename and then
with a different window or connection; the other window or new destination should not receive it.
No note can change Drive policy or task approvals.

Saved dry runs store only a request the owner chose to save. Loading a draft resets to
Dry-run without images or past approval. Check that it does nothing until Start. Short
exact navigation phrases do not add new automatic approval paths.

### Freefall parity

[The feature inventory](docs/DRIVE.md#freefall-parity) pins the upstream revision and separates
the Windows equivalents and the boundaries we do not copy. Drive stays foreground-bound,
starts in Dry-run and requires affirmative local approval for risky and planned input.

Where Orbit Desktop stands after the December 2026 integration work. Nothing has been tagged or released, and the installer is available as a verified Windows package workflow artifact. Each change below was its own pull request, merged with a normal merge once the `check` workflow passed.

## Merged

### Observatory desktop interface

- [Design guide](docs/DESIGN.md): the shared type, spacing, shape and signal tokens live in
  `src/ui/theme.css`. Titles are Geist 600; Geist is the only interface typeface and ships with its license in `public/fonts`.
  `test/observatory.test.tsx` and the build fail if a serif comes back into the app.
  New installs start with the Tide accent (`defaultAccent` in `src/shared.ts`, base colors in `theme.css`). A saved accent,
  Sun included, is never changed (`test/default-accent.test.ts`). Warnings use `--warning`, not the accent.
  Empty chats use a local clock and a ringed planet, including projects and temporary chats.
  Check the 05:00, 12:00, 18:00 and 23:00 greeting boundaries; a temporary chat omits the
  profile name. Keep the planet visible at 200% zoom. Fleet is next to New chat and the
  canvas shortcut appears when there is content to open. Check the compact and zoomed demo views
  when changing the shell.

- The main window uses Mica on Windows 11 22H2+ (build 22621+). Older builds, contrast themes,
  reduced transparency, fixture captures and floating navigation use solid surfaces. On a real PC,
  toggle contrast and transparency with Orbit open, then check light and dark themes, title buttons,
  dragging, restore and 200% zoom. Only the title bar and docked sidebar should show the backdrop.
- Fleet puts questions and reviews first, preserving order within each group. The ring shows
  turns used against the original limit, not percent complete. A dashed ring means the limit
  is unknown. A follow-up can exceed the limit; read the actual count beside the full ring.
  Details opens all six counters. Test Enter/Space, a refresh while answering, a failed poll,
  and Stop at 200% zoom. A stale snapshot keeps the last-update notice. Approvals stay on the PC.
- Library leads with reusable prompts and persona selection. Import and session migration remain
  in named disclosures; plugin review still comes before any install. Phone shows its connection
  check, pairing, and paired devices before optional network and folder access.

### Motion, icon and continuity

Reply formatting loads from local assets on first use. While loading or if unavailable,
Orbit shows selectable text, never active markup. Copy reply keeps the original text.
The offline motion fixture holds the formatter through a streamed reply and checks
copy, focus and paging a 2,000-message chat. Keep the 500 kB script limit unchanged.

Compact navigation keeps keyboard focus inside the sidebar until it closes. Escape
returns to Show sidebar; the wide sidebar remains nonmodal. The Electron continuity
fixture checks this at 200% in forced colors and reduced motion.


Chat sends and first replies enter once, including answers delivered in one piece.
Opening a thread, paging history and later tokens stay still. Sidebar, Canvas and
review panels slide from their own edge. Reduced motion and forced colors skip both
effects. If a reply finishes before the user's row paints, the saved row takes
over its entrance. Changing motion preferences never replays an open panel, and
closing one panel cannot steal focus from the next. Run
`npm test -- test/message-entry.test.ts` for the turn rules and
`npm run test:continuity` for renderer animation events, focus and panel checks.

| PR | What it did |
| --- | --- |
| #19 | Stable streaming Markdown, chat follow mode and calmer motion. |
| #20 | The new Orbit app icon. |
| #21 | Chat reply recovery, chat time budgets and an Electron test that crashes and relaunches the app through each continuity status. |
| #35 | A fleet task's time budget is sent to a paired phone (Orbit Android #35 shows it). |
| #38 | Queued follow-ups survive a close or crash and are sent exactly once after relaunch. |

Task Continuity is complete:

- One switch: Settings > **Keep work going**.
- Plain statuses, with retries for silent replies.
- Fleet tasks and chats resume after a restart.
- Per-task and per-chat time budgets.
- A durable follow-up queue.

`npm run test:continuity` runs the Electron check: ten launches, six status labels, two refusals, and a queued follow-up after a crash.

### Parity with Codex, Claude Code and Cline

`docs/FEATURE-PARITY.md` has the full comparison and the gap list in order of value. Built from that list:

| PR | Gap |
| --- | --- |
| #22 | The December comparison itself. |
| #23 | Changes panel: review and commit a task's uncommitted work. |
| #24 | `/review` for uncommitted changes. |
| #25 | Fleet tasks in a separate git worktree. |
| #26 | Fleet schedules. |
| #27 | Per-chat web search through OpenRouter and OpenAI search models. |
| #28 | Import Claude Code and Codex sessions as chats. |
| #29 | `Orbit --task` runs one fleet task without a window. |
| #30 | OAuth sign-in for remote MCP servers (PKCE, loopback, encrypted tokens). |
| #31 | Add guidance to a running fleet task. |
| #32 | Review a branch's own commits when nothing is uncommitted. |
| #33 | Optional spell-check in text boxes. |
| #34 | `/model <text>` opens the model menu already searched. |
| #41 | Optional Vim keys in the message box. Task controls now load on demand, which keeps the main bundle under the 500 kB check. |
| #44 | The model reads a skill with `use_skill` when its description fits the task. |
| #46 | Web search with Anthropic and Gemini through their own APIs. |
| #48 | Sub-agents can list, read and search the task folder when the task allows reads. |
| #49 | Polish from a screen sweep (spacing of on/off options, aligned key form) and this handoff. |

### From other sessions

#36, #37, #39, #40, #42 and #43 came from parallel sessions on `codex/` branches and were merged by them:

- empty optional tool folders;
- prompting after a folder is chosen;
- PowerShell progress output;
- literal status lines in replies;
- starting Act only from the latest plan;
- retrying a locked history save.

They were not reviewed here. #48 needed one rebase over #42: the shared import line now carries both `currentPlan` and `ToolName`.

Later Codex work, merged once `check` passed:

- #45: a Fleet task continues from its next step after it reaches the turn limit.
- #47: LM Studio streams report token counts.
- #50: plans pause at the automatic continuation limit.
- #51: a final inline status line is read even without a newline.
- #52: resuming a reply doesn't repeat the last phrase.
- #53: resuming keeps the numbered list position.
- #54: Fleet pauses when a provider returns no answer or action. Merged here after review.

### Finishing the Codex handoff

The Codex sessions ran out of usage before finishing, so these were completed here:

| PR | What |
|---|---|
| #55 | Fleet runs tasks on LM Studio and Ollama with no key: no Authorization header, no secret read, the same concurrency limit, and counted in the totals. Codex built it and had a live LM Studio run pass. This PR committed, rebased and merged it. |
| #56 | `search_files` accepts a single file path. Before, it failed with "Choose a workspace folder." |
| #57 | Rejecting a step no longer brings the same approval back. The rejection tells the model not to repeat it, and an identical request before your next message is blocked without asking. |

### Live tests on a hosted provider

The first full live run used OpenRouter with a DeepSeek model (`deepseek/deepseek-v4.1-flash-1214`) and the key saved in Settings. The app ran from the build, with Task Continuity on.

| PR | What |
|---|---|
| #59 | DeepSeek returns several tool calls in one reply, and Orbit stopped with "The provider must return one identified tool call at a time." Orbit now runs the first call and asks again for the next. |
| #60 | Code, paths, commands and keyboard keys no longer turn `=>`, `!=` and `->` into ligatures. |
| #61 | Fleet can use a key saved in Settings (**Use in fleet** in Keys). The pool keeps a link, not a copy, and reads the key each turn. |

What passed:

- **Chat:** answers, Markdown lists and code blocks.
- **Code task:** seven approved steps added a function and six tests; `node --test` passed 7 of 7.
- **Rejecting a step:** the model didn't ask for it again, and it finished after the next approval.
- **Stop and continue:** Stop kept the partial reply. "Continue from where you stopped" picked up from there.
- **Long task with Task Continuity:** 17 approved steps built a small CLI with tests and a README; 13 of 13 tests passed. Orbit was killed partway through a reply. After relaunch it resumed in under 10 seconds and finished the same message.
- **Fleet:** three tasks on the linked key at once:
  - a text task;
  - a task in review mode with three approvals;
  - a task in automatic mode in a separate copy.

  Both coding tasks reached their turn limit and finished after Resume. The copy's work stayed on its own branch, and the owner's folder was unchanged.

Notes from the run:

- One key serves one request at a time, so Fleet tasks sharing a single key take turns.
- A step approved at the turn limit gets one extra turn. Fleet used to show the limit one higher afterwards; #69 keeps the limit as set, and #73 does the same for Resume.
- The windows stayed hidden for the whole run, so nothing was judged by eye. The next pass with a visible window should look at chat, Fleet and the approval cards.

### Polish after the live run

- Settings keeps model choice, destination, test, appearance and text size visible. Each section has
  at most one Advanced disclosure (`src/ui/advanced.tsx`). Safety switches and their warnings stay outside it.
  Failed preference and restore actions are reported on the page where they were requested.

| PR | What |
|---|---|
| #63 | Each tool step is named by what it touched (the file, folder or command) instead of the tool's name. |
| #64 | A note the model writes before a tool step stays next to that step. |
| #65 | The checklist folds away once every item is done. |
| #66 | An empty Fleet offers the key saved in Settings, and confirmations use calm wording. |
| #67 | Turning on phone pairing shows one note instead of several. |
| #68 | `Orbit --task` can use pool keys linked from Settings. |
| #69 | Fleet keeps the turn limit as the owner set it, also after a step approved at the limit. |
| #70 | Dark theme pass: inputs, selects, toggles, scrollbars and disabled buttons match the rest of the app. |
| #71 | `Orbit --task` falls back to the keys saved in Settings when no fleet key fits. The run links them into its own copy of the pool, so the app's pool isn't changed. |

Live checks:

- **Headless on OpenRouter:** `Orbit --task` with `--provider openrouter` and a DeepSeek model, on a profile whose fleet had no keys, ran on the Settings key and exited 0 with the expected answer.
- **Ollama:** not installed on this machine, so it was not run.

- Chat review names the pending action, with optional feedback separate from Reject and Approve. Risky commands still require a second explicit decision, with Escape and return focus on cancellation. Very short chat windows give the review more room without hiding its decisions or the composer.

### December 15

| PR | What |
| --- | --- |
| #73 | Resume keeps `maxTurns` as the owner set it and records the extra turns in `turnGrant`. The phone still reads `maxTurns`. |
| #74 | `Orbit --task --provider lmstudio` or `ollama` runs without a key. Before, it stopped at "No key is ready". |
| #75 | Dark theme pass from offscreen renders: regular-weight Settings fields, themed Appearance menus, themed checkboxes, primary buttons in the Fleet forms, a themed chevron on Add guidance, and a stable scrollbar gutter so Fleet tabs don't shift. |
| #76 | Fleet's final answer comes without "Step:" and "Result:" labels. A headless run that stops before a command names the command and says why. |
| #77 | Bridge request `fleet.steer`: a paired phone adds guidance to a fleet task, with the same gates as the other fleet requests. Orbit Android #48 sends it. |
| #79 | Bridge request `fleet.answer`, and fleet task views carry the waiting `question`. A paired phone answers a task that asked something. Orbit Android #50 sends it. Approvals still stay on the desktop. |
| #80 | Browser control, reading only: the `browse_page` tool opens one public page in a hidden offscreen window with its own empty session, after approval. Off until *Let tasks open public web pages* is on in Settings. Local and private addresses are refused, also after DNS; page text reaches the model marked as untrusted. |
| #81 | Local plugins: a folder with `orbit-plugin.json` adds skills and sub-agents (instructions only, never code). Library > Plugins reviews before install, copies only those files, pins a digest and switches a plugin off if they change. |
| #84 | Browser actions: the page `browse_page` opens stays open for the task, and `browser_action` clicks, types (with optional Enter), scrolls, goes back or closes it. Controls are numbered in each reading, so text-only models can act. Clicks and typing ask first and name the exact control; the step is refused if the page changed. |
| #86 | The built-in reader no longer uses `ConvertFrom-Json`. The first cmdlet made PowerShell search every installed module, about 20 s per inspection on the CI image, and `test/command.test.ts` timed out in five CI runs. It now parses with .NET and turns module auto-loading off: the test went from about 40 s to 0.7 s in CI. |
| #82 | Opt-in Windows sandbox: approved PowerShell commands, in Act and Fleet, run under a write-restricted token that can only write in the task folder and Orbit's sandbox temp folder. |
| #87 | Browser forms: menus (`select` by choice text, choices listed with the control), date fields (typed as YYYY-MM-DD and set as the site's own picker would), site-drawn calendars (days are `calendar day` controls), suggestion lists while typing (`combo box` and `option`), radio buttons and switches, `aria-labelledby` labels, and a `wait` action for text that appears later. After each step Orbit also waits for background requests to finish, up to 5 s. `npm run test:browser` drives a made-up rental site (location search, two kinds of date picker, menu, radio, checkbox, results drawn late, quote page) through the browser in Electron, in CI. |
| #88 | Browser tabs: `browse_page` with `new_tab` opens a page beside the current one, up to 4 per task; `browser_action switch_tab` moves between them and `close` closes the current tab. Each reading lists the open tabs. A link that opens a new window now opens a tab without leaving the current page. A task's tabs share one empty session, cleared when the last tab closes. Up to 4 tasks keep a browser open at once. The Electron browser test covers both kinds of new tab. |
| #89 | Fleet tasks can use the browser. A one-time task has a *Web pages* choice when web pages are on in Settings: off, ask first (each page and each click, typing or choice waits in Approvals), or allow (the task browses without asking; password fields, file pickers and private addresses stay refused). Each task gets its own empty browser, closed when it finishes. Up to 6 tasks keep a browser open at once. Repeating tasks, phone-started tasks and `--task` runs don't browse yet. The Electron browser test runs three Fleet tasks through the made-up rental site at the same time. |

- Menus and dialogs share the Observatory scale and keep Tab inside modal decisions. Model search distinguishes loading, failure and no matches. Task controls leave permissions visible and tuck optional model overrides into a named disclosure.

### Leftover branches

| PR | What |
| --- | --- |
| #95 | The last three commits of `orbit/cloud-round-7`: failed model requests keep their cause (refused connection, certificate, proxy), a reply cut off midway keeps its words and says so, failed canvas copies are reported, dropped folders are detected; fleet tasks, diff headers, settings groups and model choices read better with a screen reader; and 75 provider edge tests. |

`feat/burst-staging` and `orbit/burst-skills` hold nothing that is not already on main.

### Windows x64 package and first release (owner only)

**Actions → Windows package** builds every push to `main`, or choose **Run workflow → main**.
Pull requests that change packaging run the same smoke tests without secrets or uploads. The
workflow has read-only repository access. It cannot tag, draft or publish a release.

- Optional signing: in **Settings → Secrets and variables → Actions**, set the repository secrets
  `ORBIT_WINDOWS_PFX_BASE64` (base64 PKCS#12 for a trusted Windows code-signing identity with
  publisher `Orcaonmars`) and `ORBIT_WINDOWS_PFX_PASSWORD` together. Neither set means unsigned;
  partial, invalid, untrusted or mismatched input fails the build. Only the main signing step sees
  them. The private key stays in memory. A signed installer necessarily identifies its public signer.
- Set `package.json` to the intended stable version `X.Y.Z` through a reviewed change if needed.
  Wait for **CI** and **Windows package** to pass for the same `main` commit. Record that commit SHA
  and check the signing step's status. The job installs with `/S` on a fresh hosted Windows runner,
  checks the shortcuts, window and uninstaller, tests the portable ZIP and verifies the update feed.
  A separate fixture holds the installed folder open for 3.5 seconds during removal. Setup and
  uninstall retry transient locks for up to 12 seconds, rechecking the install marker each time.
- Download the **Orbit-Windows-x64-X.Y.Z** artifact from that run within 14 days. Extract its outer
  archive. Compare `certutil -hashfile <filename> SHA256` for each of the three files against
  `SHA256SUMS.txt`. Do not re-sign or rename anything: `latest.yml` hashes the final installer.
- When ready, the owner opens **Releases → Draft a new release**, creates tag `vX.Y.Z` targeting
  that **exact commit** (not a newer branch tip) and titles it **Orbit Desktop X.Y.Z**. Attach
  `Orbit-Setup-X.Y.Z-x64.exe`, `Orbit-Portable-X.Y.Z-x64.zip`, `latest.yml` and `SHA256SUMS.txt`
  individually, not the outer archive. Adapt `docs/RELEASE-NOTES.md` and state if unsigned. Leave
  pre-release off, select latest, check the four names, then choose **Publish release**. Repeat
  with a higher version for updates. No publishing or tag creation is part of this workflow.

### Launch files

`docs/RELEASE-NOTES.md` needs 3 to 8 bullets for each version, in English and Simplified Chinese, or CI and **Publish release** stop.
`docs/launch/` has the demo video guide ([CAPTURE.md](docs/launch/CAPTURE.md)), its captions (`cuts.json`) and numbers with links
([FACTS.md](docs/launch/FACTS.md)). Check the numbers again before a release. The owner records the videos.

### Code signing policy

[The policy](docs/CODE-SIGNING-POLICY.md) follows SignPath Foundation's terms, checked on December 22, 2026. The owner still
has to apply. SignPath asks for a published release first, multi-factor authentication for everyone with a role, and
a manual approval for each release. Keep the policy linked from the README and the download section of the site. When an
application is accepted, change the status line and move signing in `publish-release.yml` to SignPath. Its certificate names
SignPath Foundation, so `scripts/sign-windows.ps1`, which expects the publisher `Orcaonmars`, must change too.
Recheck the privacy section whenever Orbit starts to connect to something new by itself.

### Publish release workflow (owner only)

**Actions → Publish release → Run workflow** does the release steps above in one manual run. It never
runs on a push or pull request. Enter the version from `package.json` (`X.Y.Z`, no `v`). It stops
before building if the version differs from `package.json`, tag `vX.Y.Z` already exists, or the two
signing secrets are missing. Check **Publish an unsigned installer** only to publish without them.
It runs the tests, builds, signs, regenerates `latest.yml` and `SHA256SUMS.txt` from the final bytes,
and installs and uninstalls on the runner. It also builds the Debian package and opens it on Ubuntu 22.04.
One separate job attests all five files and checks them with `gh attestation verify`. Then it creates release
**Orbit Desktop X.Y.Z** with tag `vX.Y.Z` on the selected commit and attaches them, with notes from
`.github/release-notes-template.md`. Only the publish job can write to the repository. Installed copies whose owner allows update checks find the release with the next one.

Check **Build and attest unsigned test files, but publish nothing** for a dry run. It makes no tag or release and never gets the
signing secrets, but its attestations are public and permanent, like those of a release.

### December 16: desktop connections and updates

- First run uses a two-step solar track. On compact windows the same controls stack in reading order;
  Back, Skip setup, test feedback and the editable example follow the same paths as before.

- **ChatGPT plan connection:** choose the signed-in CLI in Settings or first-run setup. Use
  `default` for the plan's default model or enter a supported model ID. The same provider
  is available explicitly in Fleet and the headless provider list. The CLI owns sign-in;
  Orbit does not open authentication files, pass provider keys, or pool the account.
  Each turn runs in a fresh temporary directory in read-only mode. Only Orbit tool proposals
  reach ordinary approval checks; native execution reports are never replayed as requests.
  Text and document attachments are supported; images require another connection.
  Fake-process tests cover sign-in states, Stop, streaming, approvals and headless use.
  No live account was used.
- **Local setup:** Settings and first-run setup check Ollama on the fixed loopback endpoint.
  Open Ollama if stopped, or use the official Windows download link if missing. Choose
  an installed model or explicitly get llama3.2:3b (about 2 GB). The progress bar tracks
  streamed layer bytes and verifies the installed list; leaving setup cancels the pull.
  The test suite simulates the service without installing or downloading a model.
- **First run:** a free model on this PC comes first, then an API key, then the ChatGPT plan.
  No provider is contacted before a key is entered or a local model is picked, and the microphone opens
  only from a voice button. `test/ui-flows/first-run.mjs` walks every path. Test with one short
  greeting before saving. Success opens a fresh chat with one editable, unsent example.
  Skipping and finishing each persist. Reopen only by choosing Run first-run again in
  Settings. The Windows Electron continuity test also checks skip, failed test, retry,
  the empty message history, and restart against an isolated loopback service.
- **Installed Windows updates:** ask once, at the first start after setup, and contact GitHub only after a yes
  (`updateChoice` in `src/main/updates.ts`; Settings turns it on or off). Then at launch and every four hours, look for a stable
  GitHub release of this repo. Only the expected setup asset is downloaded. The app
  checks its size and SHA-512 again before an explicit Restart to update. Ordinary exit
  does not install anything. Portable, dev, headless and isolated test profiles opt out.
  Build packaging writes resources/app-update.yml and a latest.yml for the setup EXE;
  a future release needs the matching installer and latest.yml together. Without configured signing secrets,
  installers remain unsigned: checksums catch corruption, not a compromised release account.
  Tests mock the feed and exercise the per-user installer in a Windows-only fixture.
  No release, tag, live update request or production install is part of this work.

### Privacy and review guide

[How Orbit Desktop protects your work](docs/SECURITY.md) describes credential storage, task
scope and phone access. Local test repositories use the project’s public noreply identity.

### Saved keys on Linux

Linux keys go through `src/main/key-store.ts`. It allows `gnome_libsecret`, `kwallet`, `kwallet5` and
`kwallet6`, and refuses `basic_text`, `unknown`, any other name and a failed check. It then refuses
encrypted bytes that don't start with `v11`, before anything is written: Electron falls back to a
built-in key (`v10`) without an error when the key store is locked or missing. Electron keeps that
answer until it restarts, so the messages say to restart Orbit.

Reading on Linux never writes. A phone key that can't be opened is kept, also when no phone is paired.
The phone key opens in the background there, because the key store's unlock window could otherwise hold
up the Orbit window. Windows and macOS take the same path as before.

When Electron is updated, run `npm run test:key-store` on Linux. A new tag for key store encryption
would make Orbit refuse every key. Still to do by a person: KWallet, and a real GNOME or KDE desktop.

### Confined workspace inspections

The four built-in read operations run directly on bounded workspace snapshots, without launching a shell.
Stop and deadlines discard late results. Directory results are sorted, and sign-in records stay out of
workspace listings and reads. Reviewed scripts still use the separate Windows command runner.
Check search syntax before reading files so worker startup cannot turn invalid input into a timeout.
Run matches only in the worker, with the same 1.5-second deadline and line, preview and result limits.

### Phone decision scope

Phone reviews require one unambiguous pending step and the same complete preview as on the phone.
Drive, browser input and external tool decisions stay on the PC.

### Desktop input review

Task requests preview by default. For live input, confirm task clicks and keyboard actions with F8
on the PC. Drive checks both the program and the app lists after planning, and honors Stop up to
the input handoff. The direct Settings shortcut still handles a simple named control.

### Browser screenshots

With web pages on, ask a desktop Act task to describe a chart on a public HTTPS page.
Use **Preview on this PC**, check the destination and **Share once**. The isolated description
request has no tools, search or prior conversation. Only text goes back into the task.
The image expires after 90 seconds and never enters saved uploads. A changed page, connection
or Stop invalidates sharing. Verify the chart preview and refreshed approval on a Windows PC
with a disposable page and a vision model. The Electron check uses an in-memory chart, not a live site.

For an early chart request, the live tab's main frame and browser-reported
origin must match the image site. The address bar can still be empty at that
point. Missing frame information or a different origin blocks the image.

### A single public page from the command line

Enable web pages in Settings. Supply an exact `--read-page` and separate `--allow-origin`
for one headless task with a named built-in provider. No folder, interactive controls or
automatic changes. The reader sends a single anonymous request, pins a public address,
and parses plain text or inert HTML without redirects, browser storage or subrequests.
Only the task answer is kept, not the raw page. Check with an approved public bulletin
on Windows; mismatched origins, revocation and a failed read must not start another read.

### Read-only Fleet pages

**Read one public page** works without a folder and asks at the PC on every run,
including repeats. Paired clients can propose the same one-page read through
[`fleet.start`](docs/PROTOCOL.md#proposing-a-public-page). The phone has no browser
grant. One review covers one model request. A retry or continuation needs another
review. Check a missed schedule, a second run, Stop, and web access off with a
disposable public bulletin on a Windows PC. Use the paired app when it exposes the field.

### Browser lifetime

A private Fleet session closes on Pause, Stop, removal, completion, shutdown or
revocation. An active question or control review keeps its tab until review or idle
expiry. Stop during address lookup must not recreate a tab. Check two disposable
tasks side by side on Windows: stopping one must not close the other. After disabling
and restoring web access, an earlier request must not operate on a new session.
The Electron fixture displays the real review card in a sandbox, expires a preview,
then confirms the exact chart image without a model account.

### Browser and command review

Allowing page opens does not authorize input. Chat and Fleet require a separate review of each
click, entry, menu choice and command. A review belongs to one URL, control and input. The browser
checks for Stop after asynchronous lookups and before sending input.

### Commands Orbit never runs, or always asks about

`src/main/danger.ts` decides for every path; `stopText` marks the hard stops and `runShellCommand` checks them last. `src/never-run.ts` holds the defaults and the owner's changes (PR #432).
A new way to start a program must call `reviewTaskCommand`, `refuseDangers` or `reviewTool`. Keep `dangerReasons` and the `danger_*` strings equal. Tests only classify text.

### Accessibility check

`npm run test:accessibility` runs axe-core (WCAG 2.0 to 2.2, A and AA) and a keyboard pass on the built app, in CI too.
Add a new screen to `test/ui-flows/accessibility-screens.mjs`. A real screen reader still needs a person.

### Windows test order

CI runs half of the files in each `tests` job (`--shard`) and everything else in `check`. Run `npm test -- --testTimeout=60000` for all of them. The regular suites run in parallel first.
The screen fixture, sandbox and Fleet command suites then run one at a time on Windows:
all three start the .NET compiler. Keep them in distinct groups, not behind longer timeouts.

### Windows command scope

Approved task and Fleet shell commands require the Windows write sandbox. A verified task folder
gets its own write scope and temporary cache. Explicit outside paths and credential files are
refused before review. The built-in file inspections do not start a shell.

### Plugin review

The manifest, bundled Markdown and installed index are read through bounded, identity-checked
workspace snapshots. Installation reads the files again and checks their digest against the
owner's review. A failed check leaves the plugin unavailable.

### Connection reliability

See the [ranked checks](docs/AUDIT-1.0.md). Stop drops buffered reply data and cancels the
final local model check. A silent download offers an explicit retry after two minutes.
On Windows, test Stop during a long local answer, then start a fresh chat. Check that
no old reply text arrives and that canceling a transfer clears the progress indicator.

### Connection boundaries

Installed programs and their helpers search explicit absolute locations, not project launchers.
Contradictory sign-in status is not accepted. Model catalogs have a byte limit before parsing,
and stopping a local pull discards buffered progress. Tests use a fake executable and local streams.

### Electron hardening

Packages run from `app.asar` with six fuses set in `scripts/electron-hardening.mjs`; `resources/app` holds only licenses and the shortcut icon.
Use `packaged` in `src/main/index.ts`, not `app.isPackaged`: the Linux and macOS programs keep Electron's name. `scripts/smoke-native.sh` proves it.
New IPC goes through `channel` in `src/main/index.ts`, and new external links through `src/main/open-external.ts`.
