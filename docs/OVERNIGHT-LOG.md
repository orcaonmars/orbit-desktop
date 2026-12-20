# Overnight log

## 2026-12-20, 05:36–07:36 UTC

### Merged

- [#281](https://github.com/orcaonmars/orbit-desktop/pull/281): Late Fleet suggestions or errors no longer replace the current draft after a goal edit or folder change. Synthetic Electron coverage and Windows CI passed.
- [#288](https://github.com/orcaonmars/orbit-desktop/pull/288): Added synthetic regression coverage for private runtime metadata in Markdown, JSON and share-code output. This is test-only; it does not cover text people enter or crash logs.
- [#291](https://github.com/orcaonmars/orbit-desktop/pull/291): Added a standalone Fleet budget ledger. Unknown charges keep reservations on hold, and duplicate attempts cannot reserve twice. It does not control live spending.
- [#292](https://github.com/orcaonmars/orbit-desktop/pull/292): Added an in-memory Fleet reducer for plan revisions, retries and review. It stops at final review and does not launch workers or approve edits. App CI and both packaging workflows passed on main.
- [#289](https://github.com/orcaonmars/orbit-desktop/pull/289): Offline tests cover ten HTTP presets, including split UTF-8, usage, tool proposals, cancellation and rate limits. Hosted PR CI passed. These tests do not establish live model capabilities.

### Verification

After #289, [app CI](https://github.com/orcaonmars/orbit-desktop/actions/runs/50596498615), [Windows packaging](https://github.com/orcaonmars/orbit-desktop/actions/runs/50596498580) and [native packaging](https://github.com/orcaonmars/orbit-desktop/actions/runs/50596498597) passed on main. No live providers, real pairing or manual Windows install were tested in this work.

### In progress

- The [#290](https://github.com/orcaonmars/orbit-desktop/pull/290) long-chat fixture was still in verification and had not merged. The Fleet coordinator was not wired into the app.

Owner: No action needed this interval.

## 2026-12-20, 07:36–09:36 UTC

### Merged

- [#290](https://github.com/orcaonmars/orbit-desktop/pull/290): Added an offline 1,000-message Electron fixture for history prepending, scroll position, and keyboard focus when jumping to the latest message. It passed three fresh runs without sending a message.
- [#298](https://github.com/orcaonmars/orbit-desktop/pull/298): Recorded the first overnight progress window.
- [#299](https://github.com/orcaonmars/orbit-desktop/pull/299): Put Fleet lead budgeting behind one ledger. Unknown charges block new attempts, and late receipts can settle costs without applying stale results. The coordinator does not start workers.
- [#295](https://github.com/orcaonmars/orbit-desktop/pull/295): Added Linux and macOS CI for the existing offline Fleet goal fixtures. Both hosted jobs passed; they do not test native UI.
- [#300](https://github.com/orcaonmars/orbit-desktop/pull/300): Orbit’s screen error handler now logs only a fixed marker. Explicit Copy details is unchanged. This does not change framework logging, crash reports, or telemetry.
- [#301](https://github.com/orcaonmars/orbit-desktop/pull/301): In-memory checkpoint tests cover reservation ordering and late receipts without restarting stopped work. They do not test production restart, disk durability, or worker dispatch.

### Verification

On main, [app CI](https://github.com/orcaonmars/orbit-desktop/actions/runs/50606973616), [Windows packaging](https://github.com/orcaonmars/orbit-desktop/actions/runs/50606973628), [native packaging](https://github.com/orcaonmars/orbit-desktop/actions/runs/50606973653), and [Fleet fixtures](https://github.com/orcaonmars/orbit-desktop/actions/runs/50606973669) passed.

### In progress

- [#302](https://github.com/orcaonmars/orbit-desktop/pull/302): The read-only Fleet timeline remains unwired. Native packaging and the Fleet fixtures passed; app CI was still running at the cutoff.

Owner: No action needed this interval.

## 2026-12-20, 09:36–11:36 UTC

### Merged

- [#302](https://github.com/orcaonmars/orbit-desktop/pull/302): Added a read-only Fleet timeline that shows a bounded set of redacted decisions and worker details. The view is not connected to the app.
- [#303](https://github.com/orcaonmars/orbit-desktop/pull/303): Recorded the second overnight progress window without changing the first.
- [#304](https://github.com/orcaonmars/orbit-desktop/pull/304): Added a standalone projection for redacted Fleet timeline data. Missing or unresolved state does not appear as active work or known spend.
- [#305](https://github.com/orcaonmars/orbit-desktop/pull/305): Added a classifier for automation, package, build and script files. It supplies a review reason; it does not change which edits are approved.
- [#306](https://github.com/orcaonmars/orbit-desktop/pull/306): The offline 1,000-message Desktop fixture now checks that the exact unsent draft survives loading older history and keyboard Jump to latest. The hosted Windows Electron runs passed.
- [#307](https://github.com/orcaonmars/orbit-desktop/pull/307): Updated the roadmap to prioritize a default-off Fleet lead, scoped phone review, and offline end-to-end tests. The lead is not running.

### Verification

On main, [app CI](https://github.com/orcaonmars/orbit-desktop/actions/runs/50618368564), [Fleet fixtures](https://github.com/orcaonmars/orbit-desktop/actions/runs/50618368621), [Windows packaging](https://github.com/orcaonmars/orbit-desktop/actions/runs/50618368611) and [native packaging](https://github.com/orcaonmars/orbit-desktop/actions/runs/50618368650) passed.

### In progress

- Large-text coverage for long chats is in preparation. The new case has not yet been verified in Electron.

Owner: No action needed this interval.

## 2026-12-20, 11:36–13:36 UTC

### Merged

- [#308](https://github.com/orcaonmars/orbit-desktop/pull/308): Recorded the third overnight progress window without changing earlier entries.
- [#309](https://github.com/orcaonmars/orbit-desktop/pull/309): Added a fixture for the Fleet lead's plan, coordinator and redacted summary in English and Simplified Chinese. It does not launch workers or connect the lead to the app.
- [#310](https://github.com/orcaonmars/orbit-desktop/pull/310): The offline Electron fixture checks that Combine is refused when the window reports it is unfocused. With simulated focus, Combine creates one candidate branch without moving the original branch.
- [#311](https://github.com/orcaonmars/orbit-desktop/pull/311): Added a read-only journal preview test. Tasks with the same step ID use their own receipts, and a later file change stops the preview without changing either file.
- [#312](https://github.com/orcaonmars/orbit-desktop/pull/312) and [#313](https://github.com/orcaonmars/orbit-desktop/pull/313): The 200% long-chat fixture passed PR checks but timed out in the [Windows app run on main](https://github.com/orcaonmars/orbit-desktop/actions/runs/50629433895). The reviewed rollback passed PR checks and restored the prior tree byte-for-byte. The original long-chat tests remain; the new 200% case does not.

### Verification

After the rollback, [Fleet fixtures](https://github.com/orcaonmars/orbit-desktop/actions/runs/50631384856), [Windows packaging](https://github.com/orcaonmars/orbit-desktop/actions/runs/50631384816) and [native packaging](https://github.com/orcaonmars/orbit-desktop/actions/runs/50631384797) passed on main. [App CI](https://github.com/orcaonmars/orbit-desktop/actions/runs/50631384910) was still running at the cutoff.

### In progress

- Synthetic screenshot fixtures are in preparation. No model or OCR measurements ran.

Owner: No action needed this interval.
