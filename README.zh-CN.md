<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-on-dark.svg"><img width="220" alt="Orbit" src="docs/brand/logo-on-light.svg"></picture>
</p>

<p align="center"><b>一个目标，一组模型，每处改动都由你批准。</b></p>

<p align="center">
  <a href="https://github.com/orcaonmars/orbit-desktop/releases/latest">下载</a> · <a href="INSTALL-WINDOWS.md">安装指南（英文）</a> · <a href="docs/README.md">使用文档（英文）</a> · <a href="https://github.com/orcaonmars/Orbit/blob/main/README.zh-CN.md">Orbit 安卓版</a> · <a href="README.md">English</a>
</p>

<p align="center">
  <a href="https://github.com/orcaonmars/orbit-desktop/releases/latest"><img alt="版本" src="https://img.shields.io/github/v/release/orcaonmars/orbit-desktop?style=flat-square&labelColor=111315&color=343A40"></a>
  <a href="https://github.com/orcaonmars/orbit-desktop/releases"><img alt="总下载量" src="https://img.shields.io/github/downloads/orcaonmars/orbit-desktop/total?style=flat-square&labelColor=111315&color=343A40"></a>
  <a href="LICENSE"><img alt="许可证" src="https://img.shields.io/github/license/orcaonmars/orbit-desktop?style=flat-square&labelColor=111315&color=343A40"></a>
</p>

<a href="docs/screenshots/showcase/fleet.png"><img width="100%" alt="已完成的 Fleet 运行：两个模型完成了两项任务，2.00 美元上限用了 0.31 美元，结果在单独的分支上" src="docs/screenshots/showcase/fleet.png"></a>

Orbit Desktop 是适用于 Windows 和 Linux 的开源应用。给它一个目标：主导模型规划任务，其他模型在项目的独立副本中完成，在你应用结果之前，你的分支保持不变。你也可以只用来聊天，使用自己的密钥或电脑上的免费模型。没有 Orbit 账号，也没有遥测。

## 下载

从[最新版本](https://github.com/orcaonmars/orbit-desktop/releases/latest)获取 Orbit。在 64 位 Windows 上，运行 **Orbit-Setup** 安装程序，或解压 **Orbit-Portable** ZIP 并打开 `Orbit.exe`。在 64 位 Debian 或 Ubuntu 上，安装 `.deb` 软件包。[安装指南（英文）](INSTALL-WINDOWS.md)介绍 Windows 上的安装和卸载。如果发布说明写明安装包尚未签名，运行前 Windows 可能会提示风险，请先校验文件。

**校验下载的文件。** 将文件的 SHA-256 与同一版本中的 `SHA256SUMS.txt` 核对。使用 [GitHub CLI](https://cli.github.com) 运行 `gh attestation verify <file> -R orcaonmars/orbit-desktop`，确认文件由本仓库构建。[全部校验方法（英文）](SECURITY.md#verify-a-download) · [代码签名政策（英文）](docs/CODE-SIGNING-POLICY.md)

## 可以做什么

- **把一个目标分给多个模型。** 主导模型拆分任务，并为每项任务选择模型。开始之前，由你批准[计划](docs/screenshots/showcase/goal-plan.png)和费用上限。
- **保护你的分支。** 看过每处改动并测试合并后的结果，再应用到你的分支。之后用一次提交就能撤销。
- **在手机上跟进。** 通过自己的网络[配对 Orbit 安卓版（英文）](docs/PAIRING.md)，批准计划、回答问题或停止运行。
- **使用你已有的智能体程序。** 把任务交给 [Gemini CLI、OpenCode、Copilot CLI 或其他 ACP 智能体（英文）](docs/USER-GUIDE.md#use-an-agent-you-already-have)，并在 Orbit 中答复它的请求。
- **一次读取数百张截图。** 使用[支持的模型（英文）](docs/PHOTO-BATCHES.md#capability-check)，点击回答中的 **photo 37** 就能打开那张照片。[查看示例](docs/brand/photo-fares.gif)。
- **使用你选择的模型。** 可连接 OpenAI、Anthropic、Google Gemini、xAI、OpenRouter [等服务（英文）](docs/PROVIDERS.md)，用 ChatGPT 套餐登录，或在 [LM Studio 或 Ollama（英文）](docs/OLLAMA.md)中运行模型，不需要密钥。

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/media/fleet-run.png"><img width="100%" src="docs/media/fleet-run.gif" alt="一次 Fleet 运行，从目标到完成：计划、两个并行的任务、检查，以及查看改动"></picture>

*画面来自真实应用，项目为示例，运行过程为模拟，省略了部分等待时间。* [查看静态图](docs/media/fleet-run.png) · [较长的视频](docs/media/fleet-run.mp4)

想免费看一次完整的运行，可以在自己的电脑上[用免费模型试一个 Fleet 目标（英文）](docs/GETTING-STARTED.md#try-a-fleet-goal-for-free)。只需要一个小的练习项目，不需要密钥。

## 截图

<a href="docs/screenshots/showcase/fleet-tasks.png"><img width="100%" alt="Fleet 任务列表：一个任务需要回答，一个等待审查，两个正在进行" src="docs/screenshots/showcase/fleet-tasks.png"></a>

<p align="center">
  <a href="docs/screenshots/showcase/chat.png"><img width="24%" alt="一条包含 Python 代码、表格和公式的回答" src="docs/screenshots/showcase/chat.png"></a>
  <a href="docs/screenshots/showcase/receipts.png"><img width="24%" alt="三张收据照片整理成表格，可保存为 CSV" src="docs/screenshots/showcase/receipts.png"></a>
  <a href="docs/screenshots/showcase/usage.png"><img width="24%" alt="每次回复的费用，按模型列出" src="docs/screenshots/showcase/usage.png"></a>
  <a href="docs/screenshots/showcase/settings.png"><img width="24%" alt="设置：服务、模型和连接测试" src="docs/screenshots/showcase/settings.png"></a>
</p>

*对话、项目和费用均为示例。*

## 帮助与贡献

可以先看[使用文档（英文）](docs/README.md)、[常见问题（英文）](docs/FAQ.md)或[故障排查（英文）](docs/TROUBLESHOOTING.md)。如果仍有问题，请[报告错误](https://github.com/orcaonmars/orbit-desktop/issues/new/choose)，不要附上密钥、配对码或私人文件。安全问题请按[安全说明（英文）](SECURITY.md)私下报告。想参与开发，请阅读[贡献指南（英文）](CONTRIBUTING.md)，再选一个[适合入门的问题](https://github.com/orcaonmars/orbit-desktop/labels/good%20first%20issue)。较大的改动，请先说明你想改进的使用流程，再写代码。

## 许可证

Orbit Desktop 采用 [Apache 许可证 2.0](LICENSE)发布。Orbit 由 [Orcaonmars](https://github.com/orcaonmars) 制作。
