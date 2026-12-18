[English](README.md) · [简体中文](README.zh-CN.md)

![Orbit Desktop for Windows. Your models. One workspace.](docs/brand/orbit-banner.jpg)

[![CI](https://github.com/orcaonmars/orbit-desktop/actions/workflows/ci.yml/badge.svg)](https://github.com/orcaonmars/orbit-desktop/actions/workflows/ci.yml) [![License](https://img.shields.io/github/license/orcaonmars/orbit-desktop)](LICENSE) [![Release: not published yet](https://img.shields.io/badge/release-not%20published%20yet-lightgrey)](https://github.com/orcaonmars/orbit-desktop/releases/latest)

**[Download](https://github.com/orcaonmars/orbit-desktop/releases/latest)** (when released) · [Install](#download--windows-x64) · [FAQ](docs/FAQ.md)

**Chat and run project tasks side by side on Windows.** **Works with:** OpenAI · Anthropic · Google Gemini · OpenRouter · ChatGPT plan sign-in · LM Studio · Ollama · OpenAI-compatible servers. [Connection guide](docs/PROVIDERS.md).

**Offline:** downloaded models in LM Studio or Ollama run on your PC without internet for local chat with web search and hosted relay off.

Connect directly to a [supported OpenAI model](docs/PHOTO-BATCHES.md#capability-check) and drop 200 train fare screenshots into chat. Approve the batches, then click **photo 37** in the answer to check the €17 ticket to Lyon.

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/brand/photo-fares.png"><img width="100%" src="docs/brand/photo-fares.gif" alt="After approval, Orbit reads 20 groups of 10 fares and makes one text request. The sample answer ranks Lyon (€17), Nice (€21) and Paris (€26). Photo 37 opens the Lyon ticket."></picture>

*This 10-second demo uses fictional fares and a simulated reply. Waits are shortened.* [Still image](docs/brand/photo-fares.png)

<p align="center"><a href="docs/screenshots/showcase/chat.png"><img src="docs/screenshots/showcase/chat.png" width="49%" alt="A chat totals field study readings with Python and shows the result as a table"></a>
  <a href="docs/screenshots/showcase/goal-plan.png"><img src="docs/screenshots/showcase/goal-plan.png" width="49%" alt="A goal plan in Fleet: two ordered tasks, each in its own folder, with turn and time limits"></a>
  <br>
  <a href="docs/screenshots/showcase/screenshot-results.png"><img src="docs/screenshots/showcase/screenshot-results.png" width="49%" alt="Three receipt photos turned into a table to check against each photo number, ready to save as CSV"></a>
  <a href="docs/screenshots/showcase/usage.png"><img src="docs/screenshots/showcase/usage.png" width="49%" alt="A chat that used two services, with tokens and estimated cost for each reply and when the chat started"></a></p>

## Why Orbit Desktop

- **Fleet planner:** turn a goal into reviewed tasks in separate worktrees. [See Fleet](docs/screenshots/showcase/fleet.png).
- [Steer a task](docs/ENGINEERING.md) from a paired Android phone. Review changes on your PC.
- **Snip to Ask and screenshot results:** choose a region and ask about it, or turn batches into CSV, timelines and notes. [See a snip](docs/screenshots/showcase/snip.png) · [Feature guide](docs/FEATURES.md).

## Download · Windows x64

- Download the installer from the latest release when available. For the current build, sign in to GitHub, open the latest successful [Windows package](https://github.com/orcaonmars/orbit-desktop/actions/workflows/windows-package.yml) run on `main`, download and extract **Orbit-Windows-x64** and run **Orbit-Setup**.
- If Windows shows “Windows protected your PC”, choose **More info → Run anyway** only for a trusted installer from this repo’s Releases after matching its SHA-256 to `SHA256SUMS.txt`. Never ignore malware or tampering alerts.
- **From source:** With Node.js 24 and npm 11, extract the [source ZIP](https://github.com/orcaonmars/orbit-desktop/archive/refs/heads/main.zip) and run `npm ci --ignore-scripts && npm run build && npm start` in Command Prompt from the project folder.

[Documentation](docs/README.md) · [Feature guide](docs/FEATURES.md) · [Contribute](CONTRIBUTING.md) · [Security](SECURITY.md)
