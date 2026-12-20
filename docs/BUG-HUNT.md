# Pre-launch bug hunt

## Data safety

- [#266](https://github.com/orcaonmars/orbit-desktop/issues/266): after a full-disk recovery, the first launch showed two readable chats; the next showed neither. The bytes still existed in a recovery file, but the primary had been moved. The fix leaves the profile in place and disables saves for that session if Orbit cannot make a copy.
- Evidence: the regression failed on the previous build (two chats expected, zero on restart). It exercises the production storage loader, the damaged-history fixture and a simulated full disk. It checks that the restored session and an ordinary save from the protected session leave the original bytes unchanged. No real disk was filled.
- Existing coverage: `test/history.test.ts` checks replacement failures, transient file locks and partial recovery. [The previous Windows pass](BUGHUNT.md) and [live checks](LIVE-CHECKS.md) cover other cases.

- [#268](https://github.com/orcaonmars/orbit-desktop/issues/268): if a text attachment ran out of space after the first bytes reached disk, a partial file remained even though the import failed. The store now registers an exclusively created file for cleanup before writing. The regression found two files instead of one before the fix; afterward only the earlier committed file remained, and adding another file succeeded.

## Edge input

- [#270](https://github.com/orcaonmars/orbit-desktop/issues/270): shortening a long attachment name could leave half an emoji in the label. The attachment bytes were intact. The regression adds a text file with Chinese and an emoji at the boundary, checks the stored label and extension, and reads back its original text. A name without an extension is covered too.

## Test reliability

- [#271](https://github.com/orcaonmars/orbit-desktop/issues/271): on a checkout without a project cache, the upgrade test stopped before reading the 0.1 fixture. The test now uses the system temp folder and exercises the real load, save and reopen path.

## Checks completed

| Area | What was exercised |
|---|---|
| Profile and updates | A simulated full disk left the earlier profile in place. A fresh instance of the production profile loader recovered the readable chats from disk; this was not a real OS crash. The 0.1 fixture round-tripped chats, turns, settings and its saved connection. The updater transport was mocked; no update was requested or published. |
| Attachments, drafts and backups | The attachment importer was tested with a failed partial write, backup preview and import with a damaged file, and temporary/committed file boundaries. The compiled Electron renderer and preload passed three fresh runs of the UI scenarios, including a late Quick Ask error with a newer draft and restoring a chat backup. This was a fixture host, not a test of native pickers. Ordinary unsent desktop drafts and staged files are session-only, as the restart prompt warns; they are not a durable backup. |
| Privacy and pairing | Reviewed the OS-protected credential path (Linux declines persistent credentials), event-only diagnostic logs and single-use pairing lifecycle. In-process tests covered synthetic credential redaction including log rotation, share-code decoding, saved pairing settings and read-only phone status. No real credential, LAN session, or replay attempt was used. |
| Provider failures | All 10 HTTP presets went through the production streaming entry with an in-memory fetch: denied key, rate limit, outage, partial stream, and mapping an already-aborted synthetic timeout differently from Stop (not measuring a real deadline). An explicit retry began a separate request and emitted only the new text; no live provider or radio was involved. Separately, a fake installed CLI covered missing access, cancellation after partial text, and a completed response. |
| Input and accessibility | Tested split Unicode stream chunks, odd file types and size bounds, empty states, keyboard and focus semantics, and theme contrast. The Electron UI ran with synthetic chat, photo, pairing and backup data. |

## Windows install and update

Run on a real Windows 11 PC with locally built installers (0.3.0, a 0.3.900 test build from main and a 0.3.901 test build with the fix below). No installer was signed, published or uploaded. The installed 0.3.0 and its profile were backed up and set aside first, so each run started from a clean first launch.

- [#279](https://github.com/orcaonmars/orbit-desktop/pull/279): after the in-app update handoff (`--updated /S --force-run`), Setup swapped in the new version and relaunched Orbit, but left a 259 MB `Orbit-previous-<id>` folder next to the install. Orbit.exe in the old copy was still locked for a moment when Setup tried to delete it, and Setup gave up after one attempt. Setup now retries the delete for up to 5 seconds and removes stale marked `Orbit-previous-<id>` copies on the next install or uninstall. It leaves unmarked or differently named folders alone. The regression holds a planted copy's Orbit.exe open and checks that it is removed while the decoys stay; it fails on the previous Setup and with the retry disabled. With the 0.3.901 build, installing swept the real leftover and the handoff left none.
- [#282](https://github.com/orcaonmars/orbit-desktop/pull/282): in Chinese, Settings showed the saved key placeholder as `Saved ••••0000` and the custom provider step in setup showed `(optional)`. Both are translated now, and a test scans setup and Settings for English text that skips translation. The same scan found these other untranslated fragments, which are not fixed yet: message counts (`agent-panels.tsx`), `· after` (`fleet-plan.tsx`), the plan progress line, the tool count and the Check/Checking labels (`fleet.tsx`), `Version … of …` (`message-actions.tsx`), the model count (`model-menu.tsx`), the token count (`relay-settings.tsx`), the review and table labels (`screenshot-review.tsx`), and the Retry/Remove labels for uploads (`uploads.tsx`).

| Step | Result |
|---|---|
| Install | Silent install of 0.3.0 finished in 3 seconds with exit code 0. The install folder, its marker, the uninstaller, the uninstall entry and the Start menu and desktop shortcuts were present, with no staging folders left behind. |
| First launch | Setup appeared. An OpenAI-compatible provider on a local stub server passed the connection test and answered messages with Chinese text and emoji. The test key was stored only in the encrypted credential file; no plain copy was found in the profile. |
| Language, tray and notifications | Switching to Chinese and back worked. With the Drive tray option on, the tray menu showed Drive status, Open Drive Settings and Stop Drive, and both actions worked. "Your reply is ready." appeared for a slow reply while Orbit was in the background, and in Chinese as "回复已就绪。". |
| Restart and pairing | Chats and an unsent draft survived a restart. Pairing with an Android emulator through a pasted code succeeded, and Desktop showed the phone as connected. |
| Upgrade | Running Setup 0.3.900 while Orbit was open exited with code 1 and left the install intact. After quitting, the upgrade finished in 5 seconds. Chats, the unsent draft, the saved connection and key, the language, the tray setting and the paired phone all carried over. The phone reconnected by itself, and a message sent with the saved key. The in-app update handoff is covered by #279 above. |
| Uninstall | Silent uninstall exited with code 0 and removed the install folder, the uninstall entry and all three shortcuts. The profile stays, by design. |
| Restore | The original 0.3.0 install and profile were put back and compared file by file with the backup: no differences. The uninstall entry, notification settings and shortcuts matched the backup too. |

Notes:

- A test step overwrote the clipboard with the pairing code; it was cleared afterwards.
- Two empty Chromium `scoped_dir` folders were left in Temp after runs that showed notifications and then quit while a debugger was attached. They did not come from Setup and were deleted.
- Not covered: a signed installer, an update downloaded from a published feed, a physical phone and the Windows screen reader.

## Checks that still need hardware

A real screen reader, OS high contrast, native display/input drivers, home-network disconnect/reconnect, OS-backed credential storage, a physical full-disk or power failure, and update from a published release. See [the previous Windows smoke tests](LIVE-CHECKS.md) for what was verified on an actual PC.
