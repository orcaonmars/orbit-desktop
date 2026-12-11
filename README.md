# Orbit Desktop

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

Choose **New task**, open a folder, and ask for a plan. Plan only gets read tools. **Start** switches to Act. Orbit shows every file write as a diff and every command before it runs, and nothing happens until you select **Approve**. There is no auto-approve mode. Checkpoints show a file-only restore for review.

In Act, the agent can propose any PowerShell command. It runs in the task folder with secret environment variables removed, and you can stop it at any time; it stops on its own after 10 minutes. Orbit labels risky commands, such as deleting folders or using paths outside the task folder, with **Risky** and the reason, and asks a second time before running them. Commands that ask for administrator rights are blocked. If your model does not support native tool calls, choose **Text block fallback** in the connection settings.

The agent keeps a checklist above the task as it works. The ring next to the send button shows how much of the model's context the task uses. Near 80 percent, Orbit summarizes older work so the task can continue; select the ring or type `/compact` to do it sooner. The full history stays in the chat.

### Commands and mentions

Type `/` at the start of the message box for commands: `/compact`, `/init`, `/new`, `/plan`, `/model`, `/files`, `/prompts` and `/help`. To add your own, save a Markdown file in `.orbit/commands` in a project or in the `commands` folder in Orbit's data folder. The file name becomes the command. An optional first line `description: ...` sets the menu text, and `$ARGUMENTS` marks where the words after the command go.

Type `@` and a file or folder name in a task to attach it from the task folder. Files are sent as text and folders as a list of their contents, up to 8 per message.

### Notes for Orbit

Before each reply, Orbit reads `ORBIT.md` at the top of the task folder (or `AGENTS.md` if there is no `ORBIT.md`), plus a personal `ORBIT.md` in Orbit's data folder for every project. Type `/init` in a task to have the agent draft one; you approve the file like any other write.

### Keys

Use Ctrl+K for the palette, Ctrl+N for chat, Ctrl+Shift+N for a task, and Ctrl+L for the message box. Esc stops an active response.

The Library accepts Orbit Android prompts, personas, and chat backups.

## Use Orbit from your phone

The Orbit Android app can start tasks on this PC, show the plan, diffs and command output as they happen, and approve or reject each step. Every step still waits for an approval, from the PC or the phone.

1. Open **Phone** in the Library and turn on **Let paired phones connect**. Windows asks once whether Orbit may accept connections; allow **Private networks** only.
2. Select **Add a folder** for each project the phone may work in. The phone sees nothing outside these folders.
3. Select **Show pairing code** and scan it in the Orbit app on the phone within 5 minutes. Both screens show the same fingerprint.

The phone and the PC talk directly over your home or office network, encrypted end to end. To use it away from home, install Tailscale on both and tick **Also accept phones on my Tailscale network**; never forward the port on a router. **Revoke** cuts a phone off at once. [docs/PROTOCOL.md](docs/PROTOCOL.md) describes the protocol and its limits.

## License

Apache License 2.0. See `LICENSE`. Third-party packages are listed in `THIRD_PARTY.md` and `THIRD_PARTY_NOTICES.md`.
