# Pre-launch bug hunt

## Data safety

- [#266](https://github.com/orcaonmars/orbit-desktop/issues/266): after a full-disk recovery, the first launch showed two readable chats; the next showed neither. The bytes still existed in a recovery file, but the primary had been moved. The fix leaves the profile in place and disables saves for that session if Orbit cannot make a copy.
- Evidence: the regression failed on the previous build (two chats expected, zero on restart). It exercises the production storage loader, the damaged-history fixture and a simulated full disk. It checks that the restored session and an ordinary save from the protected session leave the original bytes unchanged. No real disk was filled.
- Existing coverage: `test/history.test.ts` checks replacement failures, transient file locks and partial recovery. [The previous Windows pass](BUGHUNT.md) and [live checks](LIVE-CHECKS.md) cover other cases.

- [#268](https://github.com/orcaonmars/orbit-desktop/issues/268): if a text attachment ran out of space after the first bytes reached disk, a partial file remained even though the import failed. The store now registers an exclusively created file for cleanup before writing. The regression found two files instead of one before the fix; afterward only the earlier committed file remained, and adding another file succeeded.

## Edge input

- [#270](https://github.com/orcaonmars/orbit-desktop/issues/270): shortening a long attachment name could leave half an emoji in the label. The attachment bytes were intact. The regression adds a text file with Chinese and an emoji at the boundary, checks the stored label and extension, and reads back its original text. A name without an extension is covered too.

## Still open

Draft and attachment recovery, update and backup behavior, credentials and pairing, provider failures, unusual input, and accessibility checks. These are not marked as passed.
