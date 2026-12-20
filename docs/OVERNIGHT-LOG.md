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
