# Orbit Desktop user guide

A local-first Windows app for model chat and owner-reviewed project work. Use your own model connection. History, checkpoints, and protected credentials stay in the Windows Orbit profile.

## Run or build

Windows x64, Node 24, and npm 11 are required for development.

```powershell
npm ci --ignore-scripts
node scripts/licenses.mjs
npm test
npx tsc --noEmit
npm run build
npm start
```

The first launch fetches the pinned Electron runtime. Run `npm run screenshots` to capture screens with synthetic data. Run `npm run dist` to build an unsigned per-user installer and portable EXE into `release/`. Packaging uses Windows .NET Framework tools. The EXEs include the Electron runtime.

Run `pwsh -NoProfile -File scripts/verify-dist.ps1` to verify signatures and hashes, then exercise install, launch, uninstall, and portable-cache reuse in a disposable fixture under `.cache`. The installed edition exposes **Uninstall Orbit** in the Start menu and **Orbit Desktop** in Windows Installed apps. Uninstall keeps chats and settings by default. The portable edition caches its app bundle by version and package hash under `%LOCALAPPDATA%\Orbit\portable`.

## Work in a project

Choose **New task**, open a folder and ask for a plan. Plan can inspect files. **Start** switches to Act. File writes show a diff and commands show a preview by default. Open **Task controls** to allow, ask about or deny individual tools. General PowerShell commands always need approval. File restores also require review.

In Act, the agent can propose any PowerShell command. It runs in the task folder with secret environment variables removed, and you can stop it at any time; it stops on its own after 10 minutes. Orbit labels risky commands, such as deleting folders or using paths outside the task folder, with **Risky** and the reason, and asks a second time before running them. Commands that ask for administrator rights are blocked.

Approved PowerShell commands, in Act and in Task fleet, run under a write-restricted Windows token, with a separate write scope for each folder. The command and every program it starts can still read files and use the network, but they can only write in the task folder and in Orbit's own sandbox temp folder (plus the few places Windows opens to everyone). Your other files, the registry and other programs' folders stay unchanged. The first sandboxed command in a folder adds one access rule for Orbit's sandbox to that folder, which can take a moment in a large project. Temp files and the npm and pip caches go to the sandbox folder; tools that write caches or settings elsewhere may fail. It needs no administrator rights. Trusted project hooks run under the same token; the built-in read-only inspections don't need it.

If your model does not support native tool calls, choose **Text block fallback** in the connection settings.

To go back, open **Rewind to here** on one of your messages. **Chat only** removes that message and everything after it and puts its text back in the composer; the removed turns stay as an earlier version you can reach with the version arrows. **Files only** restores the file checkpoints made after that message, newest first, through the usual restore review. **Chat and files** does both. Orbit asks you to confirm first, and rewind is unavailable while a reply is streaming or a review is pending. It also works in temporary chats.

The agent keeps a checklist above the task as it works. The ring next to the send button shows how much of the model's context the task uses. Near 80 percent, Orbit summarizes older work so the task can continue; select the ring or type `/compact` to do it sooner. The full history stays in the chat.

### Commands and mentions

Type `/` to browse commands. `/clear` starts a new conversation and keeps the current one. `/model`, `/plan`, `/act`, `/status` and `/compact` control the task. Type part of a model name after `/model`, such as `/model mini`, to open the model menu already searched. Use `/controls` to choose a reply style, set reasoning effort for a supported model, or enter a planning or fallback model ID on the current provider. Orbit tries the fallback once on HTTP 429 if no output has arrived.

Use `/fork` to copy a saved chat, `/export` to save Markdown, and `/recap` or `/side your question` to get an answer outside the transcript. During a reply, press Tab to queue a text follow-up, up to 10 per chat. Queued follow-ups are saved with the chat: if Orbit closes or crashes, the reply continues when it opens again and the follow-ups send after it. In Act, `!` followed by a command opens a review card.

Save a custom command as a Markdown file in `.orbit/commands` in a project or in the `commands` folder in Orbit's data folder. The file name becomes the command. The optional first line `description: ...` sets the menu text. Use `$ARGUMENTS` where the words after the command go.

#### Skills

A skill is a folder with a `SKILL.md` file, in `.orbit/skills` in a project or in the `skills` folder in Orbit's data folder. Front matter `name` and `description` set the menu entry; the folder name is used when `name` is missing. Skills appear in the `/` menu next to your commands. Choosing one sends its instructions with that message only. In a task, the model also sees each skill's name and description and can read a skill when it fits the request; the transcript shows **Read the … skill** when it does. To stop that for a task, set **Read a skill** to Deny in Task controls. Orbit never runs scripts or other files in a skill folder. Project skills are read only in a task with that folder. Links, junctions and files over 32 KB are skipped, and a command or built-in with the same name takes priority.

#### Sub-agents

A sub-agent is a Markdown file in `.orbit/agents` in a project, or in the `agents` folder in Orbit's data folder, with `name` and `description` in front matter and its instructions below. In a task, the model can hand a sub-agent one self-contained question with the `delegate` tool, and **Ask a sub-agent** in Task controls decides whether that needs your approval. It asks by default, because the question and any files it reads go to a model provider. An approval only runs in the folder, mode and connection the request was made in; if one of them changed, the model has to ask again. If the task lets the model read files without review, the sub-agent can also list, read and search the task folder before it answers. A sub-agent never changes files or runs commands.

#### Plugins

A plugin is a folder that adds skills and sub-agents. It holds an `orbit-plugin.json` file with `name` (lowercase letters, digits and dashes), `version`, `description` and an optional `publisher`, then skills in `skills/<name>/SKILL.md` and sub-agents in `agents/<name>.md`, written as above. A plugin is instructions only and never runs code: Orbit copies those Markdown files and leaves every other file behind.

Open **Library**, then **Plugins**, and choose **Add a plugin folder**. Orbit shows what the plugin adds before you install it. Read the instructions first, because a model follows them in your tasks. Orbit installs exactly the files you reviewed into its data folder and checks them each time it uses them. If they change, the plugin switches off until you install it again. To update a plugin, add the new folder; the review shows the version it replaces. Plugin skills and sub-agents follow the same Task controls as your own, and your own skills and sub-agents win over a plugin's with the same name.

#### Web pages

Turn on **Let tasks open public web pages** in Settings, under Workspace approvals. In Act, Orbit can read public pages in a private browser. Each task has its own temporary session. It starts without your sign-ins or cookies. Close the last tab, press Stop or turn off browsing to discard the session. Fleet also closes a task’s tabs when you pause or remove it, or when the task finishes. Idle browsers close after ten minutes.

Orbit asks before opening a page unless you allow page opens in Task controls. The page stays open, with numbered controls for models that use text. A click, entry or menu choice still needs its own review. Scrolling, waiting, going back, switching tabs and closing don't ask. Password entry, file uploads and private addresses are off limits.

**Read a chart or layout.** In a desktop Act task, ask an image-capable model to read the visible part of a public HTTPS page. Choose **Preview on this PC**. Check the picture, model and destination, then **Share once** or **Reject**. This captures just the private tab, not your desktop. Previews expire after 90 seconds. Pages with private fields, filled text boxes or embedded documents may only offer a text reading. Images from other sites can be missing. The picture is not saved to the task. Its description becomes part of the task, just like a text reading.


Type `@` and a file or folder name in a task to attach it from the task folder. Files are sent as text and folders as a list of their contents, up to 8 per message.

### Notes for Orbit

Orbit reads personal `ORBIT.md` notes from its data folder, then enabled `ORBIT.md`, `AGENTS.md`, `CLAUDE.md` and `.clinerules` files from parent folders down to the workspace. Discovery stops at the repository root, before entering a parent home or filesystem root, or after 12 folders. To scope a rule, add `paths: [src/**/*.ts, test/*.ts]` between `---` lines at the top. Orbit matches these globs against mentioned paths and recent tool paths. Use `/init` to draft a project file.

### Project hooks

Open **Task controls** to inspect and trust the commands in `.orbit/hooks.json` for one task. Hooks run in the workspace under the same write-restricted token as approved commands: they can read files and use the network, but write only in the task folder and Orbit's sandbox temp folder. Review referenced scripts before trusting them. Editing the command configuration invalidates trust. A change to a script's contents alone does not.

```json
{
  "PreToolUse": [{ "command": "node", "args": [".orbit/check.mjs"], "timeout": 5000 }],
  "Stop": [{ "command": "node", "args": [".orbit/finish.mjs"] }]
}
```

Commands receive one JSON line on stdin. `PreToolUse` receives `event`, `tool` and `input`. Return `{"block":true}` to block the step. `Stop` receives `event` and `text` when a reply would end the run with automatic continuation enabled. Return `{"continue":true,"message":"Check the test results"}` to request another turn within the continuation limit. Otherwise write no output. A timeout is in milliseconds, from 100 to 30000, and defaults to 10000.

### Keys

Use Ctrl+K for the palette, Ctrl+N for chat, Ctrl+Shift+N for a task, and Ctrl+L for the message box. Esc stops an active response.

To underline misspelled words as you type, turn on **Check spelling as I type** in Settings > Appearance. It uses the Windows spell checker on this computer. Right-click an underlined word for suggestions, or to add it to the dictionary.

If you prefer Vim, turn on **Vim keys in the message box** in the same place. Escape switches to Normal mode, where keys such as h, j, k, l, w, b, x, dd, dw and cw move and edit, and the caption says **Normal mode**. Press i, a, A or o to type again. Enter still sends, and the next message starts in Insert mode.

The Library accepts Orbit Android prompts, personas, and chat backups.

## Use Orbit from your phone

Pair [Orbit for Android](https://github.com/orcaonmars/Orbit) to watch Fleet tasks, start a text task, send guidance, answer a question or stop work. A question is tied to the exact request you saw. If it changes, refresh before replying. Fleet approvals stay on the PC. Keep pairing codes private.

1. Open **Phone** in the sidebar and turn on **Let paired phones connect**. Allow private networks only if Windows asks.
2. Use **Add a folder** only for projects you want to share. On phones with a Fleet folder picker, check the full folder name before starting. If an older share is missing, remove and add it again on the PC. Leave the picker empty for a text task.
3. Select **Show pairing code**. On Android, open **PC Companion** and **Desktop task fleet**. Paste the code or choose a QR image within five minutes. Compare the phone fingerprint on both screens.

The phone and the PC talk directly over your home or office network, encrypted end to end. To use it away from home, install Tailscale on both and tick **Also accept phones on my Tailscale network**; never forward the port on a router. **Revoke** cuts a phone off at once. [The pairing guide](PROTOCOL.md) describes the protocol and its limits.

## Task fleet

Open **Task fleet** in the sidebar to run several long tasks at once. Add API keys for one or more providers (up to 50). Each running task takes one key, so rate limits on one key do not stop the others. A key that is rate limited rests for the time the provider gives, and Orbit moves the task to a free key.

Orbit checks each running task. If it gets no response for two minutes, Orbit cancels the request and retries from the task's checkpoint. If the last replies repeat each other or stop mentioning the goal, Orbit sends a correction. After a few corrections in a row, it stops and asks you to look. Tasks are saved after every turn; a task that was running when Orbit closed comes back paused, and you resume it when you are ready.

Windows encrypts stored keys. Only a masked value appears in the key list. Choose a folder on the desktop for file tools, or leave it blank for a text task. Folder tasks can ask questions directly on the task card. Automatic mode can apply edits. Every command, including read-only inspections, requires a desktop decision, and Fleet rejects commands flagged as risky.

### Guide a running task

Open **Add guidance** on a task that is still working, write a short note such as "Keep the public API as it is", and choose **Send guidance**. The step in progress is not interrupted. The task reads your note at its next step and keeps following it after that; later guidance wins over earlier guidance. Notes that have not reached the task yet are listed under **Waiting for the next step**. To answer a question the task asked, use the answer box instead.

### Separate copies

When a folder task's folder is inside a Git repository, tick **Work in a separate copy**. Fleet makes a Git worktree on a new `orbit/` branch from the folder's last commit, so tasks running side by side never edit the same files. Uncommitted changes in your folder are not included. When the task is not running, **Keep as branch** commits what is left and removes the copy; **Discard copy** removes the copy and its branch. Removing the task keeps its work on the branch.

### Schedules

Set **Repeat** on a new task (every hour, day, weekday or week) and choose **Save schedule**. Each run starts an ordinary fleet task with the same goal, model, folder and time budget, so the budget limits what one run can spend. A run is skipped while the previous one is unfinished. Schedules run while Orbit is open; a run missed in the last 24 hours starts when Orbit opens. The **Schedules** tab shows the next run and the history, with **Run now**, **Turn off** and **Remove**.

**Read the same public page each time.** Turn on web pages in Settings. In **New task**, leave the folder empty, pick a specific built-in provider, and select **Read one public page**. Enter its direct HTTPS address. Set **Repeat** if needed. Each run waits at the PC: check the full address and recipient, then choose **Read and share once** or **Decline and stop**. One decision covers one model request, not automatic retries. Nothing opens just because a schedule came due or a paired phone proposed an address.

### Run a task from a terminal

`Orbit --task "<goal>" --model <name>` runs one fleet task without opening a window, using the keys in Task fleet, or the keys saved in Settings when the fleet has none, and prints the result. With `--provider lmstudio` or `--provider ollama` it runs on the local server and needs no key. Run it from the folder that holds `Orbit.exe`, or give its full path. It works while the Orbit window is open, and the run is not added to your task list.

```powershell
.\Orbit.exe --task "Summarize CHANGELOG.md in five bullets" --model gpt-5-mini --folder . --output summary.md
```

**Read one public page.** Enable web pages in Settings. Give the exact URL and confirm its origin separately for this run. Choose a specific built-in provider and leave out `--folder` and `--auto`. The task can read public text, not click, sign in or follow redirects. Use a direct HTTPS page with a simple path and no query or fragment.

```powershell
.\Orbit.exe --task "Summarize this page" --provider ollama --model my-model --read-page https://example.com/ --allow-origin https://example.com
```

Options: `--provider`, `--folder`, `--auto` (apply changes in the folder without asking; any command still stops the run with exit code 2, since there is no one to approve it), `--turns`, `--hours` and `--output`. Windows does not show a desktop app's output in an interactive console, so use `--output` or pipe the output. The exit code is 0 when the task finished, 2 when it waits for you (an approval, a question or the time budget), and 1 when it failed.

Add `--interactive` to answer a task's question when standard input and the error
stream both use an attached terminal. Check the prompt and press Enter without
typing to stop. A pipe, redirection or console without terminal support never
supplies an answer. Wait for each prompt: typing between questions is ignored.
Approvals still stop with code 2. No reply is reused if the question changes.

## Review and import

- `/review [focus]` in a Plan or Act task, or **Review** in the Changes panel, asks the model for a findings-first review of the folder's uncommitted changes. When nothing is uncommitted, it reviews the commits your branch adds to its base branch (the remote's default branch, or `main` or `master`) instead, and the title names both branches. Files that may hold secrets are never sent.
- **Search the web** in Chat or Task controls lets OpenRouter, an OpenAI search model, Anthropic or Google Gemini search for replies in that chat. Cited pages are listed under each reply. The provider runs the search and may charge for it (Anthropic bills each search). While search is on, the model can't use workspace tools.
- Library > Chat backups > **Choose a session** imports a Claude Code or Codex `.jsonl` session as a chat to continue with any model.

## MCP servers

Orbit connects to Model Context Protocol servers over stdio. In `mcp.json` in Orbit's data folder, define a `servers` object with each server's `command`, `args` and optional `env`. Use full executable paths on Windows. Only configure servers you trust. Orbit may launch them to discover tools when Act starts.

In **Task fleet → MCP servers**, check a server to set individual tools to Ask first, Always allow or Deny. Calls require review by default. Each check and call starts a fresh process and closes it afterward, so server memory does not carry across calls. A changed configuration requires new permission choices.

Some remote servers ask you to sign in instead of taking a key in a header. When a check finds one, the server shows **Sign-in needed** and a **Sign in** button. Orbit opens the sign-in page in your browser; approve Orbit there and come back. Orbit checks the server again by itself. **Cancel sign-in** stops waiting, and **Sign out** forgets the sign-in. Sign-ins are kept encrypted on this computer and are only sent to the address they were made for. A server with its own `Authorization` header in `mcp.json` always uses that header.

## Design references

The Plan and Act split, approval before every write, and checkpoints were compared with the design of [Cline](https://github.com/cline/cline) (Apache License 2.0) while this release was prepared. No Cline source code is included. The stall, continuation and drift handling in the task fleet is adapted from the Task Continuity Agent by orcaonmars (MIT), reimplemented in TypeScript.

## License

Apache License 2.0. See `LICENSE`. Third-party packages are listed in `THIRD_PARTY.md` and `THIRD_PARTY_NOTICES.md`.
