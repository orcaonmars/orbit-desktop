# Feature parity: Orbit against Codex, Claude Code and Cline

This table lists the features and customization options in three tools, and where Orbit stands on each one. It is a working document, so update a row when its status changes.

**Sources.** Codex: developers.openai.com/codex (slash commands, CLI features, config reference, app features; some pages redirect to learn.chatgpt.com). Claude Code: code.claude.com/docs (slash commands, hooks, settings, permissions, checkpointing, sub-agents). Cline: docs.cline.bot (Plan & Act, checkpoints, auto-approve, rules, skills, hooks, MCP, CLI reference). Some reference pages were read as summaries, so details in the "Notes" column may be incomplete. Where a row is marked "not verified", check the live docs before relying on it.

**Status.** `done` means the feature works in this branch and has tests or a fixture. `partial` means part of it works. `gap` means at least one of the three tools ships it and Orbit should close it. `skipped` means it is out of scope, with the reason.

**Last full comparison:** December 2026, against the Codex app 26.1209 and CLI 0.177, Claude Code 2.1.346 and Cline 4.1.28 with Cline Desktop and Kanban. Since the previous pass, all three tools moved toward parallel background agents in isolated git worktrees, scheduled automations and in-app git review, so several rows that were `skipped` are now `gap`.

## Gaps, in order of value

The order weighs how often people need the feature, how much it changes a coding session, and whether Orbit can build it without giving up local-first privacy or provider independence.

1. ~~**Review and commit a task's changes.**~~ Done: the Changes panel lists a task folder's uncommitted files with the same diff view as a proposal, and commits the chosen files with a written message. Pushing stays the owner's step.
2. ~~**Code review of a change set.**~~ Done: `/review`, or **Review** in the Changes panel, sends the task folder's uncommitted diff for a findings-first review shown beside the chat. Files that may hold secrets, binaries and conflicts are left out and named. With nothing uncommitted, it reviews the commits the branch adds to its base branch instead.
3. ~~**Isolated worktrees for parallel tasks.**~~ Done: **Work in a separate copy** on a new fleet task makes a git worktree on its own `orbit/` branch, so tasks running side by side never edit the same files. **Keep as branch** commits what is left and removes the copy; **Discard copy** removes both. Chat tasks still work in the chosen folder.
4. ~~**Scheduled automations.**~~ Done: set **Repeat** on a new fleet task (every hour, day, weekday or week) and choose **Save schedule**. Each run starts an ordinary fleet task with the same goal, model, folder and time budget. Runs never stack: a run is skipped while the last one is unfinished. The **Schedules** tab shows the next run and the run history. Schedules run while Orbit is open; a run missed in the last 24 hours starts when Orbit opens.
5. ~~**Web search.**~~ Done: **Search the web** in Chat or Task controls asks OpenRouter (any model), an OpenAI search model, Anthropic or Google Gemini to search, and the reply ends with a list of the pages it cites. Off by default; the provider runs the search, so Orbit itself sends nothing. Anthropic and Gemini don't search through their OpenAI-compatible endpoints, so a searched reply goes to their own APIs (the Messages API with the web search tool, and Gemini with Google Search grounding). A searched reply has no workspace tools, as with OpenAI search models.
6. ~~**Import tasks from other agents.**~~ Done: Library > Chat backups > **Choose a session** opens a Claude Code or Codex `.jsonl` session and adds its conversation as an Orbit chat to continue with any model. Tool calls, tool output, thinking and the agents' own context are left out. Importing the same session again adds nothing.
7. ~~**Headless runs.**~~ Done: `Orbit --task "<goal>" --model <name>` runs one fleet task without a window, using a copy of the saved key pool, prints the result and exits 0, 2 (waiting for the owner) or 1. `--folder`, `--auto`, `--turns`, `--hours`, `--output` and `--provider` match the New task form.
8. **Browser control.** Done for public pages: with **Let tasks open public web pages** on in Settings, Act opens a page with `browse_page` in a hidden window with a private session, and acts on it with `browser_action` (click, type, scroll, back, close) using numbered controls, so models without vision can use it. Pages, clicks and typing are approved one by one; local addresses, password fields and file pickers are refused, and page text reaches the model marked as untrusted. Local Act offers one reviewed tab screenshot at a time for vision models. One-page reads are also available to local, scheduled and paired Fleet requests after review on the PC, and to a terminal with an explicit origin. No signed-in browser profiles.
9. **Plugins.** Local plugins done: a folder with `orbit-plugin.json` adds skills and sub-agents, which are instructions only. Orbit shows what a plugin adds before installing, copies only those files, pins a digest and switches a plugin off if its files change. Updating is installing a newer folder over it. There is no marketplace, signing or plugin code (MCP servers or hooks) yet: those need a way to verify publishers first.
10. ~~**MCP OAuth.**~~ Done: remote servers that ask for a bearer sign-in show Sign in in Fleet. Orbit finds the authorization server from the server's metadata, registers itself as a public client, and signs in through the browser with PKCE (S256) and a loopback address. Tokens are stored encrypted, bound to the server URL, and refreshed before they run out. Servers that need a client registered by hand are not supported yet.
11. ~~**Skills the model picks.**~~ Done: in a task, the model sees each skill's name and description and reads one with the read-only `use_skill` tool when it fits the request. The transcript names the skill it read. **Read a skill** in Task controls can be set to Deny. Scripts in a skill folder are still never run.

Smaller gap, now partly closed: an opt-in Windows sandbox runs approved PowerShell commands under a write-restricted token that can only write in the task folder. It doesn't limit reads or network yet, as Codex and Claude Code can.

## Chat and agent loop

| Feature | Codex | Claude Code | Cline | Orbit | Notes |
| --- | --- | --- | --- | --- | --- |
| Interactive chat with streaming replies | yes | yes | yes | done | Streaming with thinking and stop. |
| Plan mode (read-only exploration) | `/plan` | `/plan`, permission mode `plan` | Plan mode | done | Plan and Act are separate modes. History carries over. |
| Act mode (edits and commands with approval) | yes | default mode | Act mode | done | Writes and commands default to review. General PowerShell commands always require approval. |
| Approval for file writes | yes | yes | yes | done | Diff preview on the chat card before anything is written. |
| Approval for shell commands | yes | yes | yes | done | Commands run in the workspace, with risk notes. |
| Read-only tools without asking | yes | yes | yes | done | Read settings apply to list, read and search unless a task overrides them. |
| Auto-approve categories (per action type) | approval policy | permission rules | per-category toggles | done | Task controls for each file tool. Commands always wait for review. MCP tools have separate policies. |
| Full-auto / YOLO mode | `never` approval | `bypassPermissions` | YOLO | partial | Fleet has Automatic mode with a confirmation. Chat has none, on purpose. |
| Ask the user a question mid-task | yes | yes | yes | done | `ask_user` tool. |
| Checklist / task progress | plan updates | task list | focus chain | done | `update_todos` tool and the checklist card. |
| Finish signal | yes | yes | yes | done | `finish` tool. |
| Stop / cancel a reply | yes | Esc | yes | done | |
| Retry, edit and branch a message | Esc Esc edit-and-fork | rewind | yes | done | Comparison view for alternative answers. |
| Compare two answers | no | no | no | done | Orbit feature. |
| Context usage display | `/status` | `/context` | yes | done | Token count against the model's context window. |
| Auto-compact long chats | yes | `/compact`, auto | `/smol`, agentic | done | `compaction.ts`. Manual `/compact` in the composer. |
| Fork or branch a conversation | `/fork` | `/branch`, `/fork` | no | done | `/fork` copies a saved chat and its branches. Temporary chats stay temporary. |
| Side question without context | `/side`, `/btw` | `/btw` | no | done | `/side` shows the answer outside the transcript. |
| Recap the session | `/recap` | `/recap` | no | done | `/recap` summarizes decisions and next steps in a side panel. |
| Export chat as Markdown | `/export` | `/export` | no | done | `/export` or Ctrl+Shift+E opens a Markdown save dialog. |
| Resume a past chat | `/resume` | `/resume` | history | done | Library and search. |
| Search the chat | no | no | no | done | Chat search. |
| Image inputs | yes | yes | yes | done | Attachments and drag-in. |
| Document inputs (PDF, DOCX, text) | yes | yes | yes | done | `attachment-text.ts`, `docx.ts`. |
| Voice dictation | `/voice` | `/voice` | no | done | `dictation.ts`. |
| Web search | `--search` | web tools | yes | done | Per chat, off by default: OpenRouter's web plugin and OpenAI search models through `chat/completions`, Anthropic's web search tool and Gemini's Google Search grounding through their own APIs. Cited pages are listed under the reply. Unit tests in `test/web-search.test.ts` and `test/native-search.test.ts`. See gap 5. |
| Browser control | Chrome plugin | Claude in Chrome | yes | partial | Opens, clicks, types and scrolls on public pages in a private hidden window, with approval per page and per action. Local Act can share a reviewed tab image. No saved sign-ins. |
| Computer use (desktop control) | yes | no | no | skipped | Out of scope. |

## Instructions, rules and memory

| Feature | Codex | Claude Code | Cline | Orbit | Notes |
| --- | --- | --- | --- | --- | --- |
| Project instruction file | `AGENTS.md` | `CLAUDE.md` | `.clinerules`, `AGENTS.md` | done | Reads enabled ORBIT.md, AGENTS.md, CLAUDE.md and .clinerules files. |
| Personal instructions for all projects | `AGENTS.md` in home | `~/.claude/CLAUDE.md` | global rules | done | `ORBIT.md` in the Orbit data folder. |
| Instruction file discovery by walking up folders | yes | yes | yes | done | Walks up to the repository boundary with a depth limit. |
| Rules that apply only to some paths | no | path-scoped rules | `paths:` frontmatter | done | `paths:` lists match mentioned files and recent tool paths. |
| Toggle individual rules | no | no | yes | done | Task controls store exclusions per task. |
| Memory of past work | `memories` | auto memory | no | done | Opt-in saved memories apply across chats and are excluded from temporary chats. |
| Import memory from another tool | `/import` | `/import` | no | skipped | Saved memories are short and typed by hand. Importing whole sessions (gap 6) is the more useful version. |
| Import tasks from another agent | no | no | Cline Desktop | done | Claude Code and Codex sessions, read on this PC. Conversation text only. Unit tests in `test/agent-import.test.ts`. |

## Commands and shortcuts

| Feature | Codex | Claude Code | Cline | Orbit | Notes |
| --- | --- | --- | --- | --- | --- |
| Custom slash commands from Markdown files | `/prompts:` | `.claude/commands` (now skills) | `/newrule`, workflows | done | `.orbit/commands` in the project and a personal folder. |
| Built-in slash commands | about 60 | about 90 | about 5 | partial | Compaction, plan and model switching are in the composer. Most of Codex's and Claude Code's commands are out of scope for a chat app. |
| `@` file mention | yes | yes | yes | done | Inline search attaches workspace files and folder listings. |
| `!` run a local shell command | yes | `!` bash mode | no | done | In Act, `!` opens a PowerShell approval card. |
| Keyboard shortcuts sheet | yes | `/keybindings` | no | done | `shortcuts-sheet.tsx`. |
| Customizable keybindings | yes | yes | no | skipped | Quick ask offers preset shortcuts. A general remapping editor would need conflict handling across the app and Windows. |
| Prompt history with Up and Down | yes | yes | yes | done | Draft cache. |
| Queue a follow-up while the model works | Tab | yes | yes | done | Tab queues text for the active chat until its reply finishes. Queued messages can be edited. |

## Models and reasoning

| Feature | Codex | Claude Code | Cline | Orbit | Notes |
| --- | --- | --- | --- | --- | --- |
| Model picker | `/model` | `/model` | yes | done | `model-menu.tsx`. |
| Multiple providers | OpenAI | Anthropic | many | done | OpenAI, Anthropic, OpenRouter, Gemini, and OpenAI-compatible endpoints. |
| Reasoning / thinking effort | `model_reasoning_effort` | `/effort`, `effortLevel` | `--thinking` | done | Low, medium or high per chat, connection and model. Requests omit unsupported parameters for Anthropic and non-reasoning hosted models. |
| Separate model for planning | `plan_mode_reasoning_effort` | plan mode | Plan and Act models | done | Task controls accept a planning model ID on the current provider. |
| Fast mode | `/fast` | `/fast` | no | skipped | Depends on a provider tier that Orbit does not expose. |
| Model fallback | `fallbackModel` | `fallbackModel` | no | done | One retry on HTTP 429 before output begins, using the configured fallback on the same provider. |
| Key pool across many keys | no | no | no | done | Up to 50 keys, least-used selection, cooldowns, Retry-After. Fleet only. |

## Settings and customization

| Feature | Codex | Claude Code | Cline | Orbit | Notes |
| --- | --- | --- | --- | --- | --- |
| Settings screen | `/config` | `/config` | settings panel | done | |
| Themes | `/theme`, custom themes | `/theme` | theme | done | Dark, light and midnight. |
| Accent colors and fonts | yes | yes | yes | done | Accent, reading font, interface font, code font and code size in Settings > Appearance. Any installed font can be named; names are checked before they reach CSS. |
| Output style | no | `outputStyle` | no | done | Default, concise or detailed replies per conversation. |
| Status line | `/statusline` | `/statusline` | no | done | No custom status line, by design. The composer's context ring shows estimated context use against the model's limit, and its tooltip gives the numbers. |
| Notifications when a reply finishes | yes | yes | yes | done | Unfocused windows get a notification for replies of at least 15 seconds and for completed fleet tasks. |
| Sandbox / permission profile | `sandbox_mode` | `/sandbox`, permissions | auto-approve | partial | Workspace confinement and command review. Opt-in Windows sandbox: commands can only write in the task folder. Reads and network are not limited. |
| Allow/ask/deny rules per tool | yes | `permissions.allow/ask/deny` | auto-approve | done | File tools and inspections follow task rules. MCP rules are bound to a server configuration and tool. |

## Hooks, skills and extensions

| Feature | Codex | Claude Code | Cline | Orbit | Notes |
| --- | --- | --- | --- | --- | --- |
| Lifecycle hooks | `hooks` (inline) | 34 events | `.cline/hooks` | done | Trusted PreToolUse and Stop commands with JSON input, timeouts and configuration change detection. |
| Skills (folders with SKILL.md) | yes | yes | yes | done | `.orbit/skills/<name>/SKILL.md` in a task folder and a personal `skills` folder. Chosen from the `/` menu for one message, or read by the model in a task with `use_skill` when the description fits. Bundled scripts are never run. Unit tests in `test/skills-auto.test.ts`. |
| Sub-agents | `[agents]` roles | `.claude/agents` | `spawn_agent` | done | Markdown definitions in `.orbit/agents` or the owner's folder. The `delegate` tool hands one task to a sub-agent. When the task allows file reads without review, the sub-agent can list, read and search the task folder for up to six rounds before it answers; otherwise it answers from the task text alone. Sub-agents never edit files, run commands or call external tools. Unit tests in `test/subagent-reads.test.ts`. |
| Workflows (saved multi-step procedures) | no | `/workflows` | `/workflows` | skipped | Saved prompts can describe a sequence. A resumable workflow runner needs separate persistence and permission controls. |
| MCP servers (stdio) | yes | yes | yes | done | `src/main/mcp/client.ts`, tested against a fixture server. |
| MCP servers over HTTP | yes | yes | yes | done | Streamable HTTP (`src/main/mcp/http.ts`): JSON or event-stream answers, `Mcp-Session-Id`, optional static headers kept in `mcp.json`. https is required except for localhost and 127.0.0.1. Each check and call opens a fresh session and ends it afterwards. OAuth sign-in with PKCE, dynamic client registration and token refresh (`src/main/mcp/oauth.ts`). Tested against local fixture servers. |
| MCP tools inside chat | yes | yes | yes | done | Act defaults to desktop review. Each check and call uses a fresh process so a server cannot retain state between chats. |
| Plugins / marketplace | yes | yes | yes | partial | Local plugins with skills and sub-agents, reviewed before install and pinned by digest. No marketplace, signing or plugin code yet. Gap 9. |
| Scheduled tasks (automations) | Automations | `/schedule` | Cline Desktop | done | Fleet schedules: hourly, daily, weekdays or weekly, in local time. The time budget limits each run's spending. Orbit must be open; there is no background service. Unit tests in `test/fleet-schedules.test.ts`. |

## Code review and version control

| Feature | Codex | Claude Code | Cline | Orbit | Notes |
| --- | --- | --- | --- | --- | --- |
| Diff review of changes | `/diff` | `/diff` | yes | done | Diff view on each proposed change. |
| Review a change set | Code Review | `/code-review` | no | done | `/review [focus]` and **Review** in the Changes panel. With nothing uncommitted, **Review this branch** reviews the commits the branch adds to its base. A command or skill of your own named `review` keeps the name; the button still reaches the built-in review. Unit tests in `test/git.test.ts` and `test/composer.test.ts`. |
| Checkpoints of files and chat | no | yes | yes | done | Each change is checkpointed. Restore a checkpoint's files from the activity list. |
| Restore files only, or chat only | no | yes | yes | done | **Rewind to here** on a user message: chat only, files only, or both, with a confirmation. Files go through the usual restore review, newest checkpoint first. The rewound turns stay as an earlier version. Unit tests in `test/rewind.test.ts`. |
| Git worktrees for parallel tasks | yes | `--worktree`, background agents | Kanban | done | Opt-in per fleet task. The copy starts from the last commit and lives in Orbit's data folder; removing the task keeps its work on the branch. Plan and Act tasks in chat do not use worktrees yet. Unit tests in `test/fleet-worktree.test.ts`. |
| Commit a task's changes | stage, commit, push | background agents commit | no | done | Changes panel: uncommitted files in the task folder, diffs, and a commit of the chosen files. Status and diffs never run repository code (fsmonitor off). Likely secrets start unchosen and show no diff. Pushing and PRs stay the owner's step. `test/git.test.ts`. |

## Continuity (Task Continuity Agent, ported)

| Feature | Source | Orbit | Notes |
| --- | --- | --- | --- |
| Stall detection (no reply for a time limit) | Task Continuity | done for fleet and chat | Chat waits 30 seconds to 5 minutes, set in Settings. Fleet waits two minutes. |
| Loop detection (same reply three times) | Task Continuity | done for fleet | |
| Drift detection (replies ignore the goal) | Task Continuity | done for fleet, partial for chat | |
| Auto-continue on `STATUS: CONTINUE` | Task Continuity | done for fleet and chat | Chat has a Settings switch. Fleet always continues. |
| Escalation after repeated corrections | Task Continuity | done for fleet | |
| One switch for automatic recovery | Task Continuity | done | Settings > Keep work going. Off means a silent reply ends with **Needs you** and nothing restarts. |
| Plain status per reply and task | Task Continuity | done | Watching, Restarted, Done, Needs you, Paused and Off, read by screen readers. |
| Retries with growing waits | Task Continuity | done for fleet and chat | 30 s, then 60 s. A chat retry continues the same reply in place instead of leaving an error behind. |
| Resume a chat reply after a close or crash | Task Continuity | done | The unfinished reply is saved with the answer in one write and continues on the next launch, on the same connection only. A changed endpoint or the switch turned off refuses it. Tested in a real Electron app across ten launches (`npm run test:continuity`). |
| Resume fleet tasks after a restart | Task Continuity | done | A running task continues from its checkpoint. Queued tasks wait for the owner. |
| Per-task time budgets | Task Continuity | done | Hours from 0.1 to 72 for chats, agent tasks and fleet tasks. Time at an approval does not count. Resume starts a fresh budget. |
| Recover queued follow-ups after a crash | Task Continuity | done | Follow-ups queued with Tab are saved with the chat (up to 10). After a close or crash the reply resumes, then the follow-ups send in order. Each leaves the saved queue in the same write that adds it to the chat, so none is sent twice. Driven in the Electron test across a crash. |

## Phone and fleet

| Feature | Orbit | Notes |
| --- | --- | --- |
| Android pairing (Noise, QR) | done | `src/main/bridge/`, `docs/PROTOCOL.md`. |
| Approve and drive chat tasks from the phone | done | Shares the desktop approval gate. |
| Fleet visible from the phone | done | `fleet.list` feeds the Android task list with health and status. |
| Start fleet tasks from the phone | done | `fleet.start` accepts text tasks only. |
| Pause, resume and stop fleet tasks from the phone | done | `fleet.control` works over the paired connection. Approvals and answers stay on the desktop. |

## Parallel work, automation and integrations

| Feature | Codex | Claude Code | Cline | Orbit | Notes |
| --- | --- | --- | --- | --- | --- |
| Several agents working at once | threads | background agents, agent view | Kanban, CLI | done | Task fleet runs up to 50 tasks with a shared key pool and health per task. |
| One screen for all background work | sidebar | `claude agents` | Kanban board | done | Task fleet, also on the paired phone. |
| Steer a running task | steering queue | yes | yes | done | Chat queues follow-ups for after the reply. **Add guidance** on a fleet task sends a note with its next step without interrupting the current one; the task keeps following it in every later turn. Fleet also corrects looping or drifting tasks on its own. |
| Headless or CI runs | `codex exec` | `claude -p` | `cline "…"` | done | `Orbit --task`. Uses the keys in Task fleet, including keys linked from Settings; works while the window is open; the run is not kept. Unit tests in `test/headless.test.ts`. |
| Editor extension | VS Code | VS Code, JetBrains | VS Code | skipped | Orbit is a standalone desktop app with its own diff review. |
| Cloud tasks | yes | web sessions | no | skipped | Orbit runs on the owner's computer and keys by design. |
| Phone companion | ChatGPT app | mobile app | no | done | Encrypted pairing, approvals and fleet control from the Orbit Android app. |
| Model provider freedom | OpenAI | Anthropic and its clouds | many | done | Any OpenAI-compatible endpoint, plus OpenAI, Anthropic, OpenRouter and Gemini, with no Orbit account. |
| Vim keys in the composer | yes | yes | no | done | **Vim keys in the message box** in Settings > Appearance, off by default. Insert and Normal modes with h j k l, w b e, 0 ^ $, gg G, x X, dd dw D, cw cc C S, i a I A o O. No registers, counts or undo history of its own; Ctrl+Z still undoes. |
| Spell-check in the composer | yes | no | no | done | **Check spelling as I type** in Settings > Appearance, off by default. Uses the Windows spell checker on this computer; right-click an underlined word for suggestions or to add it to the dictionary. |
| Tab completion of slash command arguments | no | yes | no | partial | Tab completes command names, `@` completes file paths, and `/model <part of a name>` opens the model menu already searched. Other arguments are free text. |
