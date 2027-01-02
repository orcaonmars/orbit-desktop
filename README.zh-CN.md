<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-on-dark.svg"><img width="220" alt="Pagoda" src="docs/brand/logo-on-light.svg"></picture>
</p>

<p align="center"><b>一个目标，一组模型，每处改动都由你批准。</b></p>

<p align="center">
  <a href="https://github.com/orcaonmars/orbit-desktop/releases/latest">下载</a> · <a href="INSTALL-WINDOWS.md">安装指南（英文）</a> · <a href="docs/README.md">使用文档（英文）</a> · <a href="https://github.com/orcaonmars/Orbit/blob/main/README.zh-CN.md">Pagoda 安卓版</a> · <a href="README.md">English</a>
</p>

<p align="center">
  <a href="https://github.com/orcaonmars/orbit-desktop/releases/latest"><img alt="版本" src="https://img.shields.io/github/v/release/orcaonmars/orbit-desktop?style=flat-square&labelColor=111315&color=343A40"></a>
  <a href="https://github.com/orcaonmars/orbit-desktop/releases"><img alt="总下载量" src="https://img.shields.io/github/downloads/orcaonmars/orbit-desktop/total?style=flat-square&labelColor=111315&color=343A40"></a>
  <a href="LICENSE"><img alt="许可证" src="https://img.shields.io/github/license/orcaonmars/orbit-desktop?style=flat-square&labelColor=111315&color=343A40"></a>
</p>

<a href="docs/screenshots/showcase/fleet.png"><img width="100%" alt="已完成的 Fleet 运行：两个模型完成了两项任务，2.00 美元上限用了 0.31 美元，结果在单独的分支上" src="docs/screenshots/showcase/fleet.png"></a>

Pagoda Desktop（原名 Orbit Desktop）是适用于 Windows 和 Linux 的开源应用。给它一个目标：主导模型规划任务，其他模型在项目的独立副本中完成，只有在你应用结果时，你的分支才会改变。你也可以只用来聊天。没有 Pagoda 账号，也没有遥测；还可以用自己电脑上的模型[免费试一个 Fleet 目标（英文）](docs/GETTING-STARTED.md#try-a-fleet-goal-for-free)。

## 下载

获取适用于 64 位电脑的[最新版本](https://github.com/orcaonmars/orbit-desktop/releases/latest)。在 Windows 上，运行 **Pagoda-Setup**，或解压 **Pagoda-Portable** 并打开 `Pagoda.exe`。在 Debian 或 Ubuntu 上，安装 `.deb` 软件包；[任务暂时不能在 Linux 上运行命令](docs/NATIVE-PACKAGES.md#commands)。如果 Windows 显示警告，请看[安装指南（英文）](INSTALL-WINDOWS.md)。

想确认文件由本仓库构建，可以用 [GitHub CLI](https://cli.github.com) 运行 `gh attestation verify <file> -R orcaonmars/orbit-desktop`。其他校验方法见[安全说明（英文）](SECURITY.md#verify-a-download)，签名方式见[代码签名政策（英文）](docs/CODE-SIGNING-POLICY.md)。

## 可以做什么

- **把一个目标分给多个模型。** 开始之前，由你批准[计划](docs/screenshots/showcase/goal-plan.png)和费用上限。
- **保护你的分支。** 查看并测试结果，再应用。之后用一次提交就能撤销。
- **把进度发到手机。** [配对 Pagoda 安卓版（英文）](docs/PAIRING.md)，在运行中的任务上选择**在手机上跟进**。
- **使用你已有的智能体程序**，例如 [Gemini CLI、OpenCode 或 Copilot CLI（英文）](docs/USER-GUIDE.md#use-an-agent-you-already-have)。
- **一次读取数百张截图。** 点击回答中的 **photo 37**，就能[打开那张照片](docs/brand/photo-fares.gif)。需要[支持的模型（英文）](docs/PHOTO-BATCHES.md#capability-check)。
- **使用你选择的模型。** 使用[多家服务商（英文）](docs/PROVIDERS.md)的密钥，用 ChatGPT 登录，或运行 [LM Studio 或 Ollama（英文）](docs/OLLAMA.md)，不需要密钥。
- **开启后可以操作 Windows 应用。** [Drive（英文）](docs/DRIVE.md)可以替你点击和输入。发送、删除等步骤要先按 F8，按 Esc 可取消步骤。

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/media/fleet-run.png"><img width="100%" src="docs/media/fleet-run.gif" alt="一次 Fleet 运行，从目标到完成：计划、两个并行的任务、检查，以及查看改动"></picture>

*画面来自真实应用，项目为示例，运行过程为模拟，省略了部分等待时间。* [较长的视频](docs/media/fleet-run.mp4)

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

可以先看[使用文档（英文）](docs/README.md)、[常见问题（英文）](docs/FAQ.md)或[故障排查（英文）](docs/TROUBLESHOOTING.md)。[报告错误](https://github.com/orcaonmars/orbit-desktop/issues/new/choose)时不要附上密钥或私人文件，安全问题请[私下报告（英文）](SECURITY.md)。想参与开发，请阅读[贡献指南（英文）](CONTRIBUTING.md)，再选一个[适合入门的问题](https://github.com/orcaonmars/orbit-desktop/labels/good%20first%20issue)。

## 许可证

[AGPL-3.0](LICENSE)。由 [Orcaonmars](https://github.com/orcaonmars) 制作。
