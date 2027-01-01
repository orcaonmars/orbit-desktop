# Drive helper pipe, version 2

Orbit and its Windows helper talk only over the private pipes of the helper process. Each direction writes a JSON object in strict UTF-8, then LF (header limit 128 KiB). A header is exactly what `JSON.stringify` writes: no BOM, spare space, repeated or extra fields. Every header starts with `v:2`, the session's number and a per-direction `seq` that starts at 1 and increases by 1. Never log pipe contents.

| Orbit sends | Fields | The helper answers | Fields |
| --- | --- | --- | --- |
| start | None; first and once | Nothing, or listening if "stop" can be said | heard |
| look | None | window | Program name and file, before any control is read |
| read | picture (`none`, `overview`, `window`), edge, kilopixels | frame | Increasing frame ID, width, height, encoding, byte length, place, auto, controls |
| step | Current frame ID, increasing step ID, canonical Drive action line of up to 2,050 characters, minimum review level | result | Matching IDs, status, review and action time; never the typed text |
| again | Frame ID | same | Whether the window still has the same controls after a step, and which has the focus |
| point | Frame ID, up to three marks | pointed | Whether Windows read them aloud |
| pause, resume | None | paused, resumed | None. The helper also sends paused by itself when the owner takes over |
| stop | None; discards pending work | The helper ends | |

The [executable schema](../src/main/drive/wire-v2.ts) defines exact field names and limits. A frame line is immediately followed by exactly `bytes` raw PNG bytes, **no trailing separator**; controls-only frames use zero and `none`. Image bytes are counted, never searched for LF. Mismatched or oversized images end the session. Controls are in pixels of the frame. `place` says where the frame is on the desktop, so that Orbit's own windows can stay clear of a target; it never reaches a model. `hidden` marks a control on which the helper would refuse every step. Control names cross the pipe, field contents never do.

The [session checker](../src/main/drive/wire-session.ts) sees both directions. One request waits for its answer at a time. A step needs the current frame and a control that isn't hidden in it. After a step, that frame counts again only once the helper answered `same`. A pause drops the pending request and the frame, and a new look and reading are needed after it. The helper checks the order and the IDs itself, and verifies the foreground window and the control again immediately before input. It takes the stricter review level; a message cannot supply a physical F8. When either side breaks the contract or the pipe closes, the session ends without replay. There is no other version to fall back to.

In `type 3 "text"` the text is written as JSON writes it: `\"` for a quote, `\\` for a backslash, `\n` for a new line and `\t` for a tab. The helper decodes it,
checks the decoded text and types exactly that. How to use Drive is in [Drive on Windows](DRIVE.md).
