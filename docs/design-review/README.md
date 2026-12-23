# Design review

Before and after pairs from the design refinement pass. Each pair is the same fixture at 1280 × 800 in the night theme, captured offscreen with `--orbit-capture`.

| Screen | What changed |
| --- | --- |
| `desktop-empty` | Starters say what to bring: a term, a message to answer, a file, a week to plan. |
| `desktop-settings-drive` | Drive sections are boxed rows with the same chevron as every other disclosure, and the spacing is on the 4 px grid. |
| `desktop-settings-connection` | Type sizes and corners now come from the scale in [DESIGN.md](../DESIGN.md). |

## Pass 2

Pairs named `*-pass2-before.png` and `*-pass2-after.png`; the befores are the state after pass 1.

| Screen | What changed |
| --- | --- |
| `desktop-empty-pass2` | The four suggestion cards and the planet are gone. A smaller greeting, a drop zone that says two hundred screenshots are fine, the last chats with their times, and the phone link. |
| `desktop-settings-pass2` | A section list on the left; sections are flat, split by a rule, with no icon chips or card boxes. |
| `desktop-settings-drive-pass2` | Drive's options are one plain list of rows instead of stacked boxes. |
| `desktop-chat-pass2`, `desktop-fleet-pass2` | New chat, the selected chat and fleet tabs are neutral; peach is left for send and the one primary action. A task's Resume is a secondary button. |
| `site-pass2` (`-wide` at 1440 px, `-phone` at 390 px) | The landing page, checked against Linear and Raycast. The promo clip with its glowing gradient background and two-tone slogans is gone; the photo section shows the real receipts result instead, with three plain facts. Section headings are short sans statements instead of serif slogans, the filler "Make it yours." section is folded into providers, and only the top download button is peach. |
| `site-tide` (before on the left, after on the right) | The page title is Geist 600 instead of Instrument Serif, and the download button is Tide, like the app. |

## One typeface

Pairs named `*-geist-dark-*` and `*-geist-light-*`, 1280 × 800 at 2x, from the accessibility check's sample data. The greeting is held at "Good afternoon" so each pair matches.

| Screen | What changed |
| --- | --- |
| `desktop-empty-geist`, `desktop-settings-geist`, `desktop-dialog-geist` | Titles are Geist 600 instead of Instrument Serif, at the same sizes. The dialog is the review before a reply continues on another service. |

## Diagrams in Canvas

Pairs named `desktop-canvas-diagram-dark-*` and `desktop-canvas-diagram-light-*`, 1280 × 800 at 2x, captured with `--orbit-capture=canvas-diagram --orbit-capture-hires`.

| Screen | What changed |
| --- | --- |
| `desktop-canvas-diagram` | A `mermaid` block opens as a drawing in Orbit's neutral colors. Before, Canvas showed only its text. |

## Calm settings and one cost line

Pairs named `*-calm-dark-*` and `*-calm-light-*`, 1280 × 800 at 2x, from the accessibility check's sample data.

| Screen | What changed |
| --- | --- |
| `desktop-settings-connection-calm` | Refresh models sits beside the model it refreshes. Connection options and Provider relay share one Advanced disclosure. |
| `desktop-settings-drive-calm` | Six disclosures are one. The app lists and task access come first, with one line of help each. |
| `desktop-reply-cost-calm`, `desktop-reply-cost-details-calm` | Each reply has one muted cost line. Its details open on hover or focus. The chat's total is one short line. |

## Tide by default

Pairs named `*-tide-dark-*` and `*-tide-light-*`, made the same way as the Geist pairs.

| Screen | What changed |
| --- | --- |
| `desktop-empty-tide`, `desktop-chat-tide`, `desktop-settings-tide` | A new install starts with the Tide accent instead of Sun. Nothing moved. |
| `desktop-approval-tide` | Waiting for approval has its own yellow. It used to borrow the accent. |

`desktop-icon-flat-before.png` and `-after.png` are the 256 px app icon from `scripts/icon.mjs`. The dot is one flat amber now, like on Android.

## Local model first

Pairs named `*-local-first-dark-*` and `*-local-first-light-*`, 1280 × 800 at 2x, from the accessibility check's sample data.

| Screen | What changed |
| --- | --- |
| `desktop-setup-local-first` | A free model on this PC comes first and stands out, with what it needs. Then an API key, then the ChatGPT plan. |
| `desktop-setup-ollama-missing-local-first` | Without Ollama, the steps are spelled out and its download page is the main action. |
| `desktop-empty-local-first` | One line with the real limits instead of two lines of description. |

## Copy diagnostics

| Screen | What changed |
| --- | --- |
| `copy-diagnostics` | Settings, General: one button and one line on what it copies, in both themes. The button says Copied after a press. |
