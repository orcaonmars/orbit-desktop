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

## Checks that still need hardware

A real screen reader, OS high contrast, native display/input drivers, home-network disconnect/reconnect, OS-backed credential storage, a physical full-disk or power failure, and update from a published release. See [the previous Windows smoke tests](LIVE-CHECKS.md) for what was verified on an actual PC.
