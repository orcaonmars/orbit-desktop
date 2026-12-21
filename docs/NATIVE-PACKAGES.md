# Native package checks

Alongside the Windows package, CI builds a Debian package on Ubuntu 22.04 and an
ad-hoc-signed macOS app in an unsigned installer. These artifacts aren't releases.
The smoke check installs the package and waits for a normal window, without disabling
the Chromium sandbox. Both packages use Orbit's icon, drawn by `scripts/icon.mjs` like the
Windows one. Passing on these runners says nothing about other distributions.

Linux is for keyless routes such as a downloaded Ollama or LM Studio model. Orbit
doesn't open or save credentials there, including pairing credentials. The encryption
API cannot prove it used a protected OS store rather than a fallback. Windows Drive,
region snipping and the Windows updater aren't part of either native package.
