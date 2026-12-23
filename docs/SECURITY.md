# How Orbit Desktop protects your work

## Credentials and connections

Orbit uses Windows protection for saved provider keys. On Linux it saves keys only when GNOME Keyring
or KWallet protects them, and [refuses otherwise](NATIVE-PACKAGES.md#saved-keys-on-linux). When you sign in through an installed client,
the client handles authentication. Orbit starts it directly, without a shell or a copy of its sign-in
files. Local model setup uses the loopback interface.

## Tasks and input

Built-in file operations check the selected folder and file identity. Plugins add reviewed Markdown
instructions, not executable code. Chat and Fleet ask before running commands or entering input in
a browser. Check the exact command before approving it: Windows restricts writes to the task folder,
its temporary area and locations Windows permits for everyone. Approved commands can read files
and use the network.

Some commands never run, whoever approves them and in every mode: shutting down, disk, service and
firewall changes, deletes outside the project or of `.git`, forced pushes, throwing away work in the
main copy of a repository, deleting machine-wide registry keys, running a download, encoded commands
and reading saved keys or browser data. Others, such as deleting containers, dropping tables or moving `.git`, always
need a person's yes for that exact command. Unattended work is refused.

This list is a safety net, not a sandbox. It reads the command line. A script, a build step or a
program can still do any of these things unseen. The owner can remove a default in Settings by typing
a word; Orbit then asks every time. A phone or a model can't change the list.

Drive previews tasks by default. For live tasks, check the active program and press F8 on the PC to
confirm each input. Moving the mouse pauses input. Use Stop to end the task.

## The app itself

Packaged copies can't be started as a plain Node program or with `NODE_OPTIONS` or `--inspect`, and
they run only the code in `app.asar`. On Windows and macOS Orbit refuses to start if that file was changed.
[Electron doesn't check it on Linux](https://www.electronjs.org/docs/latest/tutorial/asar-integrity#version-support).
This doesn't stop someone who can replace the whole program: `Orbit.exe` itself isn't signed.

Only Orbit's own pages, in Orbit's own windows, can ask the app to do anything. Orbit opens only web links in
your browser, and asks first for links in answers. The Windows microphone settings page is the one exception.

## Phone access

Pair only after checking the PC fingerprint. One-time codes expire after five minutes. The connection
is authenticated and encrypted. You choose which task folders to share and can revoke a phone at
any time. Applying a finished Fleet run from the phone is a separate setting, off by default.
Phone approvals need a complete command or file preview. Risky commands need a second
confirmation. Browser input, Drive and external tools require desktop review.
