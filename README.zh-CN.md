[English](README.md) · [简体中文](README.zh-CN.md)

![Windows 版 Orbit Desktop。多个模型，一个工作区。](docs/brand/orbit-banner.jpg)

[![CI](https://github.com/orcaonmars/orbit-desktop/actions/workflows/ci.yml/badge.svg)](https://github.com/orcaonmars/orbit-desktop/actions/workflows/ci.yml) [![License](https://img.shields.io/github/license/orcaonmars/orbit-desktop)](LICENSE) [![Release](https://img.shields.io/github/v/release/orcaonmars/orbit-desktop)](https://github.com/orcaonmars/orbit-desktop/releases/latest)

**Orbit Desktop 是适用于 Windows 和 Linux 的开源 AI 工作区。** 把一个目标交给一组模型，由你批准结果；也可以只用来聊天。使用你自己的密钥，或电脑上的免费模型。

**[下载 Windows 或 Linux 版](https://github.com/orcaonmars/orbit-desktop/releases/latest)** · [安装指南（英文）](INSTALL-WINDOWS.md) · [Android 应用](https://github.com/orcaonmars/Orbit/blob/main/README.zh-CN.md) · 作者：[orcaonmars](https://github.com/orcaonmars)

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/brand/photo-fares.png"><img width="100%" src="docs/brand/photo-fares.gif" alt="确认后，Orbit 分 20 批读图，每批 10 张，最后发送一次文字请求。示例答案按票价列出里昂（17 欧元）、尼斯（21 欧元）和巴黎（26 欧元）。点击 photo 37 查看里昂车票。"></picture>

*这段 10 秒演示使用虚构票价和模拟回复，省略了部分等待时间。* [查看静态图](docs/brand/photo-fares.png)

<p align="center">
  <a href="docs/screenshots/showcase/fleet.png"><img width="49%" alt="已完成的 Fleet 运行：两个模型完成了两项任务，2.00 美元上限用了 0.31 美元，结果在单独的分支上" src="docs/screenshots/showcase/fleet.png"></a>
  <a href="docs/screenshots/showcase/fleet-review.png"><img width="49%" alt="查看这份结果：检查已通过，两个改动的文件等待你应用到自己的分支" src="docs/screenshots/showcase/fleet-review.png"></a>
  <a href="docs/screenshots/showcase/chat.png"><img width="49%" alt="一条包含 Python 代码、表格和公式的回答" src="docs/screenshots/showcase/chat.png"></a>
  <a href="docs/screenshots/showcase/screenshot-results.png"><img width="49%" alt="三张收据照片整理成表格，可保存为 CSV" src="docs/screenshots/showcase/screenshot-results.png"></a>
</p>

## 可以做什么

- **把一个目标交给多个模型。** 主导模型负责拆分任务，由你先批准[计划](docs/screenshots/showcase/goal-plan.png)和费用上限。
- **保护你的分支。** 各个任务在项目的独立副本中进行。看过每处改动后再应用，之后也可以撤销。
- **用手机遥控。** 通过自己的网络[配对 Orbit 安卓版（英文）](docs/PAIRING.md)，批准计划、回答问题或停止运行。
- **一次发送数百张截图。** 使用[支持的模型（英文）](docs/PHOTO-BATCHES.md#capability-check)，点击回答中的 **photo 37** 就能打开那张照片。
- **自由选择模型。** 支持 OpenAI、Anthropic、Google Gemini、xAI、OpenRouter [等服务（英文）](docs/PROVIDERS.md)，也可以使用 ChatGPT 套餐。

## 免费开始

Orbit 本身免费。用 [LM Studio 或 Ollama（英文）](docs/OLLAMA.md)运行下载好的模型，不需要密钥。[免费试用 Fleet（英文）](docs/GETTING-STARTED.md#try-a-fleet-goal-for-free)。

## 默认保护隐私

没有 Orbit 账号，也没有遥测。对话保存在你的电脑上，只会发送给你设置或选择使用的服务。[哪些内容会离开电脑（英文）](docs/FAQ.md)

## 校验下载的文件

运行 `gh attestation verify <file> -R orcaonmars/orbit-desktop`，确认文件由本仓库构建。如果发布说明写明安装包尚未签名，运行前 Windows 可能会提示风险。[全部校验方法（英文）](SECURITY.md#verify-a-download) · [代码签名政策（英文）](docs/CODE-SIGNING-POLICY.md)

[使用文档（英文）](docs/README.md) · [功能说明（英文）](docs/FEATURES.md) · [常见问题（英文）](docs/FAQ.md) · [参与贡献](CONTRIBUTING.md) · [安全说明](SECURITY.md) · [许可证](LICENSE)
