# Facts and links

Numbers and links only, for looking things up. Measured on December 23, 2026. Update them from a green run on `main` before a release.

| | Orbit Desktop | Orbit for Android |
| --- | --- | --- |
| Version | 0.3.0 | 1.2.0 |
| Published release | none | [1.1.0](https://github.com/orcaonmars/Orbit/releases/tag/v1.1.0), December 13, 2026 |
| Platforms | Windows x64, Linux x64 (`.deb`) | Android 8.0 and later |
| Languages | English, Simplified Chinese | English, Simplified Chinese |
| Orbit account | none | none |
| Unit and integration tests passed | [5,277](https://github.com/orcaonmars/orbit-desktop/actions/runs/51431404539) (32 skipped) | [4,421](https://github.com/orcaonmars/Orbit/actions/runs/51436071864) (2 skipped) |
| Accessibility check | 96 screens, 0 problems | none |

## File sizes

From test builds. 1 MB is 1,000,000 bytes.

| File | Size |
| --- | --- |
| `Orbit-Android-1.2.0.apk` | 5.2 MB |
| `Orbit-Setup-0.3.0-x64.exe` | 150.0 MB |
| `Orbit-Portable-0.3.0-x64.zip` | 149.9 MB |
| `orbit-desktop_0.3.0_amd64.deb` | 101.3 MB |

## Model services

- **With a key, both apps:** OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, DeepSeek, xAI
- **On your own PC, both apps:** LM Studio, Ollama
- **Your own server, both apps:** OpenAI-compatible
- **Your own server, Android:** Anthropic-compatible, self-hosted relay
- **Plan sign-in, desktop:** ChatGPT, through the official CLI

## Agent programs a Fleet task can start, desktop

Each one is installed and signed in by you: Claude Code, Gemini CLI, OpenCode, Copilot CLI, and any other program that speaks the [Agent Client Protocol](https://agentclientprotocol.com).

## Verify a download

| Check | Desktop | Android |
| --- | --- | --- |
| Checksum, PowerShell | `Get-FileHash <file>` | `Get-FileHash <file>` |
| Checksum, Linux | `sha256sum <file>` | `sha256sum <file>` |
| Where it was built | `gh attestation verify <file> -R orcaonmars/orbit-desktop` | `gh attestation verify <file> -R orcaonmars/Orbit` (after 1.1.0) |
| Who signed it | not signed yet | `apksigner verify --print-certs <file>` |

Android certificate SHA-256: `109d4c786e18c81137accd7469dce7a24e6c1f66cd441661389808f06a479cf0`

## Links

| | Desktop | Android |
| --- | --- | --- |
| Source | [orcaonmars/orbit-desktop](https://github.com/orcaonmars/orbit-desktop) | [orcaonmars/Orbit](https://github.com/orcaonmars/Orbit) |
| Page | [orcaonmars.github.io/orbit-desktop](https://orcaonmars.github.io/orbit-desktop/) | [orcaonmars.github.io/Orbit](https://orcaonmars.github.io/Orbit/) |
| License | [Apache 2.0](../../LICENSE) | [MIT](https://github.com/orcaonmars/Orbit/blob/main/LICENSE) |
| Install | [Windows](../../INSTALL-WINDOWS.md), [Linux](../NATIVE-PACKAGES.md) | [Android](https://github.com/orcaonmars/Orbit/blob/main/docs/INSTALL.md) |
| Security | [Security guide](../../SECURITY.md) | [Security guide](https://github.com/orcaonmars/Orbit/blob/main/SECURITY.md) |
| What leaves the device | [FAQ](../FAQ.md) | [FAQ](https://github.com/orcaonmars/Orbit/blob/main/docs/FAQ.md) |
