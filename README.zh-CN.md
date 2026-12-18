[English](README.md) · [简体中文](README.zh-CN.md)

![Windows 版 Orbit Desktop。多个模型，一个工作区。](docs/brand/orbit-banner.jpg)

[![CI](https://github.com/orcaonmars/orbit-desktop/actions/workflows/ci.yml/badge.svg)](https://github.com/orcaonmars/orbit-desktop/actions/workflows/ci.yml) [![License](https://img.shields.io/github/license/orcaonmars/orbit-desktop)](LICENSE) [![Release: not published yet](https://img.shields.io/badge/release-not%20published%20yet-lightgrey)](https://github.com/orcaonmars/orbit-desktop/releases/latest)

**[下载](https://github.com/orcaonmars/orbit-desktop/releases/latest)**（正式发布后） · [安装说明](#安装到-windows-x64) · [常见问题（英文）](docs/FAQ.md)

**在 Windows 上边聊天，边处理多个项目任务。** **支持连接：** OpenAI、Anthropic、Google Gemini、OpenRouter、ChatGPT 账号登录、LM Studio、Ollama，以及 OpenAI 兼容服务。[连接指南（英文）](docs/PROVIDERS.md)。

**离线使用：** 下载好模型后，LM Studio 或 Ollama 在本机运行，关闭网页搜索和在线中转后，本地聊天不需要互联网。

直连 OpenAI，选用[支持批量读图的模型](docs/PHOTO-BATCHES.md#capability-check)，把 200 张火车票价截图拖进对话。确认分批发送后，点击答案里的 **photo 37**，就能核对去里昂的那张 17 欧元车票。

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/brand/photo-fares.png"><img width="100%" src="docs/brand/photo-fares.gif" alt="确认后，Orbit 分 20 批读图，每批 10 张，最后发送一次文字请求。示例答案按票价列出里昂（17 欧元）、尼斯（21 欧元）和巴黎（26 欧元）。点击 photo 37 查看里昂车票。"></picture>

*这段 10 秒演示使用虚构票价和模拟回复，省略了部分等待时间。* [查看静态图](docs/brand/photo-fares.png)

<p align="center"><a href="docs/screenshots/showcase/chat.png"><img src="docs/screenshots/showcase/chat.png" width="49%" alt="对话中用 Python 汇总实地调查数据并生成表格"></a>
  <a href="docs/screenshots/showcase/goal-plan.png"><img src="docs/screenshots/showcase/goal-plan.png" width="49%" alt="Fleet 目标计划：两个按顺序执行的任务，各自使用独立文件夹，并有轮次和时间上限"></a>
  <br>
  <a href="docs/screenshots/showcase/screenshot-results.png"><img src="docs/screenshots/showcase/screenshot-results.png" width="49%" alt="三张收据照片整理成表格，可按照片编号核对，并可保存为 CSV"></a>
  <a href="docs/screenshots/showcase/usage.png"><img src="docs/screenshots/showcase/usage.png" width="49%" alt="同一对话使用了两个服务，显示每条回复的 token 数和估算费用，以及对话开始时间"></a></p>

## 为什么选 Orbit Desktop

- **Fleet 计划：** 把目标拆成可审核的任务，在独立工作副本中运行。[查看 Fleet](docs/screenshots/showcase/fleet.png)。
- 从配对的 Android 手机[指挥任务](docs/ENGINEERING.md)，在电脑上审核改动。
- **截屏提问与截图整理：** 选择区域后直接提问；批量截图可整理成 CSV、时间线和笔记。[截屏示例](docs/screenshots/showcase/snip.png) · [功能说明（英文）](docs/FEATURES.md)。

## 安装到 Windows x64

- 正式发布后可从最新版下载安装包。要体验当前版本，请登录 GitHub，打开 `main` 分支上最近一次成功的 [Windows package](https://github.com/orcaonmars/orbit-desktop/actions/workflows/windows-package.yml) 构建，下载并解压 **Orbit-Windows-x64**，运行 **Orbit-Setup**。
- 如果 Windows 提示“Windows 已保护你的电脑”，只有在确认安装包来自本仓库的 Releases、来源可信，且 SHA-256 与 `SHA256SUMS.txt` 一致后，才能选择“更多信息 → 仍要运行”。切勿忽略恶意软件或文件被篡改的警告。
- **从源码运行：** 安装 Node.js 24 和 npm 11，解压[源码包](https://github.com/orcaonmars/orbit-desktop/archive/refs/heads/main.zip)，在项目目录打开命令提示符，运行 `npm ci --ignore-scripts && npm run build && npm start`。

[使用文档（英文）](docs/README.md) · [功能说明（英文）](docs/FEATURES.md) · [参与贡献](CONTRIBUTING.md) · [安全说明](SECURITY.md)
