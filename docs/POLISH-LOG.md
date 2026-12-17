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
