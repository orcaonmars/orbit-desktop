<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-on-dark.svg"><img width="220" alt="Orbit" src="docs/brand/logo-on-light.svg"></picture>
</p>

<p align="center"><b>One goal, a team of models, and you approve every change.</b></p>

<p align="center">
  <a href="https://github.com/orcaonmars/orbit-desktop/releases/latest">Download</a> · <a href="INSTALL-WINDOWS.md">Install guide</a> · <a href="docs/README.md">Documentation</a> · <a href="https://github.com/orcaonmars/Orbit">Orbit for Android</a> · <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://github.com/orcaonmars/orbit-desktop/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/orcaonmars/orbit-desktop?style=flat-square&labelColor=111315&color=343A40"></a>
  <a href="https://github.com/orcaonmars/orbit-desktop/releases"><img alt="Total downloads" src="https://img.shields.io/github/downloads/orcaonmars/orbit-desktop/total?style=flat-square&labelColor=111315&color=343A40"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/orcaonmars/orbit-desktop?style=flat-square&labelColor=111315&color=343A40"></a>
</p>

<a href="docs/screenshots/showcase/fleet.png"><img width="100%" alt="A finished Fleet run: two tasks done by two models, US$0.31 of a US$2.00 cap spent, and the work on its own branch" src="docs/screenshots/showcase/fleet.png"></a>

Orbit Desktop is an open-source app for Windows and Linux. Give it one goal: a lead model plans the tasks, other models do them in separate copies of your project, and your branch stays as it is until you apply the result. You can also just chat, with your own keys or a free model on your PC. There is no Orbit account and no telemetry.

## Download

Get Orbit from the [latest release](https://github.com/orcaonmars/orbit-desktop/releases/latest). On 64-bit Windows, run the **Orbit-Setup** installer, or extract the **Orbit-Portable** ZIP and open `Orbit.exe`. On 64-bit Debian or Ubuntu, install the `.deb` package. The [install guide](INSTALL-WINDOWS.md) covers setup and removal on Windows. If the release notes say the installer isn’t signed, Windows may warn before it runs, so check the file first.

**Verify your download.** Compare the file’s SHA-256 with `SHA256SUMS.txt` from the same release. With the [GitHub CLI](https://cli.github.com), run `gh attestation verify <file> -R orcaonmars/orbit-desktop` to see that this repository built it. [All checks](SECURITY.md#verify-a-download) · [Code signing policy](docs/CODE-SIGNING-POLICY.md)

## What it does

- **Splits one goal between models.** A lead model drafts the tasks and picks a model for each. You approve [the plan](docs/screenshots/showcase/goal-plan.png) and a spending cap before the work starts.
- **Keeps your branch safe.** Read every change and test the combined result, then apply it to your branch. One more commit undoes it.
- **Follows you to your phone.** [Pair Orbit for Android](docs/PAIRING.md) over your own network to approve plans, answer questions and stop runs.
- **Works with agents you already have.** Give a task to [Gemini CLI, OpenCode, Copilot CLI or another ACP agent](docs/USER-GUIDE.md#use-an-agent-you-already-have), and answer its requests in Orbit.
- **Reads hundreds of screenshots at once.** With a [supported model](docs/PHOTO-BATCHES.md#capability-check), click **photo 37** in the answer to open that exact photo. [See an example](docs/brand/photo-fares.gif).
- **Uses the models you choose.** Connect OpenAI, Anthropic, Google Gemini, xAI, OpenRouter and [more](docs/PROVIDERS.md), sign in with your ChatGPT plan, or run a model in [LM Studio or Ollama](docs/OLLAMA.md) without a key.

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/media/fleet-run.png"><img width="100%" src="docs/media/fleet-run.gif" alt="A Fleet lead run from the goal to the finished work: the plan, two workers side by side, the checks, and Review changes"></picture>

*The real app with an example project and a simulated run. Waits are shortened.* [Still image](docs/media/fleet-run.png) · [Longer video](docs/media/fleet-run.mp4)

To see a whole run without spending anything, [try a Fleet goal with a free model](docs/GETTING-STARTED.md#try-a-fleet-goal-for-free) on your own PC. It takes one small practice project and needs no key.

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

Start with the [documentation](docs/README.md), the [FAQ](docs/FAQ.md) or [troubleshooting](docs/TROUBLESHOOTING.md). If something still goes wrong, [report a bug](https://github.com/orcaonmars/orbit-desktop/issues/new/choose) without keys, pairing codes or private files. Report a security problem privately, as described in [Security](SECURITY.md). To work on Orbit, read [Contributing](CONTRIBUTING.md) and pick a [good first issue](https://github.com/orcaonmars/orbit-desktop/labels/good%20first%20issue). For a larger change, describe the workflow you want to improve before you write code.

## License

Orbit Desktop is released under the [Apache License 2.0](LICENSE). Orbit is made by [Orcaonmars](https://github.com/orcaonmars).
