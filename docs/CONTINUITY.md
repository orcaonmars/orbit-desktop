# Resume interrupted replies: Orbit compared with Task-Continuity-Agent

The original is `orcaonmars/task-continuity-agent`, a Windows app that keeps a task going across silent models, worker restarts and long jobs. This note records what Orbit now takes from it, and what it deliberately leaves out.

## What Orbit has now

- **One switch.** Settings → Resume interrupted replies → "Resume on its own". Off means Orbit only sends what you ask. The stall limit sits under the switch and is disabled when it is off.
- **Good defaults.** On, with a 90 second silence limit. Orbit restarts a silent reply from a model on this PC up to twice.
- **Hosted services need a separate yes.** A silent or interrupted request may already be counted, so Orbit only resends it to a hosted service when "Also resend to hosted services" is on. It is off by default, also for settings saved by an older version. With it off, the reply keeps its text and offers **Try again**. ChatGPT sign-in and Ollama models that run on Ollama's servers count as hosted. A server on localhost counts as this PC, even if it forwards to a paid service.
- **Automatic steps.** Plan and Act replies end with a STATUS line. Orbit continues unfinished work up to six automatic steps, then stops and says so. A stop hook can add a next step for trusted projects.
- **Plain status words.** Each chat reply shows one of: Watching, Restarted, Needs you, Paused, Done, or Off. The words and detail lines come from `src/continuity-status.ts`. A fleet task shows Working, Needs you, Done or Failed, or why it isn't running.
- **Looping and drift checks** for fleet tasks, reused from `src/main/fleet/monitor.ts`.

## What the original does that Orbit does not (yet)

| Original | Orbit | Why not yet |
| --- | --- | --- |
| Durable task folder per task; runs resume after the app or worker restarts | Chats are saved, but a run that was in flight does not resume after the app quits | Needs a resume journal for chat turns; fleet tasks already persist |
| Time budget per task (0.1 to 72 hours), with a fresh budget on Resume | Fleet tasks take an optional time budget (0.1 to 72 hours). Active time counts against it; when it runs out the task pauses with "Time budget used." and Resume grants a fresh budget. The task row shows the time left. Chat keeps its step limits (7 turns, 6 automatic steps) | Chat runs are short and the step limits keep their cost predictable |
| Progress measured from durable output changes; scratch files do not count | Progress is the model's STATUS line plus silence detection | Output-change tracking needs per-task file hashing |
| Background jobs tracked by PID and survive restarts | No detached jobs in chat | Large change; fleet shell commands are the nearest equivalent |
| Acceptance check: required files and review evidence tied to file hashes | Not present | Needs a per-task definition of done |

## Next steps

1. Decide whether a time budget belongs in Orbit or stays a step limit.
2. Resume journal for chat runs, if the owner wants runs to continue after a restart.

Done: `test/continuity-e2e.test.ts` runs a full chat reply through the main process with a silent fake provider and fake timers. It checks that a silent reply restarts at most twice, that the status moves Watching, Restarted, then Done or Needs you, and that a silent reply is not restarted when the switch is off. Two bugs were fixed along the way: a reply restarted even with the switch off, and the retried reply did not keep its restart count, so it never showed Restarted or Done.
