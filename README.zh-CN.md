[English](README.md) · [简体中文](README.zh-CN.md)

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-on-dark.svg"><img src="docs/brand/logo-on-light.svg" width="220" alt="Orbit Desktop"></picture>

[![CI](https://github.com/orcaonmars/orbit-desktop/actions/workflows/ci.yml/badge.svg)](https://github.com/orcaonmars/orbit-desktop/actions/workflows/ci.yml) [![License](https://img.shields.io/github/license/orcaonmars/orbit-desktop)](LICENSE) [![Release: not published yet](https://img.shields.io/badge/release-not%20published%20yet-lightgrey)](https://github.com/orcaonmars/orbit-desktop/releases/latest)

**[下载](https://github.com/orcaonmars/orbit-desktop/releases/latest)**（正式发布后） · [安装说明](#安装到-windows-x64) · [Android 应用](https://github.com/orcaonmars/Orbit/blob/main/README.zh-CN.md) · [常见问题（英文）](docs/FAQ.md) · 作者：[orcaonmars](https://github.com/orcaonmars)

**给出一个目标，由多个模型分工完成，你在电脑或手机上批准。** Orbit Desktop 是开源的 Windows 应用，可以使用你自己的 API 密钥，也可以使用电脑上的免费模型。

<p align="center"><a href="docs/screenshots/showcase/fleet.png"><img src="docs/screenshots/showcase/fleet.png" width="49%" alt="已完成的 Fleet 运行：两个模型完成了两项任务，2.00 美元上限用了 0.31 美元，结果在单独的分支上"></a>
  <a href="docs/screenshots/showcase/fleet-review.png"><img src="docs/screenshots/showcase/fleet-review.png" width="49%" alt="查看这份结果：检查已通过，两个改动的文件等待你应用到自己的分支"></a></p>

## Fleet：一个目标，多个执行者

1. **计划。** 负责人模型把目标拆成任务，并为每个任务选择模型。你先看到大致费用，再批准[计划](docs/screenshots/showcase/goal-plan.png)。
2. **执行。** 执行者在项目的独立副本中同时工作。每项结果都要先通过审核，才会与其他结果合并；达到费用上限后不再开始新的工作。
3. **应用。** 结果放在单独的分支上。你可以先测试、查看每处更改，再决定是否应用。在此之前，你的分支不会改变。

[用本地模型免费试用（英文）](docs/GETTING-STARTED.md#try-a-fleet-goal-for-free) · [了解负责人运行（英文）](docs/USER-GUIDE.md#models-for-a-lead-run)

## 手机就是遥控器

通过你自己的网络配对 [**Orbit for Android**](https://github.com/orcaonmars/Orbit/blob/main/README.zh-CN.md)，不需要 Orbit 账号或服务器。你可以查看任务、回答问题、批准计划或停止运行。在电脑上允许后，还可以审核并应用完成的工作。[配对手机（英文）](docs/PAIRING.md)。需要比 1.1.0 正式版更新的 Android 构建。

## 也是连接各种模型的聊天应用

**支持连接：** OpenAI、Anthropic、Google Gemini、OpenRouter、ChatGPT 账号登录、LM Studio、Ollama，以及 OpenAI 兼容服务。[连接指南（英文）](docs/PROVIDERS.md)。在 LM Studio 或 Ollama 中下载好的模型可以离线使用，但要关闭网页搜索和在线中转。

**一条消息发送 200 张截图。** 使用[支持批量读图的 OpenAI 模型](docs/PHOTO-BATCHES.md#capability-check)，确认分批发送后，点击答案里的 **photo 37**，就能核对去里昂的那张 17 欧元车票。

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/brand/photo-fares.png"><img width="100%" src="docs/brand/photo-fares.gif" alt="确认后，Orbit 分 20 批读图，每批 10 张，最后发送一次文字请求。示例答案按票价列出里昂（17 欧元）、尼斯（21 欧元）和巴黎（26 欧元）。点击 photo 37 查看里昂车票。"></picture>

*这段 10 秒演示使用虚构票价和模拟回复，省略了部分等待时间。* [查看静态图](docs/brand/photo-fares.png)

更多截图：[聊天](docs/screenshots/showcase/chat.png)、[截屏提问](docs/screenshots/showcase/snip.png)、[收据整理成表格](docs/screenshots/showcase/receipts.png)、[每条回复的费用](docs/screenshots/showcase/usage.png)。另见[功能说明（英文）](docs/FEATURES.md)。

## 安装到 Windows x64

- 正式发布后可从最新版下载安装包。要体验当前版本，请登录 GitHub，打开 `main` 分支上最近一次成功的 [Windows package](https://github.com/orcaonmars/orbit-desktop/actions/workflows/windows-package.yml) 构建，下载并解压 **Orbit-Windows-x64**，运行 **Orbit-Setup**。
- 安装包尚未签名，Windows 可能会提示“Windows 已保护你的电脑”。只有在安装包来自本仓库，且 SHA-256 与同一下载中的 `SHA256SUMS.txt` 一致时，才选择“更多信息 → 仍要运行”。切勿忽略恶意软件或文件被篡改的警告，也不要为了安装而关闭 Windows 的保护功能。[代码签名政策（英文）](docs/CODE-SIGNING-POLICY.md)
- **从源码运行：** 安装 Node.js 24 和 npm 11，解压[源码包](https://github.com/orcaonmars/orbit-desktop/archive/refs/heads/main.zip)，在项目目录打开命令提示符，运行 `npm ci --ignore-scripts && npm run build && npm start`。

[使用文档（英文）](docs/README.md) · [功能说明（英文）](docs/FEATURES.md) · [参与贡献](CONTRIBUTING.md) · [安全说明](SECURITY.md)
