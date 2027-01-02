# Native package checks

Alongside the Windows package, CI builds a Debian package on Ubuntu 22.04 and an
ad-hoc-signed macOS app in an unsigned installer. These artifacts aren't releases.
The **Publish release** workflow builds the Debian package again for a release; the macOS one isn't included.
The smoke check installs the package and waits for a normal window, without disabling
the Chromium sandbox. Both packages use Pagoda's icon, drawn by `scripts/icon.mjs` like the
Windows one. Passing on these runners says nothing about other distributions.

## Commands

Tasks can run commands only on Windows, the one system with Pagoda's command sandbox. The same goes for
setup commands and **Test the combined result**. On Linux and macOS, models aren't
offered commands. They can read, search and change files, and name the commands for you to run in your own
terminal. A Fleet task [on a server](USER-GUIDE.md#work-on-a-server) can still run commands there.

## Saved keys on Linux

Pagoda saves provider keys, server sign-ins and the phone pairing key on Linux only when
GNOME Keyring or KWallet protects them. Without one, use a keyless route such as a
downloaded Ollama or LM Studio model. Nothing is ever saved in plain text.

- **Locked, missing or refused:** Pagoda saves nothing and keeps the files it has. Unlock or
  install the key store, then restart Pagoda. Electron asks for the key store once per start.
- **Another desktop, such as Sway or i3:** Electron doesn't pick a key store there. Install
  GNOME Keyring and start Pagoda with `--password-store=gnome-libsecret`, or use `kwallet6`,
  `kwallet5` or `kwallet` for KWallet.
- **A different key store:** A key saved with GNOME Keyring doesn't open with KWallet, or the
  other way around. Switch back and restart, or enter the key again.
- **Phones:** If you haven't used a phone, Pagoda doesn't ask for the key store until you open
  the Phone page.

Pagoda checks the key store's name, and then the encrypted bytes before it writes them. The name
alone isn't enough: when the key store can't be used, Electron still names it, says encryption
is available and uses a key that is the same in every copy. `src/main/key-store.ts` refuses those bytes.

`npm run test:key-store` saves and opens a synthetic key in Electron with a temporary GNOME
Keyring, and tries a locked one, a different one and none. The Ubuntu job runs it. KWallet
hasn't been tested with a real wallet.

## Electron switches

`scripts/electron-hardening.mjs` sets the Electron fuses in every package, before the macOS app is signed.
`scripts/check-package.mjs` reads them back from the installed program in CI. On macOS and Windows it also
checks that copies with a changed `app.asar` refuse to start. Electron has no such check on Linux.

## Not included

Windows Drive, region snipping and the Windows updater aren't part of either native package.
