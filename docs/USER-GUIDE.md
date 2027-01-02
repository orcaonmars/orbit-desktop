# Pagoda Desktop user guide

A local-first Windows app for model chat and owner-reviewed project work. Use your own model connection. History, checkpoints, and protected credentials stay in the Windows Pagoda profile.

[FAQ](FAQ.md) · [Choose a provider](PROVIDERS.md) · [Set up Ollama](OLLAMA.md) · [Pair Android](PAIRING.md)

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

The first launch fetches the pinned Electron runtime. Run `npm run screenshots` to capture screens with synthetic data. Run `npm run dist` to build an unsigned per-user installer and portable EXE in `release-<version>/`. Packaging uses Windows .NET Framework tools. The EXEs include the Electron runtime.

The build uses 7-Zip in Program Files when available to keep the installer under 150 MB. Otherwise it uses Windows ZIP compression, which produces a larger download.

Run `pwsh -NoProfile -File scripts/verify-dist.ps1` to verify signatures and hashes, then exercise install, launch, uninstall, and portable-cache reuse in a disposable fixture under `.cache`. The installed edition exposes **Uninstall Pagoda** in the Start menu and **Pagoda Desktop** in Windows Installed apps. Uninstall keeps chats and settings by default. The portable edition caches its app bundle by version and package hash under `%LOCALAPPDATA%\Orbit\portable`.

## Keep work and private use apart

A profile has its own keys, chats, settings, paired phones and Fleet work. Add one in **Settings → Profiles**. To switch, choose your name
at the bottom of the sidebar, then a profile. Pagoda restarts, and asks first if a reply or task is still running. Nothing is copied between
profiles. The other profiles are in the `profiles` folder of Pagoda's data folder. Deleting one moves it to the Recycle Bin.

## Pick up a draft

Reopen a chat, project or Quick Ask to continue typing where you left off. Pagoda saves unsent text locally in `orbit-drafts-v1.json` in your profile. It keeps up to 32 recent drafts, including the empty desk, plus a separate Quick Ask draft. Reopening Pagoda sends nothing from these drafts.

Sending a message or deleting its chat clears that draft. In Quick Ask, press **Ctrl+N** to start over. Temporary chats, attachments you have yet to send and unsaved Canvas edits stay in the current session.

## See diagrams and charts

Pagoda draws a `mermaid` block as a diagram and a `chart` block (Vega-Lite) as a chart, in the reply, once the block is complete. Both are drawn on this PC, without links, pictures or data from the web. Choose **Source** for the text and **Canvas** for more room.

If a drawing has a mistake, Pagoda shows where it is, with the text. Choose **Fix diagram** or **Fix chart** to send that back to the model. In Canvas, the last version that could be drawn stays below. A drawing that is too large or takes too long shows its text instead.

## Try an interactive visual

Ask for something you can move, such as an orbit with a speed slider, and it runs in the reply. In a task, the model shows it with a tool you can turn off in **Task controls**. Visuals work offline. If your PC is set to show less motion, choose **Show visual** to start one.

A visual can suggest a follow-up message. Pagoda shows you the exact text, and nothing is sent until you choose **Send this message**. If a visual has a mistake, choose **Fix visual**. A saved PDF or Word file has the visual's text, not a picture of it.

## Save a PDF or Word file

Ask for a PDF, a Word file or a document to keep, and it appears as a card in the reply. Choose **Save as PDF** or **Save as Word** there, in **Export** in Canvas, in the menu under any reply, or in the share menu for a whole chat.

Both keep headings, tables, formulas, diagrams and charts. In Word, formulas stay editable; one that Word has no equation for becomes a picture. The file is made on this PC, and Pagoda asks before it saves it.

## Save a presentation or spreadsheet

Ask for a presentation or a spreadsheet, and it appears as a card in the reply. Open **Contents** to read it, then choose **Save as PowerPoint** or **Save as Excel**. Text, tables, charts and formulas stay editable. Pagoda makes these files itself, so you don't need Office to save one.

Pagoda checks every formula first. If the model made a mistake, the card says where, and **Fix presentation** or **Fix spreadsheet** asks for a corrected version. Excel works the formulas out when it opens the file, so a preview in another app may show empty cells.

## Work in a project

The first time you open a folder, Pagoda asks whether you trust it. In a folder you open read-only, tasks only read files, and its notes, commands, skills and sub-agents are left out. Choose **Read-only** above the chat to answer again.

Choose **New task**, open a folder and ask for a plan. Plan can inspect files and changes nothing. A finished plan shows its steps in a card. **Run plan** switches the task to Act and lets it edit files in the folder without asking. **Run, asking before edits** asks first. **Keep planning** sends what you want changed, and **Edit plan** lets you change the text yourself. You can also switch between Plan and Act yourself with the mode menu in the message box or with Shift+Tab. File writes show a diff and commands show a preview by default. The permission menu beside it sets how much a task may do: **Ask first**, **Auto-edit** for file edits without a question, which Pagoda remembers for the folder, or **Full access** for edits and commands, for this task until Pagoda closes. Open **Task controls** to allow, ask about or deny individual tools. Risky commands always need approval. File restores also require review.

Answer a request with 1 for yes or 3 for no, or write what Pagoda should do instead. For some commands, 2 allows the same command in this project for a while. The bar over the chat lists these, and a click on one ends it. Settings lists them for every project.

In Act, the agent can propose any PowerShell command. It runs in the task folder with secret environment variables removed, and you can stop it at any time; it stops on its own after 10 minutes. Pagoda labels risky commands, such as deleting folders or using paths outside the task folder, with **Risky** and the reason, and asks a second time before running them. Commands that ask for administrator rights are blocked.

Pagoda never runs some commands, whatever you, a paired phone, a hook or Full autonomy approves:

- shutting down or restarting the PC
- changing disks, partitions, startup settings, system services or the firewall
- deleting folders outside the project, or emptying them one file at a time, and deleting the project's `.git` folder
- `git push --force`, `--force-with-lease` or `+branch`
- `git reset --hard` and `git clean -fdx` in the main copy of a project
- `git reset --hard` in a separate copy on a branch others may use, after switching to such a branch, or in an external tool with an unknown working folder
- deleting registry keys under `HKLM`
- running a download, such as `curl … | sh` or `iwr … | iex`
- PowerShell `-EncodedCommand`
- reading `.ssh`, cloud sign-ins, browser profiles or the system's saved passwords

Pagoda checks every part of a line, including chained and nested commands. Change the list under **Settings → Commands Pagoda never runs**. Add a pattern such as `npm publish` or `* --prod`; it matches from the start of a command, and `*` stands for any text. To remove a default, type `REMOVE`. Pagoda then asks every time instead.

Other commands need your yes for that exact command, whatever your permissions say: deleting containers, images or volumes, `kubectl delete`, `DROP` and `TRUNCATE` in a database client, a migration reset, `git clean -fdx` in a separate copy, moving or renaming `.git`, a delete that goes through a folder Pagoda can't identify, and anything Pagoda can't read. The question says what the command would do and shows it again, with **Cancel** selected. Where nobody can answer, Pagoda refuses and says why. That covers Fleet, scheduled tasks, the command line, hooks, a run's checks and the programs that start tool servers. A task can then continue another way.

This is a safety net, not a sandbox. Pagoda reads the command line. It can't see what a script, a build step or a program does once it runs, or what an external tool does with its input. An empty label doesn't mean a command is safe.

Approved PowerShell commands, in Act and in Fleet, run at Windows' low integrity level. The command and every program it starts can read files, but they can only change, move or delete what is in the task folder and in Pagoda's own sandbox temp folder. They can't touch your other files, the registry or other programs. Programs in the sandbox start and read each other as usual, so test runners such as Vitest, Jest and `node --test` work. They get a desktop of their own, so a window a command opens stays out of sight and can't see or type into yours. The first sandboxed command in a folder labels it for the sandbox, which can take a moment in a large project. Temp files and the npm and pip caches go to the sandbox folder; tools that write caches or settings elsewhere may fail. It needs no administrator rights. Commands don't run in a whole drive, your user folder or a Windows folder, as that would open all of it to them; open the project's own folder. Commands can read the project's `.git`, `.orbit`, `.claude` and `.agents` folders but never change them, so commit from the Changes panel or in your own terminal. In **Ask first** and **Auto-edit** the network is off for commands, except when the card says **Network on**; [what that covers](SECURITY.md#tasks-and-input) is in the security notes. If a command fails without the network, the model can ask for it again with the network, and you decide. In Fleet and with Full access the network is on. Trusted project hooks run the same way; the built-in read-only inspections don't need it.

If your model does not support native tool calls, choose **Text block fallback** in the connection settings.

To go back, open **Rewind** on one of your messages. Each choice says what it would change before you pick it. **Rewind chat only** removes that message and everything after it and puts its text back in the composer; the removed turns stay as an earlier version you can reach with the version arrows. **Undo file changes only** restores the files changed after that message, newest first, through the usual restore review. **Rewind chat and files** does both. **Branch from here** leaves this chat and your files alone and opens a copy that stops just before the message. Changes made by commands aren't undone. If a file is in a newer Git commit, or you changed it yourself since, Pagoda leaves every file as it is and offers a branch instead. Rewind is unavailable while a reply is streaming or a review is pending. In a temporary chat you can rewind but not branch.

Steps that only read files, list folders or search come together in one row, such as **Explored 6 files**; open it to see each one. `Ctrl+O` shows every step with its output, and hides them again. The same choice is in the chat's menu in the sidebar. A model can ask for several steps in one reply. Pagoda reads files side by side, and makes changes and runs commands one at a time, in order. Each step follows your permissions and asks you by itself if it has to. If you say no to one, the steps after it in that reply don't run. A command shows the first and last lines of its output, and how it ended if it failed or took a second or more. **Show all** opens the rest. A step that failed and worked later says **Corrected since**. When the same error comes back a third time, the step says so and offers **Tell it what to do**, with **Stop** while the task runs. Edits come together as **Edited 3 files** with the number of added and removed lines; open it for the changes in each file. Long unchanged parts are folded behind **⋮**, which shows them.

When a task that changed files ends, a card under the reply says **Done** with a **Review changes** button. A task you stopped shows only the files it changed. Either one opens the review, where you can look through the last turn or all changes of the chat. **Keep** (`K`) marks a change as seen, and **Undo** (`U`) takes it back out of the file. Undo works for one change, or for all that are left. Click a line number or **Comment** to write a note, then send your notes to Pagoda in one message. You never have to answer: a change you leave alone stays. Pagoda won't undo a change in a file that was edited after it.

The agent keeps a checklist above the task as it works. It pauses after 50 steps without an approval and asks you to continue. Once half of the model's context is used, a ring next to the send button shows how much, such as **62%**. Near 80 percent, Pagoda summarizes older work in a task so it can continue; select the ring or type `/compact` to do it sooner. At 90 percent a line above the message box offers **Summarize and continue** or **New chat with summary**, which leaves this chat as it is. Ollama and LM Studio often load a model with less context than it can take, and drop the start of a longer chat without saying so. Pagoda asks them what they loaded, shows it in the model menu, and tells you before a chat gets longer than that. When a chat is still too long, the oldest messages stay behind, and a line under the reply says how many. In a summarized chat, **Show originals** brings the earlier messages back into view. The full history stays in the chat.

### Commands and mentions

Type `/` to browse commands. `/clear` starts a new conversation and keeps the current one. `/model`, `/plan`, `/act`, `/status` and `/compact` control the task. Type part of a model name after `/model`, such as `/model mini`, to open the model menu already searched. The menu starts with the five models you used last and your favorites; the star beside a model adds it. Known models show what they are good for and their standard price, and models that can think longer have **Effort** at the bottom. Use `/controls` to choose a reply style, set reasoning effort for a supported model, or enter a planning or fallback model ID on the current provider. Pagoda tries the fallback once on HTTP 429 if no output has arrived.

Use `/fork` to copy a saved chat, `/export` to save Markdown, and `/recap` or `/side your question` to get an answer outside the transcript. During a reply, press Enter to queue a text follow-up, up to 10 per chat, or Ctrl+Enter to stop the reply and send it now. The queue shows above the message box, where you can edit, remove or send each one. A task takes the next one between two steps. Press the Up arrow in an empty message box to take the last one back. A message sent from a paired phone while a task works joins the same queue. Queued follow-ups are saved with the chat: if Pagoda closes or crashes, the reply continues when it opens again and the follow-ups send after it. In Act, `!` followed by a command opens a review card.

#### Make a picture

In a chat, type `/picture` and a description, or choose **+ → Make a picture**. You need an OpenAI or Google Gemini connection with your own API key. Choose the image model, shape and detail, and Pagoda shows about what the picture costs. Nothing is sent until you choose **Make picture**, and then only the description is. Pagoda sends one request and never repeats it by itself. **Try again** shows the price first and keeps the earlier picture.

The picture is labelled as an illustration made by AI and stays on this PC. Select it to see it larger or save a copy. Chat models get neither the picture nor its description. If a request is stopped or lost, the chat says that the service may still charge for it.

#### Your own commands

Save a custom command as a Markdown file in `.orbit/commands` in a project or in the `commands` folder in Pagoda's data folder. The file name becomes the command. The optional first line `description: ...` sets the menu text. Use `$ARGUMENTS` where the words after the command go.

#### Skills

A skill is a folder with a `SKILL.md` file, in `.orbit/skills`, `.agents/skills` or `.claude/skills` in a project, or in the `skills` folder in Pagoda's data folder. If a project has the same name in more than one, `.orbit` comes first, then `.agents`. Front matter `name` and `description` set the menu entry; the folder name is used when `name` is missing. Skills appear in the `/` menu next to your commands. Choosing one sends its instructions with that message only. In a task, the model also sees each skill's name and description and can read a skill when it fits the request; the transcript shows **Read the … skill** when it does. To stop that for a task, set **Read a skill** to Deny in Task controls. Pagoda never runs scripts or other files in a skill folder. Project skills are read only in a task with that folder. Links, junctions and files over 32 KB are skipped, and a command or built-in with the same name takes priority.

#### Sub-agents

A sub-agent is a Markdown file in `.orbit/agents` in a project, or in the `agents` folder in Pagoda's data folder, with `name` and `description` in front matter and its instructions below. In a task, the model can hand a sub-agent one self-contained question with the `delegate` tool, and **Ask a sub-agent** in Task controls decides whether that needs your approval. It asks by default, because the question and any files it reads go to a model provider. An approval only runs in the folder, mode and connection the request was made in; if one of them changed, the model has to ask again. If the task lets the model read files without review, the sub-agent can also list, read and search the task folder before it answers. A sub-agent never changes files or runs commands.

#### Plugins

A plugin is a folder that adds skills and sub-agents. It holds an `orbit-plugin.json` file with `name` (lowercase letters, digits and dashes), `version`, `description` and an optional `publisher`, then skills in `skills/<name>/SKILL.md` and sub-agents in `agents/<name>.md`, written as above. A plugin is instructions only and never runs code: Pagoda copies those Markdown files and leaves every other file behind.

Open **Library**, then **Plugins**, and choose **Add a plugin folder**. Pagoda shows what the plugin adds before you install it. Read the instructions first, because a model follows them in your tasks. Pagoda installs exactly the files you reviewed into its data folder and checks them each time it uses them. If they change, the plugin switches off until you install it again. To update a plugin, add the new folder; the review shows the version it replaces. Plugin skills and sub-agents follow the same Task controls as your own, and your own skills and sub-agents win over a plugin's with the same name.

#### Web pages

Turn on **Let tasks open public web pages** in Settings, under Files and commands. In Act, Pagoda can read public pages in a private browser. Each task has its own temporary session. It starts without your sign-ins or cookies. Close the last tab, press Stop or turn off browsing to discard the session. Fleet also closes a task’s tabs when you pause or remove it, or when the task finishes. Idle browsers close after ten minutes.

Pagoda asks before opening a page unless you allow page opens in Task controls. The page stays open, with numbered controls for models that use text. A click, entry or menu choice still needs its own review. Scrolling, waiting, going back, switching tabs and closing don't ask. Password entry, file uploads and private addresses are off limits. Pages also open behind Clash and similar VPNs, with [an extra check](SECURITY.md#public-web-pages).

**Read a chart or layout.** In a desktop Act task, ask an image-capable model to read the visible part of a public HTTPS page. Choose **Preview on this PC**. Check the picture, model and destination, then **Share once** or **Reject**. This captures just the private tab, not your desktop. Previews expire after 90 seconds. Pages with private fields, filled text boxes or embedded documents may only offer a text reading. Images from other sites can be missing. The picture is not saved to the task. Its description becomes part of the task, just like a text reading.


Type `@` and a file or folder name in a task to attach it from the task folder. Files are sent as text and folders as a list of their contents, up to 8 per message. If the model can't read the images you sent, the reply says so and offers **Switch model** and, in a chat, **Remove images**, which sends the same words without them.

### Notes for Pagoda

Pagoda reads personal `ORBIT.md` notes from its data folder, then enabled `ORBIT.md`, `AGENTS.md`, `CLAUDE.md` and `.clinerules` files from parent folders down to the workspace. Discovery stops at the repository root, before entering a parent home or filesystem root, or after 12 folders. Of a long file, Pagoda sends the first 24,000 characters. Fleet tasks in a folder on this PC get the same notes, up to 8,000 characters in all. To scope a rule, add `paths: [src/**/*.ts, test/*.ts]` between `---` lines at the top. Pagoda matches these globs against mentioned paths and recent tool paths. Use `/init` to draft a project file.

### Project hooks

Open **Task controls** to inspect and trust the commands in `.orbit/hooks.json` for one task. Hooks run in the workspace at the same low level as approved commands: they can read files and use the network, but write only in the task folder, except its `.git`, `.orbit`, `.claude` and `.agents`, and in Pagoda's sandbox temp folder. Review referenced scripts before trusting them. A hook can't run a command that Pagoda [blocks or always asks about](#work-in-a-project). Editing the command configuration invalidates trust. A change to a script's contents alone does not.

```json
{
  "PreToolUse": [{ "command": "node", "args": [".orbit/check.mjs"], "timeout": 5000 }],
  "Stop": [{ "command": "node", "args": [".orbit/finish.mjs"] }]
}
```

Commands receive one JSON line on stdin. `PreToolUse` receives `event`, `tool` and `input`. Return `{"block":true}` to block the step. `Stop` receives `event` and `text` when a reply would end the run with automatic continuation enabled. Return `{"continue":true,"message":"Check the test results"}` to request another turn within the continuation limit. Otherwise write no output. A timeout is in milliseconds, from 100 to 30000, and defaults to 10000.

### Keys

Use Ctrl+K for the palette, Ctrl+N for chat, Ctrl+Shift+N for a task, and Ctrl+L for the message box. Esc stops an active response.

Pagoda notifies you about a chat or task that is not on screen, and for three things only: it needs you, it is done, or it failed. A question waits six seconds before Pagoda calls you, and only runs of 20 seconds or more report their end. Choosing the notification opens that chat or task. With Pagoda in front, the same words show at the top of the window for 30 seconds. **Notification sound** in Settings > General is off until you change it.

Settings > Appearance has the text size, from 85% to 200%, and under **Advanced** the size of code, from 12 to 16 px. Turn on **Always show thinking** to see what a model thought before each reply without opening it.

To underline misspelled words as you type, turn on **Check spelling as I type** in Settings > Appearance. It uses the Windows spell checker on this computer. Right-click an underlined word for suggestions, or to add it to the dictionary.

If you prefer Vim, turn on **Vim keys in the message box** in the same place. Escape switches to Normal mode, where keys such as h, j, k, l, w, b, x, dd, dw and cw move and edit, and the caption says **Normal mode**. Press i, a, A or o to type again. Enter still sends, and the next message starts in Insert mode.

The Library accepts prompts, assistants and chat backups from Pagoda on Android.

## Use Pagoda from your phone

Pair [Pagoda for Android](https://github.com/orcaonmars/Orbit) to watch Fleet tasks, start a text task, send guidance, answer a question or stop work. A question is tied to the exact request you saw. If it changes, refresh before replying. Requests from an agent program can be answered on a phone that supports them, when it can show the whole request. Other Fleet approvals stay on the PC. Keep pairing codes private.

Follow [Pair Pagoda Desktop with Android](PAIRING.md) to connect on your local network
or a private Tailscale network. On Android, choose **Pagoda Desktop** from the sidebar
profile menu. Use **Revoke** on the PC to remove a phone.

### Keep chats in sync with your phone

This is off by default. On the PC, open **Phone** and turn on **Sync the chats I choose**, then tick the chats. In Pagoda on Android, open
**Pagoda Desktop** and turn on **Sync chosen chats with this PC**. You can also choose a chat on the phone.

While Pagoda is open on both, a new message or reply shows up on the other device a moment after it is finished. Only the words go over the
encrypted link, never through a server. Files are named but stay where they are, and so do keys, instructions and tasks. If you wrote on both
devices while they were apart, nothing is lost: the other version is behind the arrows next to the message.

To stop, untick the chat. Both devices keep their copy, and deleting a chat on one never deletes it on the other. Every paired phone with
sync turned on gets the chosen chats.

### Use this PC's models on your phone

This is off by default. On the PC, open **Phone** and turn on **Let paired phones chat with these models**. Keep LM Studio (with its local
server on) or Ollama open. In Pagoda on Android, open the model menu and choose a model under your PC's name.

The chat goes over the encrypted link, and Pagoda keeps no copy on the PC. LM Studio and Ollama may keep their own logs. Away from home, connect both devices to your Tailscale network and
turn on **Also accept phones on my Tailscale network** before you pair. The PC must be awake with Pagoda open. The models see only the words
of the chat: no photos, files or tools.

## Change settings in plain words

Turn on **Settings agent** in Settings or on the Fleet **Lead** tab. Then write what you want, such as “When my first model runs out, use my OpenRouter key”.
Your current model reads the request, and Pagoda shows a card with each setting before and after. Choose **Approve**, **Edit** or **Decline**.
An edit comes back as a new card, so you always approve exactly what you see.

One request can change up to 20 settings. They come on one card, and one **Undo** brings all of them back. It can change:

- language, looks, fonts, sound, sidebar and keys for **Quick ask** and **Snip to ask**
- what models know about you, your assistant, reply style and memory
- the model for new chats, the model menu and the whole provider relay
- silent replies, reading files without asking, web pages and your own blocked commands
- Drive for tasks, the apps Drive may use, its tray icon and shortcut
- Fleet tasks at once, Full autonomy, phone access and update checks

It can't change keys, its own switch or level, trusted folders, the built-in blocked commands or paired phones. Plugins, MCP servers and permissions of single tools also stay in Settings.

**Apply without asking** starts at **Nothing**. You can let it apply low risk, or low and medium risk. Pagoda works out the risk, not the model:

- **Low:** language, looks, sound, sidebar, shortcuts, reply style and the order of the model menu.
- **Medium:** memory, what models know about you, fewer apps for Drive, more blocked commands, a silent reply's wait, a model or relay that adds no cost, a lower daily amount, and turning a permission off.
- **High:** a model or fallback that can cost money or leaves this PC, automatic switching, a new or higher daily amount, sending more of a chat along while Pagoda switches by itself, and turning on a permission, Drive for tasks or Full autonomy. Also more apps for Drive, fewer blocked commands, more Fleet tasks at once, phone access and update checks. High always asks.

Words you paste always wait for your answer. **Change log** lists the last 100 changes, each with **Undo**. Undo leaves a setting alone if you changed it again later.

#### Automatic switching

For a chain, name the steps in order: “Try my first OpenRouter key, then the second one, then LM Studio. Switch by yourself, for at most $2 a day”. Each step is a saved model with its own key, up to five.
Save a key under **Models** first. Two saved keys with the same name and model get a number in saved order, such as “OpenRouter (2)”. Two keys at one service need automatic switching.

You can also ask for it here, such as “When LM Studio is down, switch to OpenRouter by yourself, for at most $2 a day”. One card shows the order, **Switch automatically** and the
most it may cost per day. Without an amount, Pagoda only switches to models that are free. A later change to the order keeps the amount and the other choices.
Turning the relay off drops them, and **Undo** brings all of them back. Unless you turn on automatic switching, the relay shows what it will send and asks before each switch.

### Answer a settings change from your phone

This is off by default. On the PC, open **Phone**, then **Network and task access**, and turn on **Allow answering settings changes from my paired phone**. It needs an Android version that supports it. A phone that is already connected has to connect again.

A change that waits on the PC then also appears on the phone, with each setting before and after. Choose **Approve** or **Decline** on either one. The first answer counts. High risk needs a second yes on the phone.

You can ask for a change or edit one only on the PC. Turning on Full autonomy, and any change the phone can't show in full, can only be declined on the phone.

## Task fleet

### Models for a lead run

The lead keeps a small or closely connected goal as one task, and says why in the decision log. It splits a goal only into parts that can be done and checked on their own.

In the **Lead** tab, open **Worker models** to list up to six models the workers may use. The lead gives each task one of them, with a role, a reason and a rough cost, before anything starts. Pick **Cheapest that works**, **Balanced** or **Best results** to guide it, and set a price ceiling to refuse models above it. Pagoda offers the same choices the next time you open that project.

- Change any task's model on the plan, or write what you want, such as “use the cheaper model for the tests”, and ask for a new plan.
- Change the model of a task that is already working. The new model takes over in the same copy when the current reply ends.
- After two failures, a task moves to the next stronger model on your list. If that could use more than the task's share of the cap, Pagoda asks you first. It also asks before a task that was given to a model on this PC moves to a hosted one. In Full autonomy it goes on, the log says so, and the cap still holds.
- If the lead's own model hits a limit, runs out of credits, has its key refused or is unavailable, Pagoda first tries that provider's other keys, then the next model on your list. The decision log says which model leads now and why. Every request counts toward the same cap. A lead on this PC never moves to a hosted model this way.
- A model from a different maker checks each result when your list has one. Every provider on the list can receive task files or changes.

Costs are estimates from standard prices, and a model without a known price says so. If you list an OpenRouter model, Pagoda reads OpenRouter's public model list for prices and abilities. That request contains no key or project data.

### Use free models on your PC first

When the list has both a hosted model and one from Ollama or LM Studio, tick **Use local models where possible**. The lead then gives scouting, tests and documentation to the local ones, unless you ask for another model. If a local model fails a task twice, Pagoda asks before a hosted model takes over, because that provider then receives the task's files.

Pagoda asks Ollama or LM Studio about each local model when you start. It counts only if it supports tools and has a context of at least 32,000 tokens. Ollama often runs with less: raise the context length in its settings. If no local model passes, Pagoda says so and the run doesn't start. Ollama's cloud models, with names ending in `cloud`, run on Ollama's servers, so a lead run doesn't accept them.

### Race models on one task

When a run may use two or more models, open **Race this task** on the plan and tick one or two more. You can also ask for it in words when you request a new plan. Each model does the task in its own copy, and every version counts toward the run's cap.

When all of them finish, Pagoda shows the versions side by side with their cost, time and changes. Run your build and test commands on each if you like, then choose **Keep this version**. The others are left out, and tasks that waited continue from the version you kept. If only one model finishes, Pagoda keeps that one. In Full autonomy the lead chooses and logs the reason.

If something on your PC, such as another program using the project's Git files, keeps the chosen version from joining, Pagoda tries again a few times. Then it shows the reason and waits: keep the same version again, or choose another. In Full autonomy the run pauses instead, and **Continue** tries the same choice again.

### Mix providers in one run

Each model on the list has its own provider, so one run can use, for example, an Anthropic lead, OpenAI and OpenRouter workers, and a free model on your PC. Add a key for each provider in **Settings → Fleet keys** first. You can name a model or a provider in the goal, such as "use OpenRouter for the tests".

Pagoda knows standard prices for common OpenAI, Anthropic and Google models, and OpenRouter reports the cost of each reply. For any other hosted model, such as one from Mistral, Groq, DeepSeek or xAI, Pagoda asks for its input and output price and uses that for estimates and the spending cap. The line under each reply shows the cost and size of that reply, such as `$0.004 · 7.2k tokens`. Point to it for the rest. Replies from a model on your own PC don't show it. Copy both from the provider's price page. If they are too low, the cap will be too. A custom server can't be used in a lead run yet.

### See which models work for you

After a lead run, the **Lead** tab shows **How models did on this PC**: how many results were accepted, races won, and the average cost and time, for each model and role. Only names and totals are saved, never a goal or a file.

Once a model has at least three results at one kind of task, the lead sees them when it plans, and the decision log says so. They are a hint: what you ask for comes first. **Reset results** clears them.

### Guide a lead run and try again

While a run works, open **Guide the work**, write what should change and send it to all unfinished tasks or to one. A worker reads it before its next step, and one that was about to finish takes another turn for it. Workers that start later and the model that reviews their results get it too. Finished tasks stay as they are: ask for a change to those when the run is ready. Guidance sends no request of its own, and it stays listed on the run.

If a run ends with tasks that failed or were skipped, or you stopped it, choose **Try unfinished work again**. You can add what should be different. Accepted work stays on the run's branch and isn't paid for again. New attempts count toward the same cap. If you stop that attempt, a result that was finished before is still there. When no plan was approved yet, the lead makes a new plan, which waits for you as usual.

A paired phone can do both, unless a paid request was cut off before the run ended. Trying again could then be billed twice, so it needs you at the PC, where Pagoda names those requests first. A run with Full autonomy that is tried again from the phone goes on without it.

### Spending limits for a lead run

The cap covers the whole run, including the lead's own requests. You can also set a cap for each worker. When a worker has used 85% of its cap, or the run 85% of its own, Pagoda pauses that worker between replies and asks you on the PC and on a paired phone. Let it continue with the amount shown, choose a cheaper model, or leave the task out. If continuing needs a higher cap for the run, the button names that amount too. The last reply before a pause can end past the 85%. Before each reply Pagoda sets aside the most it can cost and limits its length to fit, so with a small cap and an expensive model a reply can be cut short, or not start at all. A model whose price Pagoda doesn't know beforehand can pass the cap by its last reply, and so can an xAI model, because its hidden thinking has no limit. The panel before the run names those.

In Full autonomy Pagoda doesn't ask. Work stops at the cap you set.

**What this run cost** lists planning, workers, reviews, comparisons and answers by model. Reported costs and unknown ones stand in separate columns. A cost is unknown when a reply was cut off or came without usage: the provider may still bill it, so Pagoda holds an amount for it and counts that toward the cap. That amount is Pagoda's estimate, not a bill. The provider's own account page has the final figure. **Answered by** shows the model name the provider sent back, which can be more exact than the one you chose, or **Not reported** when it sent none.

### Save a run record

**Save run record…** writes one Markdown file about the run: the goal, who started, approved, applied and undid it, the models that were asked and that answered, how each worker ended and why, the checks, the cost, whose account pays, and every decision with its time. It never contains command output, changed files or the project's folder. Pagoda hides the keys, email addresses and file paths it recognizes. When in doubt it hides more, so a few ordinary words can be missing too. Web addresses in text from a model are shown as code, not as links. Pagoda can still miss some private text, so read the file before you share it.

### Reviews and fixes

A second model reads each result before it joins the others, from a different maker when your list has one. It can't change files. If it finds problems, a worker fixes exactly those in the same copy, for up to two rounds. After that the task starts over, and the decision log shows every finding.

If Pagoda closes while a finished result is being reviewed, **Continue** reviews it again instead of paying a worker to redo it. A paid worker that was between replies, at its cap or waiting for you hands over: another worker continues from the files it left. A worker that was in the middle of a reply starts again from the accepted work, and so do a scout, a worker on your own PC and a task whose copy is gone or was changed into a link to another folder.

If a paid request was under way when Pagoda closed, such as a review or a worker's reply, the run names it and warns that sending it again may be billed a second time. Pagoda sends it again only after you choose **Continue** on the PC, also in Full autonomy. One **Continue** covers the whole list. If you turned Full autonomy off, a comparison or an answer is yours to make, so Pagoda doesn't send it again. The decision log still names it, because the first request may be billed. Models on your own PC don't need this.

A paid worker can also be between replies when Pagoda closes. Nothing was cut off then, but its earlier replies are paid for, and another worker costs more even when it continues from the same files. The run lists these workers too, with what all workers of that task had already spent, and says **unknown** when a cost never arrived. That amount is already in the run's total. Pagoda waits for **Continue** on the PC here as well, also in Full autonomy. A worker that had sent nothing and finished work that only needs its review are not listed as already paid.

When the run is finished you can still open **Ask for a change**, pick a task and write what to do. If your build or tests failed, Pagoda offers to include the end of that output. The worker starts from the finished result, its change is reviewed like any other, and the run's cap still counts. If it fails or you stop it, the finished result stays as it was. Run your checks again afterwards.

You can also comment while you review the changes. Click a line number in the new file, or choose **Comment** under it. The task that changed the file gets your note.

### What became of each worker

Open **Workers on this task** under a task to see every worker that worked on it: the model, the commit it started from, how it ended and why. Accepted work shows the commit that holds it. Pagoda keeps the last 20 for each task until you clear the run. Costs are listed for the run, not here.

### Unfinished work in a result

A run can finish even when a task failed, was left out or changed nothing. **Review changes** and the Windows prompt name those tasks, so you can ask for a change or apply the rest. They also name a task that was finished before another task it builds on changed.

**Clear and plan another** deletes the copies of workers whose changes never joined the result. If any hold changed files, Pagoda first lists them by task, with their folder, and asks. If a race was stopped before a version was kept, Pagoda lists the finished versions too, each with the Git command that keeps it. The branch with the accepted work stays.

Workers that share a folder take turns, so neither misses the other's change.

### Approve finished work from your phone

This is off by default. On the PC, open **Phone**, then **Network and task access**, and turn on **Allow approving candidates from my paired phone**. It needs Fleet access and an Android version that supports it.

A paired phone can then read every change in a finished run, send work back with a note, or approve it. Approving applies the result to your project's current branch on the PC without another prompt there. It works only if your checks pass, or the project has none, and only when the phone could show the whole change. Pagoda never pushes, and the run's decision log shows what came from the phone.

### Start from a screenshot

Share a screenshot of a bug with Pagoda on your phone and choose **Fix on my PC**. The phone shows which project, models and cap are used, and which one model gets the picture. It needs a project in which you started a goal on the PC before, with at least one model that reads pictures.

Pagoda on the PC makes a smaller copy without location or other hidden details. That one model describes what it shows, which counts toward the cap. The lead, the workers and the reviewers get only this description, never the picture. If that model can't be reached, the run stops, and the picture isn't sent to another one. Pagoda deletes its copy as soon as the description is saved, or when you clear the run.

The plan shows the description, on the PC and on the phone. Check that it names the right problem before you approve. Crop out anything private before you share the picture.

### When your branch changed the same files

You can keep working while a run is going. When you apply its result, Pagoda adds it on top of your newer commits. If you both changed the same file, Pagoda never mixes the two versions by itself. It lists the files and offers **Redo these on my version**: your version stays, and a worker makes its change again on top of it. It gets up to 16,000 characters of the earlier change. If you stop this, the result says which part is missing, and **Try unfinished work again** goes on with it. Everything else that was finished comes along as it is. The new work is reviewed like any other and counts toward the same cap. Your branch changes only when you apply the new result.

If the worker fails, the run is ready without that part and says so. Choose **Try unfinished work again** to give it another go. A phone that may approve finished work can start this too.

### From a GitHub issue to a pull request

This uses GitHub's own program, [gh](https://cli.github.com). Install it and sign in once with `gh auth login` in a terminal. Pagoda never sees that sign-in.

To start, open **Task fleet → Lead**, choose the project folder, then **Start from a GitHub issue…** and pick one. Its text becomes the goal. Anyone may have written it, so read and change the goal before you start.

When the work is finished, **Prepare a pull request…** shows what would leave your PC: the repository and who can read it, the branches, every changed file, your own commits that aren't on GitHub yet, the names and email addresses in the commits, and files that may hold keys. Edit the title and description, choose **Push to GitHub…**, and answer the prompt on the PC. Nothing is pushed before that yes.

- Pagoda pushes one branch, `orbit/lead-…`, to the remote `origin`, without your Git hooks and never with force. With a remote named `upstream`, issues and the pull request belong to that repository and the branch goes to your fork.
- The pull request goes into the branch your project is on if GitHub has it, or else into the repository's default branch.
- If you ask for a change afterwards, **Update the pull request…** adds the new commits after the same review.
- The review works once, for five minutes. A paired phone and Full autonomy can't push.

### Merge pull requests

Open **Task fleet → Pull requests**, choose **Add a project…** and say yes in the prompt. You do this once for each project. It uses the same `gh` program and sign-in as above. Pagoda asks GitHub when you choose **Show open pull requests** or **Refresh**, and while it works on one.

Each open pull request shows its checks, conflicts and reviews. Then choose:

- **Merge…** when everything has passed.
- **Merge when checks pass…** while checks are still running. Pagoda looks every 30 seconds, for up to 6 hours, and merges once all of them have passed. Keep Pagoda open.

Both ask you in a prompt on the PC that names the commit. Your yes is for that commit only: if someone pushes another one, Pagoda stops and says so. It also stops when a check fails, when no check starts within 10 minutes, and when a review or a rule of the repository is in the way. After a restart, choose **Continue** to go on.

#### Fix failed checks

Open **Fix failed checks** under a pull request, choose a model and how many attempts it gets (3 at first, 5 at most), then **Start the fix**. Pagoda reads the end of the failed GitHub Actions logs and starts a Fleet task in a separate copy of the pull request's newest commit. Edits in that copy don't ask. Commands do, under **Tasks**.

When the task is done, choose **Review changes**. You see every changed file, and which of them decide what the checks do or may hold keys. Then choose:

- **Push to GitHub…** to add the fix to the pull request's branch as one commit, after a prompt. Pagoda waits for the checks again and starts the next attempt if they still fail.
- **Ask for a change** to send it back with a note. Nothing is pushed.

Pagoda stops when the checks pass, when the attempts run out, or when someone else pushes to the branch. It doesn't merge here. Pull requests from someone else's fork can't be fixed this way, and checks that run outside GitHub Actions have no log Pagoda can read.

#### Merge several in order

Open **Merge several in order**, add pull requests in the order you want and choose **Merge in this order…**. They all have to go into the same branch, and a list holds up to 20. One prompt names every pull request with its commit. Then Pagoda takes them one at a time:

1. It brings the newest target branch into the pull request's branch and pushes that. Git does this without a model when there are no conflicts.
2. It waits for the checks and merges.
3. It waits until the checks of the target branch have passed before it starts the next one.

**Let a model fix failed checks and conflicts** starts a Fleet task for either. You review each result before it is pushed. For conflicts, the review shows the files against the version with both sides marked. **Ask me before each merge** adds a prompt for every merge.

Pagoda stops and says why when a check fails and no model may fix it, when a review or a rule is in the way, when someone else pushes to a pull request in the list, or when the target branch fails. **Continue** goes on from the same place. If the target branch had no checks at the start, the prompt tells you that Pagoda can't confirm it. This needs Git 2.38 or newer.

#### Allow a push or merge from your phone

This is off by default. On the PC, open **Phone**, then **Network and task access**, and turn on **Allow pushes and merges from my paired phone**. It needs Fleet access, the project's own folder shared with your phone, and an Android version that supports it.

Without it, the phone shows the work but can't answer. With it, you can read a waiting fix or conflict solution in full and push it, or allow the next merge of a list, without another prompt on the PC. The first answer on either one counts. If the phone can't show the whole change, or a file may hold a key, allow it on the PC. The decision log shows what came from your phone. Finished Fleet lead runs are still pushed only on the PC.

Pagoda never forces a push, never uses admin rights to get past a check or a rule, and never deletes a branch. If your repository deletes merged branches itself, the prompt says so.

### One goal in several projects

When a goal needs changes in more than one project, such as an API and the app that uses it, choose the first folder and open **More projects for this goal**. Add up to three more, and write what each one does. Every folder must be the root of its own Git project.

- Each project gets its own run: a plan you approve, its own branch, checks, review and pull request. Pagoda works on one project at a time and starts the next only when you choose **Start this project**. You can change its part first.
- The models of a run hear the names of the other projects, their parts, and which tasks and files the finished ones changed. They never get another project's file contents. The plan shows that text before you approve it.
- One spending cap covers all projects. If a run fails or you stop it, **Start this project again** plans it anew, and what it used still counts.
- **Show this run** brings back a finished project, so you can wait until all are done before you apply any. Applying and undoing work for each project on its own. Pagoda doesn't test the projects together.
- Clearing the run clears all projects. Branches with accepted work stay.

A paired phone sees the project that is on view on the PC, and only if you shared its folder.

### Undo applied work

After you apply a run, its **Lead** tab has an **Undo** button until you clear the run. Pagoda shows every file that would change. **Undo on my branch…** then asks once more in a Windows prompt.

- Undo adds one new commit that takes out what applying brought in. Your history stays, nothing is pushed, and commits you made since are kept.
- Switch the project to the branch you applied to, finish any merge or rebase, and commit or move your own changes to the same files first.
- If later commits changed other parts of the same files, the review lists those files and the Windows prompt names them. Those later changes stay.
- If later commits changed the same lines, Pagoda names the files and changes nothing. Take those parts out yourself.
- The review works once, for five minutes. If your branch moves in between, review again.
- For a run applied with an older version, Pagoda looks for proof in Git. If Git doesn't show how the work got into your branch, for example because you merged it yourself, Pagoda says so and offers no undo.

You can undo a run once. The run and its decision log then say so. To bring the work back, revert the undo commit in Git. Undo asks no model and costs nothing. Only you can start it, on this PC: not a paired phone, and not Full autonomy.

### The review of all changes together

The plan gives each task that changes files 1 to 3 points that say when it is done. The worker gets them with its task, and the reviewer sends back a result that misses one.

Each worker's result is reviewed on its own. When two or more tasks changed files, the lead then sends one more request with all of the changes, to find parts that don't fit together. A model that did none of the work reviews it when the run allows one. The request stays inside the run's cap.

- It is advice. Its answer appears above the final review, and you can still apply the result or send work back. If it found problems, the Windows prompt says so, and a paired phone can't approve the result.
- After you send work back and the result changes, Pagoda reviews the whole again.
- If the cap is used up, the request fails, or you stop the run during it, the result is ready all the same. Pagoda then says that nobody reviewed the whole.
- A very long change is read only in part, and Pagoda says so. If Pagoda closes during this review, it isn't sent again.

### Test the result before you apply it

When a run is ready, **Test the combined result** lists build and test commands. Pagoda suggests them from the project's files. Edit the list, one command per line, and choose **Run checks**. Pagoda combines the finished work with your branch as it is now, in a separate copy, and runs the commands there in order. It stops at the first failure and shows the end of that command's output.

- Once you have run checks for a project, its results can only be applied after they pass. If your branch gets a new commit, run them again. **Turn off checks** removes the rule for that project.
- The checks run in Pagoda's command sandbox, where [some Node test tools can't run](TROUBLESHOOTING.md).
- The copy starts without installed packages, so begin with an install command if your project needs one. Each command can take up to 20 minutes.
- Checks run code the workers wrote. Pagoda's command sandbox limits what that code can change, but not what it can read or send over the network. Only you can start them, on this PC, also in Full autonomy.
- **Also run these before each result joins** is off until you turn it on, on this PC. Pagoda then runs the saved list by itself on each task's result, combined with the work before it, and sends a result that fails back to a worker. It applies to this project's runs, also in Full autonomy, and changing the list turns it off. Runs take longer, because each command can take up to 20 minutes.
- If the run changed tests, build or package files, or a script your commands name, Pagoda lists them with the result and in the final review. Read those changes before you rely on a pass. Pagoda goes by file names, so it can miss one.
- A check that passes doesn't apply anything. You still review the changes and confirm in a Windows prompt.

### Running tasks

Open **Task fleet** in the sidebar to run several long tasks at once. In **Settings → Fleet keys**, add up to 50 API keys across providers. Each running task takes one key, so rate limits on one key do not stop the others. A key that is rate limited rests for the time the provider gives, and Pagoda moves the task to a free key.

Pagoda checks each running task. If it gets no response for two minutes, Pagoda cancels the request and retries from the task's checkpoint. If the last replies repeat each other or stop mentioning the goal, Pagoda sends a correction. After a few corrections in a row, it stops and asks you to look. It also warns a task that runs the same step three times with the same result, alternates between two steps, or gets the same failure from a command twice. A lead worker that may change files is also warned after eight steps in a row that change no file. If that happens again, the task stops and waits. In a lead run, that counts as a failed attempt. Tasks are saved after every turn; a task that was running when Pagoda closed comes back paused, and you resume it when you are ready.

Windows encrypts stored keys. On Linux, GNOME Keyring or KWallet [protects them](NATIVE-PACKAGES.md#saved-keys-on-linux). Only a masked value appears in the key list. Choose a folder on the desktop for file tools, or leave it blank for a text task. Folder tasks can ask questions directly on the task card. Automatic mode can apply edits. Every command, including read-only inspections, requires a desktop decision, and Fleet rejects commands flagged as risky.

### Guide a running task

Open **Add guidance** on a task that is still working, write a short note such as "Keep the public API as it is", and choose **Send guidance**. The step in progress is not interrupted. An App Server that supports live guidance can take your note during the current turn. Otherwise the task reads it on the next turn. Later guidance takes precedence. Notes that have not reached the task yet are listed under **Waiting for the next step**. To answer a question the task asked, use the answer box instead.

### Separate copies

When a folder task's folder is inside a Git repository, tick **Work in a separate copy**. Fleet makes a Git worktree on a new `orbit/` branch from the folder's last commit, so tasks running side by side never edit the same files. Uncommitted changes in your folder are not included. When the task is not running, **Keep as branch** commits what is left and removes the copy; **Discard copy** removes the copy and its branch. Removing the task keeps its work on the branch.

Fleet keeps the 15 newest copies. When there are more, it puts away the oldest finished ones: what is left is committed to the task's branch, then the folder is removed. A copy stays if its task isn't finished, if one of its files is open, or if it holds a file that Git ignores and a build doesn't make again, such as `.env`. **Restore copy** on the task brings the folder back from its branch, also after **Keep as branch**.

Each running task gets a port of its own in `PORT`, so two tasks can start the same project's server at once. A separate copy installs its own packages, and downloads for npm, pnpm, Yarn, pip, uv, NuGet, Gradle, Go and Cargo go to a temporary folder that Pagoda removes with the copy. The first install in a new copy therefore takes longer. `ORBIT_DATA` holds the path of a folder for the task's databases and other files, which goes with the copy too.

**Setup, variables and services for this project** appears in **New task** once a folder is chosen and the task works in a separate copy. Pagoda saves these settings on this PC for that folder. It never reads them from the project's files.

- **Setup commands** run once in each new copy, in order, before the first request to a model. If one fails, nothing is sent and the task waits with the end of the output. Fix the problem, then choose **Resume**.
- **Variables** go to every command of the task. `{port}`, `{port+1}` to `{port+9}`, `{data}` and `{task}` become the task's own port, the ports after it, its data folder and its short ID. For example, `DATABASE_FILE={data}/app.db` gives each task its own database file. Pagoda refuses names that look like keys or passwords.
- **Services** (up to 4), such as a development server, run while the task works. They stop when it pauses, stops or finishes, when its copy is removed, and when Pagoda closes. If a service ends by itself, the task shows its output. Pagoda doesn't restart it until the task is resumed.

Pagoda shows the commands in a Windows prompt when you save them. After that they start without asking, also for schedules and for tasks from a paired phone. They run in the same sandbox as other commands, and commands that Pagoda would ask you about or refuse can't be saved. Setup commands and services work on Windows only. Build and test commands of a lead run don't use these settings. If Pagoda itself crashes, a service can keep running until you end it.

### Work on a server

A Fleet task can work in a project folder on a Linux or macOS computer that you reach with `ssh`. In **New task**, choose **Use a folder on a server**, enter the server as you type it after `ssh`, such as `devbox` or `me@example.com`, and the folder, such as `~/project`. **Connect** checks both.

Pagoda runs the `ssh` program on this PC, so your own SSH settings, keys and known servers apply. It can't answer a question from `ssh`: connect once in a terminal first, and add a key with a passphrase to `ssh-agent`. A password sign-in doesn't work.

The task lists, reads and searches files by itself. Each change and each command waits for your approval on this PC, because Pagoda has no sandbox on the server and keeps no earlier version of files there. Commands run with `sh` and the `PATH` that `ssh` gives them. They end with the task's step, at **Stop**, after 10 minutes and when the connection breaks, together with the programs they started. If the connection breaks during a step, the task waits for you, because the step may have happened.

Links, secret files and paths outside the folder are refused, as in a folder on this PC. Separate copies, schedules, agent programs, Fleet lead and paired phones don't work with a server folder.

### Use an agent you already have

A Fleet task can run Claude Code, Codex, Gemini CLI, OpenCode or Copilot CLI instead of a model. Install it and sign in with it first. In **New task**, choose it under **Agent programs on this PC**, then choose a folder in a Git project. **Add another agent program** takes the command that starts any other agent for the [Agent Client Protocol](https://agentclientprotocol.com). Pagoda never installs, updates or starts one by itself.

**Claude Code (your install)** runs your own `claude` program, version 2.1.207 or later, with the sign-in you made in it. Rules you set in its own settings still apply, so commands you allowed there run without asking. Settings in the project are left out. **Claude Code (your API key)** needs the `@agentclientprotocol/claude-agent-acp` adapter and an Anthropic key in **Keys**, which pays.

**Codex (your install)** runs your own `codex` program through its App Server, with the sign-in you made in it. It asks before each command and each file change, on the PC or a paired phone, unless your own Codex rules allow a command. The project's Codex settings and rules are left out, and so are web search, Codex apps and plugins. Tool servers you set up in Codex still start, but Pagoda declines their questions. Whether commands run in a sandbox depends on how Codex is set up. If the program reports that it has no App Server, a new task uses the same installation through `codex exec` with Pagoda’s tools and reviews. A crash or a failed permission check never switches a running task to another mode. Review the copy before you choose **Resume**.

The agent is a separate program that runs as you. It works in a separate copy, but Pagoda can't keep it there, and it can act without asking. Read **What this run can touch** before you start. When it asks, you see what it says it will do. Pagoda refuses blocked commands, files outside the copy and secret files. **Make changes automatically** lets it edit ordinary files in the copy when it asks.

Its own account pays. Pagoda can't measure that, so a spending cap needs a separate yes for each task. When the agent finishes, the task lists the files that really changed. Look at them, then choose **Keep as branch** or **Discard copy**. After a crash, a restart of Pagoda or a long silence, nothing starts again until you choose **Resume**, which opens a new session in the same copy.

### Schedules

Set **Repeat** on a new task (every hour, day, weekday or week) and choose **Save schedule**. Each run starts a Fleet task with the same goal, model, folder and time budget, so the budget limits what one run can spend. A run is skipped while the previous one is unfinished. Schedules run while Pagoda is open; a run missed in the last 24 hours starts when Pagoda opens. The **Schedules** tab shows the next run and the history, with **Run now**, **Turn off** and **Remove**.

**Read the same public page each time.** Turn on web pages in Settings. In **New task**, leave the folder empty, pick a specific built-in provider, and select **Read one public page**. Enter its direct HTTPS address. Set **Repeat** if needed. Each run waits at the PC: check the full address and recipient, then choose **Read and share once** or **Decline and stop**. One decision covers one model request, not automatic retries. Nothing opens just because a schedule came due or a paired phone proposed an address.

### Run a task from a terminal

`Pagoda --task "<goal>" --model <name>` runs one Fleet task without opening a window, using the Fleet keys in Settings, or the keys of your model connections when there are none, and prints the result. With `--provider lmstudio` or `--provider ollama` it runs on the local server and needs no key. Run it from the folder that holds `Pagoda.exe`, or give its full path. It works while the Pagoda window is open, and the run is not added to your task list.

```powershell
.\Pagoda.exe --task "Summarize CHANGELOG.md in five bullets" --model gpt-5-mini --folder . --output summary.md
```

**Read one public page.** Enable web pages in Settings. Give the exact URL and confirm its origin separately for this run. Choose a specific built-in provider and leave out `--folder` and `--auto`. The task can read public text, not click, sign in or follow redirects. Use a direct HTTPS page with a simple path and no query or fragment.

```powershell
.\Pagoda.exe --task "Summarize this page" --provider ollama --model my-model --read-page https://example.com/ --allow-origin https://example.com
```

Options: `--provider`, `--folder`, `--auto` (apply changes in the folder without asking; any command still stops the run with exit code 2, since there is no one to approve it), `--turns`, `--hours` and `--output`. Windows does not show a desktop app's output in an interactive console, so use `--output` or pipe the output. The exit code is 0 when the task finished, 2 when it waits for you (an approval, a question or the time budget), and 1 when it failed.

Add `--interactive` to answer a task's question when standard input and the error
stream both use an attached terminal. Check the prompt and press Enter without
typing to stop. A pipe, redirection or console without terminal support never
supplies an answer. Wait for each prompt: typing between questions is ignored.
Approvals still stop with code 2. No reply is reused if the question changes.

## Resume interrupted replies

**Settings → Resume interrupted replies → Resume on its own** is on at first. If a model on this PC sends nothing for 90 seconds, Pagoda asks it again, up to twice. Choose another limit under the switch, or turn the switch off so that Pagoda sends only what you ask.

- **Hosted providers** may charge again for the same reply, so Pagoda asks them again only if you turn on **Also resend to hosted providers**. Otherwise the text so far stays, and you can choose **Try again**. A ChatGPT sign-in and Ollama's cloud models count as hosted.
- **Plan and Act** go on with unfinished work for up to six automatic steps after your message, then stop and say so.
- Each reply shows what happened: Watching, Restarted, Needs you, Paused, Done or Off.

## Review and import

- `/review [focus]` in a Plan or Act task, or **Review** in the Changes panel, asks the model for a findings-first review of the folder's uncommitted changes. When nothing is uncommitted, it reviews the commits your branch adds to its base branch (the remote's default branch, or `main` or `master`) instead, and the title names both branches. Files that may hold secrets are never sent.
- **Search the web** in Chat or Task controls lets OpenRouter, an OpenAI search model, Anthropic or Google Gemini search for replies in that chat. Cited pages are listed under each reply. The provider runs the search and may charge for it (Anthropic bills each search). While search is on, the model can't use workspace tools.
- Library > Chat backups > **Import ChatGPT or Claude chats** reads the zip you downloaded from either app, or the `conversations.json` in it. You see the counts before anything is saved. A chat that is too long is left out. If the rest holds more than fits, the newest chats come first, and importing the file again adds older ones. Conversation files over 128 MB need the Android app, which takes exports up to 512 MB. Only visible text comes across, and it's never sent to a model. The chats stay on this PC, so search finds them offline. If an export holds more text than Pagoda can keep, the newest chats are imported. A zip over 256 MB has to be extracted first.
- Library > Chat backups > **Choose a session** imports a Claude Code or Codex `.jsonl` session as a chat to continue with any model.

## MCP servers

Pagoda connects to Model Context Protocol servers that run on your computer or answer at a web address. Most servers show a block that starts with `mcpServers`; save it as `mcp.json` in Pagoda's data folder. Each server has a `command` with `args` and optional `env`, or a `url`. `npx` and `uvx` work if Node.js or uv is installed. Only configure servers you trust. Pagoda may launch them to discover tools when Act starts.

In **Settings → MCP servers**, check a server to set individual tools to Ask first, Always allow or Deny. Calls require review by default. A server starts with the first call of a task and keeps running for the next ones, so it can build on what it did before. Every task has its own. It closes when the task finishes or is stopped, when its settings change, after 10 minutes without a call, and when you quit Pagoda. If it crashes, the next call starts it again. A changed configuration requires new permission choices.

Some remote servers ask you to sign in instead of taking a key in a header. When a check finds one, the server shows **Sign-in needed** and a **Sign in** button. Pagoda opens the sign-in page in your browser; approve Pagoda there and come back. Pagoda checks the server again by itself. **Cancel sign-in** stops waiting, and **Sign out** forgets the sign-in. Sign-ins are kept encrypted on this computer and are only sent to the address they were made for. A server with its own `Authorization` header in `mcp.json` always uses that header.

## Design references

The stall, continuation and drift handling in Fleet is adapted from the Task Continuity Agent by orcaonmars (MIT), reimplemented in TypeScript.

## License

AGPL-3.0. See `LICENSE`. Third-party packages are listed in `THIRD_PARTY.md` and `THIRD_PARTY_NOTICES.md`.
