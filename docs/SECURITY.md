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

Drive previews tasks by default. For live tasks, check the active program and press F8 on the PC to
confirm each input. Moving the mouse pauses input. Use Stop to end the task.

## Phone access

Pair only after checking the PC fingerprint. One-time codes expire after five minutes. The connection
is authenticated and encrypted. You choose which task folders to share and can revoke a phone at
any time. Applying a finished Fleet run from the phone is a separate setting, off by default.
Phone approvals need a complete command or file preview. Risky commands need a second
confirmation. Browser input, Drive and external tools require desktop review.
