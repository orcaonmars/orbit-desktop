# The Pagoda mark

One tilted ellipse with a gap around one dot. These drawings are the originals. Every other copy is made from them or checked against them, and the Android and desktop repositories hold the same files.

| File | Use |
| --- | --- |
| `hero.svg` | 128 px and larger |
| `app.svg` | 24 to 127 px |
| `micro.svg` | 16 to 23 px, on a 16 px grid |
| `lockup.svg` | The mark with the name, 80 px wide or more |

`../logo-on-dark.svg` is the lockup, and `../logo-on-light.svg` is the same drawing for light pages: name and ellipse `#111315`, dot `#8A5A00`, the accent of the light theme.

- Colors in icon files: plate `#111315`, mark `#ECEEF0`, dot `#FFC53D`. In the apps the dot has the chosen accent.
- In one color, everything is `#ECEEF0` or `#111315`.
- Keep free space around the mark of twice the width of the dot.
- No gradients, shadows, extra rings or a body in the middle.

The name is set in Schibsted Grotesk at weight 600 and outlined.

## Icon files

`scripts/build-icons.mjs` in the desktop repository makes every committed icon from these drawings. After a change, copy this folder to both repositories and run it for each:

```
node scripts/build-icons.mjs
node scripts/build-icons.mjs --android ../Orbit
```

The Windows, macOS and Linux icons are not committed. `npm run build` and the packaging script make them.
