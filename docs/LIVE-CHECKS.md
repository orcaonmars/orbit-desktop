# Live checks on a real Windows PC

Results from running Orbit on a physical Windows PC, not CI. Add a new dated section for each round.
Leave out screenshots, keys, account details and private content.

## December 16, 2026

**PC:** Windows 11 Pro 10.0.26300, x64, one 2560×1440 display at 150% (144 DPI).
**Build:** a fresh clone of `main` at `d70c031` (#167), then `8ee95fe` (#168), packaged locally with
`npm ci --ignore-scripts` and `npm run dist`. Unsigned, because the signing secrets live only in Actions.

| Check | Result |
| --- | --- |
| Packaging receipts (`node --test scripts/test-windows-artifacts.mjs`) | Pass |
| Build installer and portable ZIP (`npm run dist`, `scripts/windows-artifacts.mjs`) | Pass. Setup, portable EXE and ZIP, `latest.yml` and `SHA256SUMS.txt` written |
| Package fixture (`scripts/verify-dist.ps1 -Signing unsigned`) | Pass. Icons, the portable ZIP opening a window, isolated install, launch and uninstall, the updater handoff (`--updated /S --force-run`), resuming an uninstall after a held folder, portable cache reuse and marker rejection, and no listening endpoint. Not run with `-HostedInstall` |
| Real per-user install (`Orbit-Setup-0.3.0-x64.exe /S`) | Pass. `%LOCALAPPDATA%\Programs\Orbit` with its marker, Start menu shortcut and uninstall entry for 0.3.0 |
| Upgrade over the existing install (`/S` with the #168 build) | Pass. Exit 0, no staging or previous folders left, the existing profile and chats kept, no window opened |
| First launch on an existing profile | Pass. Saved chats and the OpenRouter connection load |
| Provider chat, OpenRouter (`Orbit.exe --task … --provider openrouter`) | Pass. Exit 0, the model answered as asked |
| ChatGPT sign-in status in Settings | **Failed on `8ee95fe`'s parent, fixed in #168.** The Codex app for Windows ships its CLI inside its Store package, off PATH. With the app installed and signed in, Orbit showed "Codex CLI not found" |
| ChatGPT reply through the plan (`--provider codex`, #168 build) | Pass. Exit 0, answered through the Codex app's CLI. Orbit never ran `codex login` or changed the CLI's sign-in |
| Drive helper desktop check (`OrbitDrive.exe --check-desktop`) | Pass. Unlocked standard desktop, no capture and no input |
| Drive speech languages (`OrbitDrive.exe --speech-languages`) | Pass. en-US, zh-CN, zh-TW |
| Unit tests on this PC (`npm test`) | Pass. 2287 passed, 27 skipped (live provider tests without keys) |

### Not run, and why

- **Auto-update end to end.** The updater only reads GitHub releases of this repository, and none exist yet.
  The first release made with **Publish release** (#169) is the first real update source. Then install
  the previous release, wait for the background download and choose **Restart to update**. The handoff
  itself passed in the package fixture above. The failure path (#162: Setup reopens the old copy and
  explains) compiles, but needs a PC where Orbit.exe stays locked for over 20 seconds.
- **Drive on Calculator and Notepad** (checklist items 1–9 in [DRIVE.md](DRIVE.md#live-checks-for-a-windows-pc-session)).
  These need a person at the PC to press F8, watch Guide marks and move windows. They were not run
  while the PC was in use, because Drive and any UI automation take the keyboard and pointer.
- **Settings UI walk-through.** UI Automation can't move focus into Orbit while another app is in
  front, so typed input reached the wrong window. Use the headless checks above, or have a person
  check the window.

### Findings to follow up

- **Payload binaries are unsigned.** `Orbit.exe`, `OrbitDrive.exe` and `Uninstall.exe` inside the package
  are never Authenticode-signed. Only the outer Setup is signed when secrets exist, and the portable ZIP
  is fully unsigned. SmartScreen and antivirus judge each executable separately. Signing them means
  signing before `dist.mjs` zips the payload, with the same secrets, and checking the signatures in
  `verify-dist.ps1`.
- **Codex app CLI** (fixed in #168): on PCs where Codex comes only from the Codex app, ChatGPT sign-in
  reported the CLI as missing.
