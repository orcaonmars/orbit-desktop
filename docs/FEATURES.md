# What Pagoda does

| Standout | Use it | Evidence |
| --- | --- | --- |
| Hundreds of screenshots | Attach a batch to a vision model and inspect its numbered sources. | [Photo demo and disclosure](../README.md) |
| What a run can touch | Before a Fleet task, plan or lead run starts, see the folders, network, credentials, cap and models it gets, and who bills each model. Unknown values say so. | [Fleet screen](USER-GUIDE.md#task-fleet) |
| Spending cap and keys | Under a cap, Pagoda sets aside the most a Fleet reply can cost before sending it, for models whose price it knows, and never moves work from your ChatGPT plan to an API key. Commands get no provider key from Pagoda; a program you approve can still read what your account can. | [Security](SECURITY.md#spending-caps-and-keys) |
| Fleet planner | Draft a goal with a local model, review its tasks, run in separate copies, and explicitly review combination. | [Fleet screen](screenshots/showcase/fleet.png), [protocol and plan contract](PROTOCOL.md) |
| Mixed models in one Fleet run | Choose the lead's model and the models its workers may use. The lead picks one per task with a reason and a rough cost, and you can change any pick, also mid-task. | [User guide](USER-GUIDE.md#models-for-a-lead-run) |
| Review of the whole result | When several Fleet workers changed files, one more model request looks at all changes together, inside the spending cap. It advises; you decide. | [User guide](USER-GUIDE.md#the-review-of-all-changes-together) |
| Combined test before applying | Run your build and test commands on a Fleet run's finished work combined with your current branch, in a separate copy. A failure blocks applying it. | [User guide](USER-GUIDE.md#test-the-result-before-you-apply-it) |
| Guide a lead run | Tell all unfinished tasks or one of them what to do differently while they work, and try failed or stopped tasks again without redoing accepted work, on the PC or from a paired phone. | [User guide](USER-GUIDE.md#guide-a-lead-run-and-try-again) |
| Issue to pull request | Start a Fleet lead run from a GitHub issue, then push its finished branch and open a pull request after a review and a prompt on the PC. Uses your own gh program. | [User guide](USER-GUIDE.md#from-a-github-issue-to-a-pull-request) |
| Merge pull requests | See a project's open pull requests with their checks, conflicts and reviews. Merge one after a prompt on the PC, now or once its checks pass. Uses your own gh program. | [User guide](USER-GUIDE.md#merge-pull-requests) |
| One goal in several projects | Take a Fleet lead goal through up to four Git projects, one after another. Each keeps its own plan approval, branch and apply, under one spending cap. | [User guide](USER-GUIDE.md#one-goal-in-several-projects) |
| Undo applied work | Take an applied Fleet run out of your branch again with one new commit, after a review and a prompt on the PC. | [User guide](USER-GUIDE.md#undo-applied-work) |
| Workers that don't collide | Each task gets its own port, and each separate copy its own packages, caches and temporary files. | [User guide](USER-GUIDE.md#separate-copies) |
| A prepared copy for each task | Save setup commands, variables and services for a project. Each separate copy gets its own ports and data folder, and services stop with the task. | [User guide](USER-GUIDE.md#separate-copies) |
| Tasks on a server | Let a Fleet task work in a project folder on a Linux or macOS server through your own `ssh`. Each change and command waits for your approval. | [User guide](USER-GUIDE.md#work-on-a-server) |
| Agents you already have | Give a Fleet task to your own Claude Code, Codex, Gemini CLI, OpenCode, Copilot CLI or another ACP agent in a separate copy, and answer its requests on the PC or a paired phone. It is a separate program that Pagoda doesn't sandbox, billed by its own account. | [User guide](USER-GUIDE.md#use-an-agent-you-already-have) |
| Free workers | Prefer your Ollama or LM Studio models for scouting, tests and documentation in a Fleet lead run, once they pass a check. | [User guide](USER-GUIDE.md#use-free-models-on-your-pc-first) |
| Model races | Let 2 or 3 models do the same task, compare changes, checks, cost and time side by side, and keep one version. | [User guide](USER-GUIDE.md#race-models-on-one-task) |
| Review and fix rounds | A model from another maker reviews each Fleet result, and a worker fixes what it finds. Send a finished task back with your note or a failed test's output. | [User guide](USER-GUIDE.md#reviews-and-fixes) |
| Approve from your phone | With your permission on the PC, review every change of a finished Fleet run on a paired phone, then approve it or send it back. Off by default. | [User guide](USER-GUIDE.md#approve-finished-work-from-your-phone) |
| Model scorecard | See each model's accepted results, races won, cost and time from your own runs. The lead uses them when it plans. | [User guide](USER-GUIDE.md#see-which-models-work-for-you) |
| Run record | Save one readable file about a Fleet lead run: who decided what, which models answered, the checks and the cost, with recognized keys and paths hidden. | [User guide](USER-GUIDE.md#save-a-run-record) |
| Never-run list | Shutdowns, forced pushes, deletes outside the project and similar commands are blocked, whoever approves them. Add your own patterns in Settings. | [User guide](USER-GUIDE.md#work-in-a-project) |
| Chats on both devices | Keep chosen chats the same on this PC and a paired phone over the encrypted link. Off by default. | [User guide](USER-GUIDE.md#keep-chats-in-sync-with-your-phone) |
| Your PC's models on your phone | Chat on a paired phone with the models in LM Studio or Ollama on this PC, over the encrypted link. Off by default. | [User guide](USER-GUIDE.md#use-this-pcs-models-on-your-phone) |
| Phone steering | Watch a paired task, answer a question, send guidance or stop. | [Pairing guide](PAIRING.md) |
| Saved keys on Linux | Save provider keys and pair a phone in the Linux package when GNOME Keyring or KWallet protects them. Pagoda refuses without one. | [Linux notes](NATIVE-PACKAGES.md#saved-keys-on-linux) |
| Locked-down app files | Packaged copies run only Pagoda's own code, and on Windows and macOS refuse to start if it was changed. | [Security](SECURITY.md#the-app-itself) |
| Downloads you can check | Confirm that a release file was built by this repository, from which commit. | [Verify a download](../SECURITY.md#verify-a-download) |
| Snip to Ask | Enable a shortcut, choose a visible region, review it in Quick ask, then send deliberately. | Settings → Quick ask, on Windows |
| Diagrams and charts | Read Mermaid diagrams and Vega-Lite charts inside a reply, drawn offline in a sandbox. Send a broken one back to be fixed. | [User guide](USER-GUIDE.md#see-diagrams-and-charts) |
| Interactive visuals | Move a slider or watch a model run inside a reply, offline and in a sandbox. | [User guide](USER-GUIDE.md#try-an-interactive-visual) |
| PowerPoint and Excel files | Ask for a presentation or a spreadsheet, and save it with editable text, charts and formulas. | [User guide](USER-GUIDE.md#save-a-presentation-or-spreadsheet) |
| PDF and Word files | Save a reply, a Canvas document or a whole chat, with its tables, formulas, diagrams and charts. | [User guide](USER-GUIDE.md#save-a-pdf-or-word-file) |
| Screenshot results | Review receipts, timelines or notes; explicitly approve saving CSV or text. | [Photo guide](PHOTO-BATCHES.md) |
| Pictures | With your own OpenAI or Google key, type `/picture` and see about what it costs before anything is sent. Chat models never see the picture. | [User guide](USER-GUIDE.md#make-a-picture) |
| Keyboard and contrast | The main screens work without a mouse, and dialogs give focus back to the button that opened them. Each change to Pagoda is checked in dark and light, at normal size and at 200%. | [Accessibility check](../test/ui-flows/accessibility.mjs) |

Large batches are not unlimited: file sizes, memory, model support, context and provider limits still apply. Hosted requests may cost money. The screenshots are real app UI with fictional content, not a live provider benchmark.

No step above grants blanket permission to edit, run commands or send files. Local model results can still be wrong; inspect the plan and source photos.
