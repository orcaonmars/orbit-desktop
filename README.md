[English](README.md) · [简体中文](README.zh-CN.md)

![Orbit Desktop for Windows. Your models. One workspace.](docs/brand/orbit-banner.jpg)

[![CI](https://github.com/orcaonmars/orbit-desktop/actions/workflows/ci.yml/badge.svg)](https://github.com/orcaonmars/orbit-desktop/actions/workflows/ci.yml) [![License](https://img.shields.io/github/license/orcaonmars/orbit-desktop)](LICENSE) [![Release](https://img.shields.io/github/v/release/orcaonmars/orbit-desktop)](https://github.com/orcaonmars/orbit-desktop/releases/latest)

**Orbit Desktop is an open-source AI workspace for Windows and Linux.** Give one goal to a team of models and approve the result, or just chat, with your own keys or free models on your PC.

**[Download for Windows or Linux](https://github.com/orcaonmars/orbit-desktop/releases/latest)** · [Install guide](INSTALL-WINDOWS.md) · [Android app](https://github.com/orcaonmars/Orbit) · Made by [orcaonmars](https://github.com/orcaonmars)

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/brand/photo-fares.png"><img width="100%" src="docs/brand/photo-fares.gif" alt="After approval, Orbit reads 20 groups of 10 fares and makes one text request. The sample answer ranks Lyon (€17), Nice (€21) and Paris (€26). Photo 37 opens the Lyon ticket."></picture>

*This 10-second demo uses fictional fares and a simulated reply. Waits are shortened.* [Still image](docs/brand/photo-fares.png)

<p align="center">
  <a href="docs/screenshots/showcase/fleet.png"><img width="49%" alt="A finished Fleet run: two tasks done by two models, US$0.31 of a US$2.00 cap spent, and the work on its own branch" src="docs/screenshots/showcase/fleet.png"></a>
  <a href="docs/screenshots/showcase/fleet-review.png"><img width="49%" alt="Reviewing that result: the checks passed, and two changed files wait for Apply to my branch" src="docs/screenshots/showcase/fleet-review.png"></a>
  <a href="docs/screenshots/showcase/chat.png"><img width="49%" alt="An answer with Python code, a table and a formula" src="docs/screenshots/showcase/chat.png"></a>
  <a href="docs/screenshots/showcase/screenshot-results.png"><img width="49%" alt="Three receipt photos turned into a table, ready to save as CSV" src="docs/screenshots/showcase/screenshot-results.png"></a>
</p>

## What you can do

- **Give one goal to several models.** A lead model plans the tasks. You approve [the plan](docs/screenshots/showcase/goal-plan.png) and a spending cap first.
- **Keep your branch safe.** Workers use separate copies of your project. Read every change, then apply it. You can undo it later.
- **Use your phone as the remote.** [Pair Orbit for Android](docs/PAIRING.md) over your own network to approve plans, answer questions and stop runs.
- **Send hundreds of screenshots at once.** With a [supported model](docs/PHOTO-BATCHES.md#capability-check), click **photo 37** in the answer to open that photo.
- **Choose your models.** OpenAI, Anthropic, Google Gemini, xAI, OpenRouter and [more](docs/PROVIDERS.md), or your ChatGPT plan.

## Free to start

Orbit is free. Run a downloaded model with [LM Studio or Ollama](docs/OLLAMA.md) and you need no key. [Try a Fleet goal for free](docs/GETTING-STARTED.md#try-a-fleet-goal-for-free).

## Private by default

No Orbit account and no telemetry. Chats are saved on your PC, and go only to the services you set up or choose to use. [What leaves your PC](docs/FAQ.md)

## Verify your download

Run `gh attestation verify <file> -R orcaonmars/orbit-desktop` to see that this repository built it. If the release notes say the installer isn’t signed, Windows may warn before it runs. [All checks](SECURITY.md#verify-a-download) · [Code signing policy](docs/CODE-SIGNING-POLICY.md)

[Documentation](docs/README.md) · [Features](docs/FEATURES.md) · [FAQ](docs/FAQ.md) · [Contribute](CONTRIBUTING.md) · [Security](SECURITY.md) · [License](LICENSE)
