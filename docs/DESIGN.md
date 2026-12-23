# Orbit Desktop · Observatory

A graphite desk with a single sea-green signal. The active thread gets a short
neutral line. On an empty desk the moon and greeting follow local time.
In Fleet, the same arc belongs to the work. No wallpaper, neon wash,
stock dashboards or ornamental animation.

## The scale

Set values once in [theme.css](../src/ui/theme.css), never in a panel.

| Role | Token and use |
| --- | --- |
| Depth | Night: `--bg` #16181A, `--sidebar` #191B1E, `--surface` #222428. Use `--inset` for a quiet row and `--raised` for the editor. Thin `--rule` lines beat nested cards. |
| Signal | Tide `--accent` #5FD0BF (#0F6B63 in the light theme) only for the one primary action on a screen (send, save, start), inline links, progress and focus. Selection, New chat, toggles and section marks stay neutral: `--surface-2` with `--text`. Pair `--accent-fill` with `--on-accent`. Saved appearance choices remap roles, never stack colors. Sun, Nebula, Ember and Glacier stay in Settings. The default is `defaultAccent` in [shared.ts](../src/shared.ts) and the base colors in theme.css. |
| Meaning | Warm white text, muted support, faint labels. `--positive`, `--warning` and `--negative` only reinforce words. Anything that waits for the person or warns uses `--warning`, never the accent. Syntax, diffs, user swatches and attachments retain their own meaning. |
| Type | Geist for everything, including greetings, empty-state headings and page titles. There is no second typeface. Respect the selected interface face. `--type-*`: micro 11, label 12, note 13, UI 14, reading 16, title 18, number 24, heading 32, greeting 44, and no size outside them. Use sentence case, 400 for body, 500 for emphasis in a line and 600 for titles and buttons. Tabular digits for changing values. |
| Space | `--space-1/2/3/4/5/6/8`: 4, 8, 12, 16, 20, 24, 32 px, on a 4 px grid. 2 px only nudges a hairline or an icon into optical alignment. Pair a close label with its field; leave more room between groups. If something feels cramped, add a step, not a pixel. |
| Shape | `--radius-tiny/small/control/card/panel`: 4, 6, 10, 16, 20 px, and `--radius-pill` for round buttons and dots. Keys and swatches are tiny, chips small, buttons, inputs, menus and thumbnails control, cards and dialogs card, the composer panel. |
| Elevation | Depth comes from a step in surface and a 1 px line. Only floating things cast a shadow: menus (`--menu-shadow`) and the composer (`--composer-shadow`). No glow, gradient or blur behind content. |
| Icons | Use [Icon](../src/ui/visuals.tsx) paths on a 24-unit grid with 1.75-unit rounded strokes. Use currentColor. No emoji. Decorative drawings are hidden from speech; icon-only controls have a name and a tooltip. One symbol per idea on a screen. Every disclosure uses the chevron, never the browser's triangle. |

The fonts ship offline in [public/fonts](../public/fonts), unchanged from
[Orbit for Android](https://github.com/orcaonmars/Orbit/tree/595c4e77c29f97b1d786ce9b6bf3f019ad78f882/app/src/main/res/font).
Keep the SIL Open Font License for [Geist](../public/fonts/OFL-Geist.txt) beside the font file.
The project page keeps its own fonts in [site/fonts](site/fonts).

## Behavior

- Lead with one next action. Keep the model, destination, safety choices, Stop and any pending decision in view. Put infrequent settings in named disclosures, never behind hover alone.
- A list can be waiting, empty, ready or unavailable. Announce a wait politely, say what belongs in an empty list and how to start, and offer a concrete recovery on failure. Never turn a failed fetch into a count of zero. For local lists the parent owns loading and errors.
- Keep focus visible. Let controls wrap, long text break, and dialogs scroll within the window. Preserve keyboard order and usable controls at 150% and 200%. Test forced colors and reduced motion.
- Use the existing `--easing` and `--motion-*` tokens: tap 100 ms, follow 128 ms, enter 150 ms, panel 200 ms. Only ongoing work repeats (cycle 1200 ms). Reduced motion shows a stable state with a text equivalent.

## Screens

- **Empty chat.** A quiet greeting, then only what Orbit can do: a drop zone for any number of screenshots, the last three chats, the phone link. No suggestion cards, no illustration.
- **Settings.** A section list on the left, flat sections on the right split by a rule. Sub-options are plain rows in a list, not boxes inside boxes. One primary button per section, at most. One line of help per setting and one **Advanced** disclosure per section, at most. Safety switches and warnings about money, keys, commands or data leaving the PC never go in Advanced; an advanced option keeps its own warning beside it.
- **Reply cost.** One muted line under a reply. Hover or focus opens the details. An unknown cost says so.

## Copy

Plain, specific and short, as a careful person would write it. Say what happens, then stop.

- Name the thing: "Save connection", not "Submit". "3 files changed", not "Changes detected".
- Lead with the outcome, then the reason: "Nothing was sent. The model is offline."
- No filler ("seamless", "unlock", "powerful", "let's get started"), no exclamation marks, no emoji.
- Starters and examples are concrete: real tasks with real nouns, ideally ones only Orbit does well.
- Errors say what to do next. Numbers are digits. Dates read "Today 14:10", "Yesterday" or "12 Dec".

## Visual review

Build and run the packaged renderer with the isolated demo fixtures. Check
the dark view at 1280 × 800, the compact and zoomed views, then a saved
light appearance. Compare the same route before and after. Look for
duplicate marks, orphaned words, hidden recovery actions, offscreen
menus and any loss of focus. Never use a signed-in profile, a live pairing
code or a real conversation for review captures. Keep before and after
images of each pass in [design-review](design-review/).
