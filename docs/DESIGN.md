# Pagoda Desktop · Observatory

A graphite desk with one amber signal. The active thread gets a short
neutral line. An empty desk shows the model's name.
In Fleet, the same arc belongs to the work. No wallpaper, neon wash,
stock dashboards or ornamental animation.

## Guardrails

The guardrails and tokens come first when they differ from a later section. Code that still differs moves to them step by step.

1. One accent, one job: the single primary action, links, focus ring, progress, and the logo dot. Never selection, tabs, icons, section marks, eyebrows or decoration.
2. Color means state. Warning, error and success always come with an icon and a word. No color-only dots. Nothing blinks.
3. Colors only from theme tokens. No raw hex outside theme files. No #000 except Midnight. No gradients, glow, blur, glass, grids or starfields. Allowed: the composer fade and the code-scroll edge fade.
4. Two typefaces: the UI face and one mono. Weights 400/500/600. Mono only for code, commands, paths and model IDs. No serif titles, italic accent words or all-caps eyebrows.
5. Sizes only from tokens: type scale, space, radius, icon sizes, widths. Child radius <= parent.
6. No card unless it holds an interaction. Never nest cards. No icon tiles on section headers. At most one primary button per screen or section.
7. Android uses OrbitDialog, OrbitTextField, OrbitButton, OrbitSnackbarHost, OrbitIndicator, OrbitListRow, OrbitSearchField, OrbitDivider. Never AlertDialog, OutlinedTextField, Toast, CircularProgressIndicator or raw icon dp sizes outside ui/components and ui/theme. Desktop uses the single .primary/.secondary, input and .modal rules.
8. Icons from the app's own set. No sparkle, robot, rocket, emoji, or stock orbit icon as the logo. The orbit motif is one tilted hairline ellipse with one dot: logo, thinking indicator, and at most one empty state.
9. Motion: keyboard and 100+/day actions don't animate. Routine UI <= 200 ms, transform and opacity only, ease-out. Standard springs (damping 0.9) for routine UI; hero spring only for send, reply finished, Fleet task done, first run done. Honor reduced motion and the in-app setting. Never block input. Never transition: all.
10. Every view designs empty, loading (nothing under 1 s, then the orbit dot; elapsed time after 3 s), error (what happened + a fix button, input kept) and long-run (step list + elapsed time, never a fake percent) states.
11. Copy: verb + object buttons, never "OK". Sentence case. No time-of-day greeting, no "Still up?", no "we" voice, no exclamation marks, no em dashes, no "seamless", "powerful", "unleash". One noun per concept: model (what you chat with), provider (who hosts it), assistant (saved persona). Strings over 120 characters need a Details disclosure. Whole interpolated strings, never glued fragments. Curly apostrophes.
12. Every visual PR shows before/after screenshots, dark and light. Text >= 4.5:1, control borders >= 3:1, checked by test.

### Parts that Pagoda's agents share

These hold wherever an agent works: chat, Fleet and Drive. Code that differs moves to them step by step.

13. **Disclosures and fields.** One chevron for every disclosure and one rule for every field. A place sets a width or a height, never its own border, corner or fill.
14. **Approvals.** One card everywhere: who asks, a question as the title, the exact object, the reason, then numbered choices. Never red or green on the card. An approval waits for the person and never settles itself. A standing permission shows its exact scope, can be removed and runs out. Nothing that can't be undone gets one.
15. **Modes are enforced.** Plan has no tools that write. What a mode or a permission allows is decided in the main process, not by a sentence to the model.
16. **Plans.** Numbered steps with their files. A plan never starts on a timer, and risky steps still ask.
17. **While it works.** One line over the message box says the step, the time and how to stop. One looping animation per window. Stop keeps the work done so far and offers Continue. The message box stays open, and what is sent waits in a visible queue.
18. **Going back.** A rewind names what each choice changes before it is made, and says that changes made by commands aren't undone.
19. **Steps and changes.** Reading steps fold into one line. Long output shows its start and its end. In a diff only the sign has color, on a quiet tint.
20. **Meters.** Neutral until a limit is close, then the warning color with a word. Never shaped like a spinner. A missing count stays missing.
21. **Notifications.** Only Needs you, Done and Failed, and only for what isn't on screen. A click opens that exact item. No approving from a notification.
22. **Fleet.** Needs you, Ready to review, Working, Finished, in that order. A row moves only when its state changes.
23. **Drive.** A still frame and a pill say that Pagoda is using the PC. It asks for each app and before anything that leaves the PC, and pauses when the person takes the mouse.
24. **Keys.** Every shortcut is shown where its action is. Esc closes the topmost thing first, stops the run last and never clears typed text.

## Shared tokens

The same values on Android and desktop.

```text
Night (default for new installs; never change a saved choice):
 bg #111315, sidebar #15181B, surface #1B1E22, raised #202428, surface2 and bubble #272B30, code #0C0E10,
 line #343A40 (dividers only), fieldLine #6E747B (borders of inputs and controls, >=3:1 on every surface),
 text #ECEEF0, textReading #DCDFE3 (reply prose), muted #A6ADB4, faint #8E959D, scrim #080A0C at 68%.
Paper (light): bg #F6F7F8, sidebar #EFF1F3, surface/raised #FFFFFF, surface2/bubble #ECEEF0, code #F1F3F5, line #DADDE1,
 fieldLine #7B828A, text #15181B, textReading #15181B, muted #4A5158, faint #5F666E, scrim #15181B at 38%.
Midnight (OLED option): bg #000000, sidebar #0B0C0D, surface #111315, raised #15181B, surface2 #1B1E22, line #2A2F34, Night text tiers.
State (Night / Paper): negative #FF8A80 / #B3261E, positive #6FCF8E / #2F6B3A. Warning: orange, #FF9548 / #A34A00, because amber is the accent. Always with an icon and a word.
Accent: Signal (Night #FFC53D, hover #FFD36B, on-accent #111315; Paper text #8A5A00, fill #FFC53D with a 1px #8A5A00 edge, on-accent #15181B).
Type scale (size/line, weight): caption 12/16 400; label 13/18 500; UI 14/20 desktop, 15/21 Android, 400; reading 16/26 400;
 subtitle 16/22 500 (Android titleSmall); title 18/24 600 (-0.01em); large title 20/26 600 (Android titleLarge);
 headline 24/30 600 (-0.015em); display 32/38 desktop, 34/40 Android, 600 (-0.02em), first run only; code 13/20.
 Weights 400/500/600 only. Tabular figures for numbers (CSS font-variant-numeric: tabular-nums; Compose fontFeatureSettings "tnum").
Space: 2, 4, 8, 12, 16, 20, 24, 32, 48. No new uses of 6.
Radius: small 6 (inline code, tags, kbd); control 8, on Android 10 (buttons, inputs, rows, notices, snackbar); card 12, on Android 16 (cards, menus, popovers, tiles);
 panel 16, on Android 20 (dialogs, composer, sheet tops, side panels); pill (chips, segment tracks); circle (avatars, Send). Child radius <= parent.
Icons: the apps' own sets only, 24 grid, 1.75 stroke; sizes 16, 20, 24.
Elevation: lighter surface + 1px line hairline. Shadows only on desktop menus, popovers, dialogs:
 0 1px 0 rgba(0,0,0,.12), 0 2px 3px rgba(0,0,0,.12), 0 6px 12px rgba(0,0,0,.08).
Desktop z-index: --z-bar 10, --z-popover 20, --z-scrim 21, --z-overlay 30, --z-toast 40.
Motion durations: instant 0, tap 100, follow 128, enter 150, panel 200, sheet 300, cycle 1200 ms. Exits about 70% of enter.
Easing: default cubic-bezier(.22,.75,.24,1); strong out (.23,1,.32,1); move (.2,0,0,1); exit (.3,0,1,1); drawer (.32,.72,0,1).
Springs (Compose spring(dampingRatio, stiffness)): fast 0.9/1400, default 0.9/700, slow 0.9/300; effects 1.0/3800, 1600, 800;
 hero 0.8/380 (send bubble, first-run mark only).
CSS --ease-spring: linear(0, 0.043, 0.142, 0.265, 0.392, 0.51, 0.615, 0.704, 0.776, 0.835, 0.88, 0.915, 0.941, 0.961, 0.974, 0.984, 0.991, 0.995, 1)
CSS --ease-spring-hero (410ms): linear(0, 0.078, 0.246, 0.433, 0.604, 0.744, 0.848, 0.92, 0.967, 0.994, 1.008, 1.014, 1.015, 1.013, 1.011, 1.008, 1.005, 1.003, 1)
 Wrap linear() in @supports with a cubic-bezier fallback; transform only.
```

## The scale

Set values once in [theme.css](../src/ui/theme.css), never in a panel.

| Role | Token and use |
| --- | --- |
| Depth | Night: `--bg` #111315, `--sidebar` #15181B, `--surface` #1B1E22. Use `--inset` for a quiet row and `--raised` for the editor. Thin `--rule` lines beat nested cards. |
| Signal | `--accent` #FFC53D (#8A5A00 in the light theme) only for the one primary action on a screen (send, save, start), inline links, progress and focus. Selection, New chat, toggles and section marks stay neutral: `--surface-2` with `--text`. Pair `--accent-fill` with `--on-accent`. Saved appearance choices remap roles, never stack colors. Sun, Tide, Nebula, Ember and Glacier stay in Settings. The default is `defaultAccent` in [shared.ts](../src/shared.ts) and the base colors in theme.css. |
| Meaning | Off-white text, muted support, faint labels. Edges of inputs and controls use `--field-line`, dividers `--line`. In code, keywords follow the accent. `--positive`, `--warning` and `--negative` only reinforce words. Anything that waits for the person or warns uses `--warning`, never the accent. Syntax, diffs, user swatches and attachments retain their own meaning. |
| Type | Schibsted Grotesk for everything, including empty-state headings and page titles. Commit Mono only for code, commands, paths and model IDs; counts, times and costs stay in the UI face. There is no third typeface. Respect the selected interface face. `--type-*`: label 12, note 13, UI 14, reading 16, title 18, number 24, heading 32, and no size outside them. Titles tighten: 32 px by -0.02em, 24 px by -0.015em, 18 px by -0.01em. A line has at most two middle dots, a title none. Use sentence case, 400 for body, 500 for buttons and emphasis in a line, and 600 for titles. Tabular digits only for whole numbers that change or line up, and for running clocks. Never for sentences or amounts: in this typeface they also widen the period, comma and colon. |
| Space | `--space-1/2/3/4/5/6/8/12`: 4, 8, 12, 16, 20, 24, 32, 48 px, on a 4 px grid. `--space-half`, 2 px, only nudges a hairline or an icon into optical alignment. Pair a close label with its field; leave more room between groups. Reply prose stays under 80 characters a line (`--prose-width`); code and tables use the whole 768 px column. If something feels cramped, add a step, not a pixel. |
| Shape | `--radius-tiny/small/control/card/panel`: 4, 6, 8, 12, 16 px, and `--radius-pill` for round buttons and dots. Keys and swatches are tiny, chips small, buttons, inputs, menus and thumbnails control, cards card, dialogs and the composer panel. |
| Elevation | Depth comes from a step in surface and a 1 px line. Only menus, popovers and dialogs cast a shadow (`--menu-shadow`). The composer is `--raised` with a line. No glow, gradient or blur behind content. |
| Icons | Use [Icon](../src/ui/visuals.tsx) paths on a 24-unit grid with 1.75-unit rounded strokes. Use currentColor. No emoji. Decorative drawings are hidden from speech; icon-only controls have a name and a tooltip. Set `title` for it: [tooltip.ts](../src/ui/tooltip.ts) draws it in Pagoda's style, after 500 ms and at once beside an open one, with the keys from `aria-keyshortcuts`. One symbol per idea on a screen. Every disclosure uses the chevron, never the browser's triangle. |

Both faces are bundled from the `@fontsource` packages, so nothing loads from the web. They are under the SIL Open Font
License, which ships in the app's `licenses` folder. Pagoda for Android uses the same two.
The project page keeps its own fonts in [site/fonts](site/fonts).

## Behavior

- Lead with one next action. Keep the model, destination, safety choices, Stop and any pending decision in view. Put infrequent settings in named disclosures, never behind hover alone.
- A list can be waiting, empty, ready or unavailable. Announce a wait politely, say what belongs in an empty list and how to start, and offer a concrete recovery on failure. Never turn a failed fetch into a count of zero. For local lists the parent owns loading and errors.
- Keep focus visible. Let controls wrap, long text break, and dialogs scroll within the window. Preserve keyboard order and usable controls at 150% and 200%. Test forced colors and reduced motion.
- Use the existing `--easing` and `--motion-*` tokens: tap 100 ms, follow 128 ms, enter 150 ms, panel 200 ms. Only ongoing work repeats (cycle 1200 ms). Reduced motion shows a stable state with a text equivalent.
- **Motion.** `src/ui/motion.ts` holds what CSS can't do alone, and loads after the first screen. A press scales a control to .97. A sent message rises out of the box. When a reply finishes, its dot completes the turn and rests, then the buttons, usage line and follow-ups appear. A finished Fleet task closes its ring and pulses once. Tabs fade in 128 ms and main views cross over in 200 ms, after a click only: shortcuts are instant.
- **Replies being written.** Tokens are painted once a frame. Only a new word fades in; code, math and tables don't. The chat follows only from within 60 px of its end. A wait shows nothing for a second, then the dot, then the seconds from the third one on. One live region says "Still working" every five seconds, and the finished reply is read once. A stopped reply keeps its text and offers Continue.
- **Reduce motion** in Settings, Appearance sets `data-motion="reduced"` on the page. It adds to the computer's own setting and never overrides it. New motion must stop for both.

## Screens

- **Empty chat.** The mark, then the model's name as the title, over the message box and as wide as it. One thing stands out: the drop row for screenshots and files. An assistant's own prompts and the phone link are plain rows. No greeting, no recent chats (the sidebar has them), no illustration.
- **Setup.** Local models first, then a key, then ChatGPT sign-in. A server found on this PC is named on the choice itself, so nothing moves. Check the key before asking for a model. Never pick a hosted model for the person. The example says that it is one.
- **Answers can be wrong.** Said on the first page of setup and in Settings, About Pagoda. Never under the message box.
- **Settings.** A section list on the left, flat sections on the right split by a rule. Sub-options are plain rows in a list, not boxes inside boxes. One primary button per section, at most. One line of help per setting and one **Advanced** disclosure per section, at most. Safety switches and warnings about money, keys, commands or data leaving the PC never go in Advanced; an advanced option keeps its own warning beside it.
- **Reply cost.** One muted line under a reply. The newest reply's line gives tokens, cost and time, with unknown parts left out. Hover or focus opens the details. An unknown cost says so.
- **Thinking.** One dot travels a tilted hairline ellipse in 1.2 seconds. Without motion the dot rests and the word "Thinking" stands beside it.

## Copy

Plain, specific and short, as a careful person would write it. Say what happens, then stop.

- Name the thing: "Save model", not "Submit". "3 files changed", not "Changes detected".
- One word for each thing. You chat with a **model**, hosted by a **provider**. It writes **replies**. A saved character is an **assistant**. A Fleet unit is a **task**, run by a **worker**. Pagoda **needs you** when it asks; finished changes are **ready to review**. Steps are **allowed** or not run; only a lead's plan and its result are approved. **Stop** keeps the work. A connection is the network, nothing else. `test/copy-rules.test.tsx` holds this.
- Lead with the outcome, then the reason: "Nothing was sent. The model is offline."
- No filler ("seamless", "unlock", "powerful", "let's get started"), no exclamation marks, no emoji.
- Starters and examples are concrete: real tasks with real nouns, ideally ones only Pagoda does well.
- Errors say what to do next. Numbers are digits. Dates read "Today 14:10", "Yesterday" or "12 Dec".

## Visual review

Build and run the packaged renderer with the isolated demo fixtures. Check
the dark view at 1280 × 800, the compact and zoomed views, then a saved
light appearance. Compare the same route before and after. Look for
duplicate marks, orphaned words, hidden recovery actions, offscreen
menus and any loss of focus. Never use a signed-in profile, a live pairing
code or a real conversation for review captures. Add before and after
images of each pass to the pull request.
