# How Orbit Desktop protects your work

## Credentials and connections

Orbit uses Windows protection for saved provider keys. When you sign in through an installed client,
the client handles authentication. Orbit starts it directly, without a shell or a copy of its sign-in
files. Local model setup uses the loopback interface.

## Tasks and input

Built-in file operations check the selected folder and file identity. Plugins add reviewed Markdown
instructions, not executable code. Chat and Fleet ask before running commands or entering input in
a browser. Check the exact command before approving it: Windows restricts writes to the task folder,
its temporary area and locations Windows permits for everyone. Approved commands can read files
and use the network.

A shutdown, a service or disk change, deleting containers or cluster resources, a forced push, a
delete outside the project and dropping database tables always need a person's yes for that exact
command. No saved permission, hook or lead model can give it, and unattended work is refused. Orbit
looks for these in the command line. It is not a sandbox: a script can still do them unseen.

Drive previews tasks by default. For live tasks, check the active program and press F8 on the PC to
confirm each input. Moving the mouse pauses input. Use Stop to end the task.

## Phone access

Pair only after checking the PC fingerprint. One-time codes expire after five minutes. The connection
is authenticated and encrypted. You choose which task folders to share and can revoke a phone at
any time. Applying a finished Fleet run from the phone is a separate setting, off by default.
Phone approvals need a complete command or file preview. Risky commands need a second
confirmation. Browser input, Drive and external tools require desktop review.
