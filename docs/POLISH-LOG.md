# Polish log

A running record of polish rounds on the desktop app, the Android app and both sites. Each round lists what changed and what is left, so work can pick up where it stopped.

## Round 1 (desktop, orbit-desktop#217)

Checked every fixture screen in night, midnight, paper and 200% zoom, plus first-run setup.

Changed:
- Library form fields (prompt title and text, import fields) used the bold 12px label style. They now use normal 14px text.
- Keys now shows a key icon and MCP servers a code icon. Both used icons from other sections.
- Keyboard shortcuts in Search has its own keyboard icon instead of the New task list icon.
- Loading and listening notes use a real ellipsis, matching the rest of the app.

Left:
- What's new still lists the 0.3 features. Done in round 2.
- Real-PC checks still needed: the Snip to ask shortcut, drafting a goal plan with LM Studio and combining a goal.

## Round 1 (Android and sites)

Checked first run, the provider sheet, pairing, the drawer, Settings, Memory and Appearance on a headless emulator, at normal and 200% text, in dark and light. Rendered both sites at desktop and phone width.

Changed:
- Android: the text links in the provider sheet now line up with the provider cards (orcaonmars/Orbit#146).

Checked, no change needed:
- Android first run, empty drawer, Settings, Memory and Appearance read well at 200% text in both themes.
- The PC pairing screen captures as black because it is marked secure. This is on purpose.
- Both sites read well at phone width. The Android download copy points to the 1.1.0 release, which exists.

## Round 2 (desktop, deeper pass)

Walked the real flows end to end in the real app with a local mock provider, hidden from the screen (`ORBIT_HEADLESS=1 node scripts/continuity-e2e.mjs`): first run to first answer, a retry after a busy service, history import, a photo stack and a photo batch, the provider relay, and crash, stall and queued follow-ups.

New end-to-end stages:
- Screenshot results: three receipts become a table and are saved as CSV through the approval step. The file is checked byte for byte.
- Goal plan: draft with a local model, check the project, start, approve each task, then combine onto a new goal branch. The branch is checked in git.
- Error paths: bad key, expired key, rate limit, no network, local server not running, and a stopped reply.

Changed:
- An expired or invalid key that a service refuses with HTTP 400 (Gemini does this) said "rejected the request". It now says the key was refused and how to fix it.
- Reply errors about the key or the connection now have an Open Settings button that lands on the connection section with focus in it.
- Opening Settings from a deep link (Drive or connection) no longer has its focus taken by the page heading.
- Goal plans: when LM Studio has several models, the model picker gets focus with a short hint. The duplicate Draft button is gone. The drafting status names the model, and Run on this PC starts with the model that drafted the plan.
- Jump to latest could stop near the top when older history loaded during the jump, and a single jump to the top (Home) did not show the button. Both fixed: the jump now uses the same glide as following a reply.
- The chat list built a hidden menu for every chat. With 600 chats that was 10,276 nodes; it is now 3,615. Menus are built when opened.
- What's new lists goal plans, Snip to ask and the provider relay. The version is unchanged.
- Two QA checks were flaky on main and now pass: the scroll check (the jump bug above) and the Work timeline check (it read the approval buttons before they loaded).

Measured (offscreen, software rendering):
- Composer ready about 0.3 to 0.5 s after start with 600 chats.
- A 5,000-message chat opens in about 0.6 s. It shows the latest 60 and loads 60 more as you scroll up.
- Scrolling up through that chat had a few long frames (worst about 330 ms) when a new chunk of history loads. Left as is; worth a look if it shows on a real PC.

Accessibility: keyboard focus, named buttons (942), 800x600 high contrast at 200% and reduced motion pass their checks.

Left:
- Real-PC checks: Snip to ask, drafting and combining a goal plan with a real LM Studio.

## Round 2 (Android, deeper pass)

Walked the phone flows on a headless emulator at 360dp, in landscape, at 200% text and after the app was killed, against a local OpenAI-compatible mock (normal, bad key, expired key, rate limit, slow and stopped) and a real desktop bridge on loopback for pairing.

Checked, works:
- First run to first answer with a custom service, including Find models and Save and test.
- Bad and expired keys say the key was refused and point to Models and providers. A stopped reply keeps its text with Try again.
- The chat and an unsent draft survive the app being killed in the background and force-stopped.
- Pairing from the phone: paste the code, check the fingerprint, pair, then start a plan in a shared folder and see the PC's reply.
- Every clickable control on the chat, drawer, Settings pages, provider setup and the Desktop screen has a TalkBack label.

Changed:
- While a reply waits out a busy service before one more try, it says so ("The service is busy. Trying again in 20 seconds.") instead of Thinking, and TalkBack announces it.
- A local server reached over USB that isn't running now says nothing answered at that address, not to check the connection.
- Help steps and the Stopped row say Try again, matching the button.
- After a rotation or a bigger font, a chat that was following the newest message goes back to it. Before, it could stay on an older reply with no jump button.
- Pairing: the hidden code field has a TalkBack name, Enter reviews the code, and Done in the fingerprint check keeps focus. With a hardware keyboard, Done used to let the same key press reach Close and leave the screen.
- Each chat's options button in the drawer is named for its chat.
- Connection test results and the optional key hint use plain words instead of paths, status codes and "model(s)".

Left:
- History import and the provider relay were not walked on the phone this round; both are covered by unit tests.
- About 130 Robolectric tests can't load their native runtime on this Windows PC. They run on CI.

## Round 3 (both apps and sites, Android#148)

Walked:
- Android history import on a 360dp emulator: a non-JSON file, the wrong kind of JSON, a file cut short, a mix of good and empty chats, and a chat exported from Orbit Desktop.
- Android with a server on the PC: the PC server stops in the middle of a reply, Try again while it's down, then Try again once it's back.
- First run on a cleared profile on both apps, in light and dark: welcome, setup steps, empty chat list, empty task, first message. The desktop setup-skip and setup-connect checks pass.
- Both sites at 390 and 1440 wide.

Changed:
- Android imports a chat that Orbit Desktop exported as JSON. Importing the same file twice adds nothing.
- A file that stops partway through says it may not have finished downloading, instead of the general "can't import" message.
- The import summary says "1 chat is already here and was left out" and "1 item had no readable messages and was skipped" in place of terse counts.
- The empty chat list on Android links to Import chats. The Settings entry is now Import chats.
- TalkBack reads messages older than a week by their date, not "376 days ago".
- Flaky tests: AnthropicMetadataCancellationTest closes its test server after the one request, so the JDK's retry of the GET fails at once instead of waiting 15 seconds. test/command.test.ts last failed before the built-in reader stopped starting PowerShell (#86). Its cleanup now retries if Windows still holds the folder.

Left:
- The desktop share code (orbit-chat:v1:) can't be pasted into the phone. Export as JSON works.
- The relay handoff on the phone only moves to another saved https service, so it needs a real hosted key to walk. It doesn't switch when a local server drops, by design.
- The desktop site and README screenshots show Task fleet at the bottom of the sidebar. The app now has it at the top. They need a fresh capture when screenshots are back on. The Android screenshots still match.
- On Android at 360dp, a long model and provider name in a reply header wraps beside the 2/2 pager.

## Discoverability pass — December 18, 2026

This is a six-area self-audit of repository presentation, **not a rerun of the 120-app study**. The study's weights, source revision and scoring code were not supplied. Its reported Orbit scores (Android 37, Desktop 40; flop mean 41, hit mean 72) cannot be independently reproduced or compared numerically with this rubric.

Each row is scored out of 5: 0 absent; 1 named; 2 linked; 3 explained with verified limits; 4 complete and evidenced; 5 independently reviewed and visually verified at both widths. Baseline is this pass's starting main commit: `a939bc1ea6b88b8be7e618aca4bbf96294ca8c5f`. Scores below are draft until independent review.

| Area | Before | After draft | Evidence / remaining verification |
| --- | ---: | ---: | --- |
| Providers and offline | 2 | 4 | Every preset/compatible route named; offline prerequisites and on-PC inference explicit. |
| Feature proof | 2 | 3 | Demo/chat/Fleet assets preserved. New Snip/result captures are still needed; no unlimited claim. |
| Documentation | 3 | 4 | Index, getting started, troubleshooting join provider, pairing and FAQ guides. |
| Second language | 3 | 4 | Natural Simplified Chinese README now carries provider/offline updates and top switch. |
| Install | 3 | 4 | Release vs current source is explicit. No release existence claimed; current Windows Actions artifact remains the fallback. |
| Trust and discovery | 3 | 4 | Licence preserved; badges, security entry, PR form, contribution and issue forms. Topics/homepage already correct. |
| **Total / 30** | **16** | **23** | Not the study's 0–100 score. |

### Claim checks

- Publisher remains Orcaonmars. No release, tag or application-code edit.
- Presets checked in `src/shared.ts`; guides name only actual routes, not every service a custom endpoint could theoretically reach.
- Licence remains Apache-2.0. API keys are entered in the app, not in documentation samples.
- On December 18 public GitHub metadata already showed accurate platform/model topics, Pages enabled and homepage `https://orcaonmars.github.io/orbit-desktop/`. No setting was changed by this pass.
- Screenshots use existing repository demo assets. The fare animation is explicitly simulated. New screenshot proof is not invented for UI it does not show.
- Star history is an external chart, not a claim of popularity. Its service can be unavailable. The Desktop release badge is explicitly “not published yet”, linking to Releases without implying a downloadable release.

### Verification

Desktop local validation: 2,547 passed, 42 optional/platform skips, lint and build passed. Exact-head hosted CI and final independent review remain required. A real GitHub desktop-width README capture was reviewed: it exposed a red dynamic release-badge error; the badge was replaced with an explicit neutral unpublished status. Phone-width and site candidate captures remain unverified. Local renderer capture attempts remain blocked: provided Chromium launcher has no binary; development renderer download returned HTTP 403 and was stopped; Linux Electron exited before producing a frame under managed socket restrictions. Existing approved screenshots are preserved. This is not a completed visual sign-off.

## Round 5 (screenshots, both apps)

Every README and site screenshot was retaken from current main in the dark theme. Desktop shots come from the fixture build at 2560 x 1600 with demo data. Android shots come from an emulator in demo mode (9:41, full battery, no notifications) at 1080 x 2400, talking to a local stand-in server. Both READMEs (English and Chinese) and both sites were rendered at 390 and 1440 wide, reviewed, fixed and rendered again.

Changed, desktop:
- A reply that became a reviewed screenshot table keeps its raw text folded under "Reply text", instead of repeating the rows as a column of `|` signs.
- The usage panel stays hidden when no reply reported tokens or a price, instead of saying "No totals reported".
- A long model name in the reply gutter wraps at word breaks, not one letter per line.
- Drive for Windows settings match the other cards, and its icon no longer copies Model connection's. Text areas in settings forms share the input style. Stacked checkboxes get room between them.
- On the site at phone width, screenshots crop to 5:4 from the top right, so text isn't cut mid-word.
- READMEs drop the star history chart and show chat, goal plan, screenshot results and usage. The Snip bullet links a snip capture.
- Capture tooling: fixtures for per-chat usage with timestamps, Drive settings and Snip to Ask. A showcase hook in the end-to-end run captures the goal plan, the combined branch and screenshot results. It swaps the test profile for a sample project path and refuses to save a page that shows this PC's account.

Changed, Android:
- Settings has "Paste a share code". It accepts Orbit Desktop's Copy share code (orbit-chat:v1:) as well as the exported JSON. An incomplete code or one from a newer Orbit says so.
- Importing one chat names it ("Import “Packing list for the ridge”?").
- A reply header stays on one line at 360dp, ending in an ellipsis beside the 2/2 pager.
- A reply from a server on your PC or network says "Local server", matching the spend receipt, instead of "Custom provider".
- In Ask another model, the model name no longer touches its radio button.
- READMEs group the source-build items and drop the star history chart. The site shows the compare and continued-chat shots at the same size.

Screenshots:
- Desktop: showcase/chat, fleet, goal-plan, screenshot-results, usage, snip, settings, drive; dark/setup.
- Android: showcase/chat, compare, import. The old drawer and settings shots were removed.

## Design refinement, December 18

A refinement pass, not a redesign. The look stays: Geist and Instrument Serif, the planet mark, dark first, the warm gold accent.

- [DESIGN.md](DESIGN.md) now sets the full system: five type sizes and three weights, a 4 px spacing grid, five corner radii plus the pill, which surfaces cast shadows, one icon per idea, and how copy should sound.
- The stylesheets use the system. 114 font sizes and 84 radii moved to tokens; 212 paddings, margins and gaps were rounded to the grid. Two duplicate `.modal` and `.setting-card` rules were merged.
- Every disclosure uses one turning chevron instead of the browser's triangle. The Drive card's sections are boxed like the other settings.
- Empty chat starters are concrete: "Explain it simply", "Draft a reply", "Read a file", "Plan the week".
- "Run first-run again" is now "Run setup again".
- Before and after images: [design-review](design-review/README.md).

Checks: lint, build, 2,575 tests, the full offscreen fixture review in all four variants (night, paper, midnight, 150% zoom).

Screenshots, after the refinement: showcase/chat, fleet, goal-plan, screenshot-results, usage, settings and drive, plus dark/setup, retaken at 2560 × 1600 from the same demo fixtures. The snip strip didn't change. The Android showcase shots show screens this pass didn't touch, so they stay.

## Design pass 2, December 18

The first refinement was too light: the empty chat still looked like a template. This pass changes what you see first.

- Empty chat: the four suggestion cards and the planet are gone. The greeting is smaller and muted. Below it: a drop zone that says Orbit takes two hundred screenshots at once, the last three chats with how long ago they changed, and the phone link (pair, or paired).
- Settings: a section list on the left, flat sections split by a rule, no icon chips or card boxes. The Drive and appearance sub-options are a plain list of rows. At narrow widths and 150% zoom the list becomes a row of tabs.
- Accent: peach is only for the primary action (send, save, start). New chat, the selected chat, segment and fleet tab selection, menu checks and section marks are neutral. A fleet task's Resume is secondary, so New task is the one primary on that screen.
- Site: checked against Linear and Raycast. The promo clip (glowing gradient, two-tone slogans) is replaced by the real receipts screenshot and three plain facts; headings are short sans statements; the "Make it yours." filler is folded into providers; one peach button. The README keeps the fare GIF.
- Before and after images: [design-review](design-review/README.md#pass-2).
