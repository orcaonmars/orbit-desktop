[English](README.md) · [简体中文](README.zh-CN.md)

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-on-dark.svg"><img src="docs/brand/logo-on-light.svg" width="220" alt="Orbit Desktop"></picture>

[![CI](https://github.com/orcaonmars/orbit-desktop/actions/workflows/ci.yml/badge.svg)](https://github.com/orcaonmars/orbit-desktop/actions/workflows/ci.yml) [![License](https://img.shields.io/github/license/orcaonmars/orbit-desktop)](LICENSE) [![Release: not published yet](https://img.shields.io/badge/release-not%20published%20yet-lightgrey)](https://github.com/orcaonmars/orbit-desktop/releases/latest)

**[Download](https://github.com/orcaonmars/orbit-desktop/releases/latest)** (when released) · [Install](#download--windows-x64) · [Android app](https://github.com/orcaonmars/Orbit) · [FAQ](docs/FAQ.md) · Made by [orcaonmars](https://github.com/orcaonmars)

**Give one goal. A team of models does the work, and you approve it from your PC or phone.** Orbit Desktop is an open-source Windows app that works with your own keys, or with free models on your PC.

<p align="center"><a href="docs/screenshots/showcase/fleet.png"><img src="docs/screenshots/showcase/fleet.png" width="49%" alt="A finished Fleet run: two tasks done by two models, US$0.31 of a US$2.00 cap spent, and the work on its own branch"></a>
  <a href="docs/screenshots/showcase/fleet-review.png"><img src="docs/screenshots/showcase/fleet-review.png" width="49%" alt="Reviewing that result: the checks passed, and two changed files wait for Apply to my branch"></a></p>

## Fleet: one goal, several workers

1. **Plan.** A lead model splits your goal into tasks and picks a model for each. You see a rough cost and approve [the plan](docs/screenshots/showcase/goal-plan.png).
2. **Work.** Workers run side by side in separate copies of your project. Each result is reviewed before it joins the others, and no new work starts at your spending cap.
3. **Apply.** The result waits on its own branch. Test it, read every change, then apply it. Your branch doesn't change before that.

[Try it free with a local model](docs/GETTING-STARTED.md#try-a-fleet-goal-for-free) · [How a lead run works](docs/USER-GUIDE.md#models-for-a-lead-run)

## Your phone is the remote

Pair [**Orbit for Android**](https://github.com/orcaonmars/Orbit) over your own network, without an Orbit account or server. Watch tasks, answer questions, approve a plan or stop a run. If you allow it on the PC, review and apply finished work too. [Pair a phone](docs/PAIRING.md). This needs a newer Android build than the 1.1.0 release.

## Also a chat app for your models

**Works with:** OpenAI · Anthropic · Google Gemini · OpenRouter · ChatGPT plan sign-in · LM Studio · Ollama · OpenAI-compatible servers. [Connection guide](docs/PROVIDERS.md). Downloaded models in LM Studio or Ollama also work offline, with web search and hosted relay off.

**Drop 200 screenshots into one message.** With a [supported OpenAI model](docs/PHOTO-BATCHES.md#capability-check), approve the batches, then click **photo 37** in the answer to check the €17 ticket to Lyon.

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/brand/photo-fares.png"><img width="100%" src="docs/brand/photo-fares.gif" alt="After approval, Orbit reads 20 groups of 10 fares and makes one text request. The sample answer ranks Lyon (€17), Nice (€21) and Paris (€26). Photo 37 opens the Lyon ticket."></picture>

*This 10-second demo uses fictional fares and a simulated reply. Waits are shortened.* [Still image](docs/brand/photo-fares.png)

See also [a chat](docs/screenshots/showcase/chat.png), [Snip to Ask](docs/screenshots/showcase/snip.png), [receipts as a table](docs/screenshots/showcase/receipts.png) and [cost per reply](docs/screenshots/showcase/usage.png), or read the [feature guide](docs/FEATURES.md).

## Download · Windows x64

- Download the installer from the latest release when available. For the current build, sign in to GitHub, open the latest successful [Windows package](https://github.com/orcaonmars/orbit-desktop/actions/workflows/windows-package.yml) run on `main`, download and extract **Orbit-Windows-x64** and run **Orbit-Setup**.
- The installer isn’t signed yet, so Windows may show “Windows protected your PC”. Choose **More info → Run anyway** only if you got it from this repo and its SHA-256 matches the `SHA256SUMS.txt` next to it. Never ignore malware or tampering alerts, and don’t turn off Windows protection to install it. [Code signing policy](docs/CODE-SIGNING-POLICY.md)
- **From source:** With Node.js 24 and npm 11, extract the [source ZIP](https://github.com/orcaonmars/orbit-desktop/archive/refs/heads/main.zip) and run `npm ci --ignore-scripts && npm run build && npm start` in Command Prompt from the project folder.

[Documentation](docs/README.md) · [Feature guide](docs/FEATURES.md) · [Contribute](CONTRIBUTING.md) · [Security](SECURITY.md)
