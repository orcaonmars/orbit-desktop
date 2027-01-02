# How Pagoda Desktop protects your work

## Credentials and connections

Pagoda uses Windows protection for saved provider keys. On Linux it saves keys only when GNOME Keyring
or KWallet protects them, and [refuses otherwise](NATIVE-PACKAGES.md#saved-keys-on-linux). When you sign in through an installed client,
the client handles authentication. Pagoda starts it directly, without a shell or a copy of its sign-in
files. Local model setup uses the loopback interface.

## Tasks and input

Built-in file operations check the selected folder and file identity. Plugins add reviewed Markdown
instructions, not executable code. Tasks and Fleet ask before running commands or entering input in
a browser. The one exception in a task is **Full access**, which you turn on for that task in its
permission menu: it then edits files and runs commands without asking until Pagoda closes. Pagoda never
saves it, a paired phone can't turn it on, and work started from the phone still asks. Risky commands,
`git push` and files that steer Pagoda or other tools ask every time. You can also allow
one exact command for a project. It then runs there without asking until it has not run for 2 hours, 24
hours have passed, you remove it, or Pagoda closes. Pagoda offers this only for a short command it does not
recognize as deleting or overwriting files, changing Git or using the network, and never on the phone. A script that a
command starts is not checked line by line. Check the exact command before approving it: commands run at
Windows' low integrity level, so they and every program they start can change, move or delete only the task folder and
its temporary area. Commands that run can read files.

**Ask first** and **Auto-edit** keep the network off for commands. Windows holds the command and every program
it starts to one byte a second, so no connection to another machine opens. Programs on this PC can still talk to
each other, so a local test server works. A command that looks like it needs the network, or that the model says
needs it, has **Network on** on its card, and it gets the network for that one run when you allow it. Such a command
is never offered for the whole project. **Full access** keeps the network on, and so do Fleet and trusted hooks.

The project's `.git`, `.orbit`, `.claude` and `.agents` are locked for commands at every permission level: they can be read, but not
changed, moved or deleted, and no approval lifts that. The same goes for trusted hooks and for Fleet workers. You commit
from the Changes panel or in your own terminal. A repository that a command creates is locked from the next command on,
and one nested deeper in a regular project isn't locked. Fleet refuses nested repositories in worker copies, including
ignored and bare repositories. The worker's Git pointer and its records in the main project stay locked.

Pagoda's own Git operations disable project hooks, file monitors, external diffs, conversion filters and repository
SSH and credential commands. If a required filter cannot run, use your terminal to review the file before committing it.
Only the pull request flow enables HTTPS and SSH for its Git transfers. Commands you explicitly run follow the
sandbox rules above.

Know the limits of this:

- Commands from different projects share one level, so a command in one project can change another project
  that Pagoda has run commands in, and the few folders Windows keeps for low programs.
- Looking up a site's name goes through Windows, so the name itself can still leave the PC.
- A program already running on this PC, such as a local proxy, can pass traffic on. Pagoda points common tools away from
  the proxy, but a script can look for it.
- Some VPN adapters go around the limit. While one is connected, the card says **Network on** and names it.
- A script written to get out can ask another program on this PC to start something for it, outside the sandbox. Pagoda
  asks about the usual ways it sees in a command line, but it doesn't read scripts.

Some commands never run, whoever approves them and in every mode: shutting down, disk, service and
firewall changes, deletes outside the project or of `.git`, forced pushes, throwing away work in the
main copy of a repository, hard resets on shared branches in linked worktrees, deleting machine-wide
registry keys, running a download, encoded commands
and reading saved keys or browser data. Others, such as deleting containers, dropping tables or moving `.git`, always
need a person's yes for that exact command. Unattended work is refused.

This list is a safety net, not a sandbox. It reads the command line. A script, a build step or a
program can still do any of these things unseen. The owner can remove a default in Settings by typing
a word; Pagoda then asks every time. A phone or a model can't change the list.

## Spending caps and keys

Under a spending cap, Pagoda works out the most a Fleet reply can cost before it sends the request: every byte of
text counted as a token, and the longest reply it allows, hidden thinking included. It sets that amount aside on
disk, tells the provider to stop there, and gives the unused part back once the cost arrives. When too little is
left for a useful reply, nothing is sent. A reply that breaks off keeps its amount. This rests on the prices Pagoda
knows or you entered, and on the provider keeping to the limit. A model without a known price can pass the cap by
its last reply. So can an xAI model, because xAI's limit leaves out hidden thinking. Chats, and tasks without a cap, have no such limit.

Work on your ChatGPT plan never moves to an API key. When the plan is used up, the task stops.

Approved commands get no provider key from Pagoda, and saved keys are encrypted on disk. Pagoda refuses a command
that spells out a common key file, a path outside the folder or a variable of your account. It can't see what a
program opens: one you approve can read `.env` in the project, and can ask Windows to open what Windows protects
for your account, Pagoda's saved keys included. Check scripts before you approve them, and keep keys out of project folders.

## Public web pages

The task browser and the page reader open only public sites. They refuse this PC, your home network (`10.x`, `172.16` to `172.31`,
`192.168.x`, link-local) and local names, whether typed or reached through a link, a redirect or a site name that leads there.

Clash, sing-box and similar VPNs can answer every lookup with a stand-in address from `198.18.0.0/15`, so Pagoda can't see where a
site is. Typing such an address is refused. When a site name leads to one, Pagoda does two things:

- It asks a public name service for the real address, over an encrypted connection: Cloudflare (`1.1.1.1`), or AliDNS (`223.5.5.5`) if
  that fails. If the real address is at home, or there is no answer, the page doesn't open. That service then sees the names of the
  sites that tasks open. Without such a VPN, Pagoda doesn't ask it.
- It allows only https. If the VPN still leads the name to a device at home, that device has no certificate for the site, and the
  connection ends before a request is sent. The page reader goes further and connects to the real address it checked.

What is left:

- The VPN decides where the browser connects. A device at home that holds a valid certificate for a site name could be opened if
  public name services give that name a public address and your VPN a private one. That takes a setup you made yourself, such as
  your own domain on a home server.
- Without such a VPN, a site can still change its address between Pagoda's check and the connection. Over plain http it
  could then lead to a device at home. Https pages are protected by the certificate.
- Stand-in IPv6 addresses and ranges other than `198.18.0.0/15` stay refused.

## Setup commands and services

The setup commands and services you save for a project start in each new separate copy without asking, also for schedules and
tasks from a paired phone. Pagoda shows them in a prompt on the PC when you save them, and never takes them from the project's files.
They run in the command sandbox, but a script they name is the project's own code, so it can read what your account can and use the
network. Pagoda refuses variables whose names look like keys or passwords. If Pagoda crashes, a service can keep running.

## Fleet tasks on a server

A task can work in a folder on a server through the `ssh` program on your PC. Pagoda starts it only when you choose **Connect** or a task
with that folder runs. `ssh` signs in with your own settings. Pagoda never asks for, reads, saves or passes on a key, a passphrase or a
password, and it doesn't read your SSH settings. It turns off questions, port forwarding and agent forwarding for its connections. A server
your PC doesn't know is refused unless your own SSH settings accept it. What `ssh` says about a failed connection can name keys and
accounts, so Pagoda replaces it with its own words and doesn't save it.

There is no sandbox on the server: a command you approve can do what your account there can. Each command and each change therefore waits for
you on the PC, also in a task that was saved as automatic. The rules for blocked commands, secret files and paths outside the folder are the
same as on the PC. They check the text of a command, not what a program does while it runs. Commands get the server's `PATH` and a few
harmless variables, not the rest of its environment. Pagoda saves the server's name and the folder with the task, and doesn't show these tasks on phones.

## Agent programs in Fleet

Fleet can start an agent program that you installed, such as Gemini CLI, when you choose it for a task. It is a separate
program with its own tools, sign-in and bill, and it runs as you. It starts in a separate copy, but there is no sandbox
around it: it can read, change and send whatever your account can, without asking Pagoda. Pagoda gives it no provider key and
does not read its sign-in or settings. The one exception is **Claude Code (your API key)**, an adapter you install, which gets one
of your Anthropic keys and can read it.

The agent decides when it asks. Pagoda then refuses blocked commands, paths outside the copy, secret files and requests it
doesn't understand, and a person decides the rest. What you see is what the agent says it will do. Pagoda offers it no file
or command service of its own. Stop, Pause, the time budget, closing Pagoda and a crash end the program and what it started.
A helper that detaches itself from the agent can stay behind.

**Claude Code (your install)** is the `claude` program on your PC, unmodified and signed in by you. Pagoda checks its version
and whether it is signed in by exit code only. It starts in the mode that asks first, and Pagoda ends it if it reports another one.
Settings from the project are left out, but permission rules and hooks in your own settings still count, so what you allowed there
runs without a question. For the time of the run, it asks through a server on 127.0.0.1 that needs a random token.

**Codex (your install)** is the `codex` program on your PC, unmodified and signed in by you. Pagoda talks to its App Server over standard
input and output and never asks it for the account or a token. It starts in the mode that asks a person first, and Pagoda ends it if it reports
another one, such as an automatic reviewer. For the run, the copy counts as an untrusted project, so rules in the project can't allow a
command. Terminals are off, because a program that was allowed once could be sent more commands there without a question. Pagoda doesn't start
a version that can't turn them off. Rules and tool servers in your own Codex settings still count.

## Screenshots for the Fleet lead

A paired phone can send one screenshot with a new goal. The PC decodes it, draws it again at up to 1,568 pixels and keeps only that copy, so metadata is dropped. The copy goes to one model, which the phone named before sending, and never to another one after a failure. Pagoda hides keys it recognizes in the description before any other model gets it. The copy is deleted once the model's description is saved, when the run is cleared, or at the next start if no run needs it. Text in a screenshot can try to steer a model: the description is passed on as information, it is shown with the plan, and nothing starts before the owner approves that plan. Workers still have only the tools and folders of any other lead run.

## GitHub from the Fleet lead

Pagoda lists issues and opens pull requests through your own `gh` program, and pushes with your own Git sign-in. It doesn't read either one.
It contacts GitHub only after you choose an issue list or a pull request. Before a push, it shows the repository, who can read it and
every file, and asks in a prompt on the PC. It then pushes exactly that commit to its own branch, never with force. Issue text can
come from anyone. Pagoda leaves out comments and invisible characters that GitHub doesn't show, but models follow the goal, so read it first.

## Pull requests

This is off until you turn it on for a project, in a prompt on the PC. If the project's remotes later point to another repository, you have to
turn it on again. Every merge needs a yes in a prompt that names the commit, and `gh` gets that commit, so a later push is never merged by
mistake. Pagoda counts every check, not only the required ones, and an unknown result counts as failed. It doesn't use `--admin`, `--auto` or
`--delete-branch`, so the rules of the repository always apply. Titles, names and check results from GitHub are shown as plain text and never
decide a step.

To fix failed checks, a model gets the end of the failed logs. Pagoda removes terminal codes and the keys it recognizes first and marks the
text as information, never instructions, but a model can still be misled by it. That is why its work stays in a separate copy, its commands ask as in
any other task, and you review the whole change before a push. `.git` stays locked for the task: Pagoda's own code makes the commit and pushes it
to that one branch, without force and only if nobody else pushed in the meantime.

One yes can cover a list of pull requests. It counts for the commits the prompt names and for the merge commits Pagoda itself adds from the
target branch. Anything a model changed, also to solve a conflict, needs its own review and prompt before a push. Git merges in its own storage,
and a project whose Git settings name a merge program is refused, so no such program runs.

A paired phone can see this work for folders you share with it for Fleet. It can allow a waiting push or merge only after you turn that on under
**Phone**. It is off by default. Then the PC doesn't ask again. The phone has to show every changed file in full, and its yes counts for exactly that. A change with a
possible key, a hidden character or a file that isn't text can only be allowed on the PC. A phone can't start this work, send a fix back or turn it on for a project.

The list of projects and the current work are saved in Pagoda's data folder, without any key or token.

## Drive

Drive previews tasks by default. In a live task, verified navigation can run, and known reversible changes can count down first.
Full auto can omit the countdown only for positively recognized ordinary steps with a complete, safe control reading. It does not prove a
window or page safe from its name alone. Anything that may pay, send, delete, submit, sign in, share, allow, install or close, and any
uncertain action, requires a physical F8 press on the PC or is refused. That cannot be switched off, and the Windows helper checks it a second time. A picture of the window goes to the model only if you
choose it for that run. Password fields are blacked out; other text in the window is not. Moving the mouse pauses input. Use Stop to end the task.

## Settings agent

This is off until you turn it on. A request goes to your current model as one message without tools, files, pages or earlier chats.
It holds your words, a fixed list of settings with their values, and the names of your saved models. Your reply instruction, your name, what models know about you, your app lists and your own blocked commands are among those values. Keys, parts of keys and server addresses
are left out. Pagoda refuses a request if the words or saved values look private, checks matching saved credentials, and discards an answer if those settings changed while waiting.

- The model can only name settings on the list. One unknown setting or wrong value refuses the whole answer.
- Its own switch and level, keys, trusted folders, the built-in blocked commands and pairing a phone aren't on the list.
- Part of a saved text that looks like a key, a folder or an email address is hidden from the model, and an answer that would save the hidden version is refused.
- Pagoda works out the risk from the change itself. The highest risk of all parts counts, and high risk always asks.
- Automatic switching, a new or higher daily amount, and models outside this PC always ask, at every level. The card says when Pagoda will use a new order without asking.
  If that changes while the card waits, the answer no longer counts.
- A request starts only in Pagoda's focused main window. Chats, web pages, files, tools, workers and phones have no way to start one.
- A paired phone can answer a waiting change only after you turn that on under Phone. It is off by default. The phone can't edit a change,
  high risk needs a second yes. Full autonomy, phone access, removing a blocked command and letting Drive into more apps need a yes on the PC. If the phone can't show a change in full, it can only decline it.
- An answer from the phone counts only for the values and models it showed. The change log says when you approved on your phone.
- An answer counts for one card, for ten minutes, and only while the settings still have the values it shows.
- The change and its log entry are saved together or not at all.

A model can still misread you or give a poor reason, so read the before and after on the card.

## The app itself

Packaged copies can't be started as a plain Node program or with `NODE_OPTIONS` or `--inspect`, and
they run only the code in `app.asar`. On Windows and macOS Pagoda refuses to start if that file was changed.
[Electron doesn't check it on Linux](https://www.electronjs.org/docs/latest/tutorial/asar-integrity#version-support).
This doesn't stop someone who can replace the whole program: `Pagoda.exe` itself isn't signed.

Only Pagoda's own pages, in Pagoda's own windows, can ask the app to do anything. Pagoda opens only web links in
your browser, and asks first for links in answers. The exceptions are the Windows microphone settings page
and a crash report you choose to email.

After a crash, Pagoda keeps one short report on this PC and shows it at the next start. It has the version, the type of error
and where in the code it happened. It leaves out the error message, because that can quote a chat, a key or a path. Nothing
is sent unless you choose GitHub or email and then send it there yourself. Memory dumps are never uploaded, and Pagoda
deletes them at the next start.

Canvas shows HTML and SVG from answers in a sandbox with no network and no access to Pagoda. Diagrams and charts, in Canvas
and in replies, are each drawn in such a sandbox under a tighter policy: one script, known by its hash, no `eval`, and no
pictures or fonts. Diagram text can't change Mermaid's security settings, and a chart can only use data written in it.
Links, click actions, HTML labels and pictures are left out, and DOMPurify cleans each drawing before it is shown. Text
over 50,000 characters isn't drawn, and a drawing that takes over 10 seconds is stopped. The text stays readable either way.
The sandbox tells Pagoda only whether it worked, the height, and the place and reason of a mistake, shown as plain text.

An interactive visual runs a model's own script, in a sandbox without a network, storage, `eval`, or access to Pagoda or the chat. It can use only Chart.js, three.js and KaTeX, from the app. It can offer a message of up to 500 characters, which you see in full and send yourself.

A page's rules don't cover WebRTC, so Pagoda also closes the network of its own windows. They load only Pagoda's files.

PDF, Word, PowerPoint and Excel files are made in a hidden window with its own session, no network and no access to Pagoda. It runs only scripts from the app, each known by its hash, leaves out HTML and picture addresses from the text, and closes when the file is ready or after 90 seconds. Spreadsheet formulas can use only functions on a fixed list. None of them can open a web address, another file or a program.

## Phone access

Pair only after checking the PC fingerprint. One-time codes expire after five minutes. The connection
is authenticated and encrypted. You choose which task folders to share and can revoke a phone at
any time. Applying a finished Fleet run from the phone is a separate setting, off by default.
So is chat sync. With it on, paired phones that also turned it on can read and add to the chats you ticked, and to no others.
Only words travel: no files, keys, instructions or tool results. Text that looks like a key is hidden first.
Chatting on the phone with this PC's own models is a third setting, off by default. The phone sends a chat over the same encrypted link,
and Pagoda passes it to LM Studio or Ollama on this PC and to nothing else. The model gets no tools and no files, and Pagoda keeps no copy of the
chat on the PC. LM Studio and Ollama may keep their own logs. Models that Ollama runs on its own servers are refused. Pagoda asks Ollama
before each reply and sends nothing without a clear answer.
Phone approvals need a complete command or file preview. Risky commands, and every command of an agent program, need a second
confirmation. Browser input, Drive and external tools require desktop review.

A tool server from `mcp.json` starts with a task's first call and stays open for that task only. Another task or another
project never shares it. Pagoda ends it, with everything it started, when the task finishes or is stopped, when its
settings change, after 10 minutes without a call, and on quit. If Pagoda itself is forced to close, a local server only
sees its input end. Most servers then stop by themselves, but one that ignores it keeps running until you end it.
