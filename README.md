<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-on-dark.svg"><img width="220" alt="Pagoda" src="docs/brand/logo-on-light.svg"></picture>
</p>

<p align="center"><b>One goal, a team of models, and you approve every change.</b></p>

<p align="center">
  <a href="https://github.com/orcaonmars/orbit-desktop/releases/latest">Download</a> · <a href="INSTALL-WINDOWS.md">Install guide</a> · <a href="docs/README.md">Documentation</a> · <a href="https://github.com/orcaonmars/Orbit">Pagoda for Android</a> · <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://github.com/orcaonmars/orbit-desktop/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/orcaonmars/orbit-desktop?style=flat-square&labelColor=111315&color=343A40"></a>
  <a href="https://github.com/orcaonmars/orbit-desktop/releases"><img alt="Total downloads" src="https://img.shields.io/github/downloads/orcaonmars/orbit-desktop/total?style=flat-square&labelColor=111315&color=343A40"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/orcaonmars/orbit-desktop?style=flat-square&labelColor=111315&color=343A40"></a>
</p>

<a href="docs/screenshots/showcase/fleet.png"><img width="100%" alt="A finished Fleet run: two tasks done by two models, US$0.31 of a US$2.00 cap spent, and the work on its own branch" src="docs/screenshots/showcase/fleet.png"></a>

Pagoda Desktop, formerly Orbit Desktop, is an open-source app for Windows and Linux. Give it one goal: a lead model plans the tasks, other models do them in separate copies of your project, and your branch changes only when you apply the result. You can also just chat. There is no Pagoda account and no telemetry, and you can [try a Fleet goal for free](docs/GETTING-STARTED.md#try-a-fleet-goal-for-free) with a model on your own PC.

## Download

Get the [latest release](https://github.com/orcaonmars/orbit-desktop/releases/latest) for a 64-bit PC. On Windows, run **Pagoda-Setup**, or extract **Pagoda-Portable** and open `Pagoda.exe`. On Debian or Ubuntu, install the `.deb` package; [tasks can't run commands there yet](docs/NATIVE-PACKAGES.md#commands). The [install guide](INSTALL-WINDOWS.md) helps if Windows shows a warning.

To see that this repository built your file, run `gh attestation verify <file> -R orcaonmars/orbit-desktop` with the [GitHub CLI](https://cli.github.com). Other checks are in [Security](SECURITY.md#verify-a-download), and signing is covered by the [code signing policy](docs/CODE-SIGNING-POLICY.md).

## What it does

- **Splits one goal between models.** You approve [the plan](docs/screenshots/showcase/goal-plan.png) and a spending cap before work starts.
- **Keeps your branch safe.** Review and test the result, then apply it. One more commit undoes it.
- **Sends progress to your phone.** [Pair Pagoda for Android](docs/PAIRING.md) and choose **Follow on phone** on a running task.
- **Works with agents you already have**, such as [Gemini CLI, OpenCode or Copilot CLI](docs/USER-GUIDE.md#use-an-agent-you-already-have).
- **Reads hundreds of screenshots at once.** Click **photo 37** in the answer to [open that photo](docs/brand/photo-fares.gif). This needs a [supported model](docs/PHOTO-BATCHES.md#capability-check).
- **Uses the models you choose.** Bring a key from [many providers](docs/PROVIDERS.md), sign in with ChatGPT, or run [LM Studio or Ollama](docs/OLLAMA.md) without a key.
- **Works in Windows apps, if you turn it on.** [Drive](docs/DRIVE.md) clicks and types for you. It waits for F8 before steps such as sending or deleting, and Esc cancels a step.

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/media/fleet-run.png"><img width="100%" src="docs/media/fleet-run.gif" alt="A Fleet lead run from the goal to the finished work: the plan, two workers side by side, the checks, and Review changes"></picture>

*The real app with an example project and a simulated run. Waits are shortened.* [Longer video](docs/media/fleet-run.mp4)

## Screenshots

<a href="docs/screenshots/showcase/fleet-tasks.png"><img width="100%" alt="The Fleet task list: one task needs an answer, one is ready to review, and two are at work" src="docs/screenshots/showcase/fleet-tasks.png"></a>

<p align="center">
  <a href="docs/screenshots/showcase/chat.png"><img width="24%" alt="An answer with Python code, a table and a formula" src="docs/screenshots/showcase/chat.png"></a>
  <a href="docs/screenshots/showcase/receipts.png"><img width="24%" alt="Three receipt photos turned into a table, ready to save as CSV" src="docs/screenshots/showcase/receipts.png"></a>
  <a href="docs/screenshots/showcase/usage.png"><img width="24%" alt="What each reply cost, by model" src="docs/screenshots/showcase/usage.png"></a>
  <a href="docs/screenshots/showcase/settings.png"><img width="24%" alt="Settings with the provider, the model and a connection test" src="docs/screenshots/showcase/settings.png"></a>
</p>

*The chats, projects and costs are examples.*

## Help and contributing

Read the [documentation](docs/README.md), the [FAQ](docs/FAQ.md) or [troubleshooting](docs/TROUBLESHOOTING.md). [Report a bug](https://github.com/orcaonmars/orbit-desktop/issues/new/choose) without keys or private files, and a security problem [privately](SECURITY.md). To help out, read [Contributing](CONTRIBUTING.md) and pick a [good first issue](https://github.com/orcaonmars/orbit-desktop/labels/good%20first%20issue).

## License

[AGPL-3.0](LICENSE). Made by [Orcaonmars](https://github.com/orcaonmars).
