# Facts and links

| | Pagoda Desktop | Pagoda for Android |
| --- | --- | --- |
| Version | 0.3.0 | 1.2.0 |
| Published release | none | [1.1.0](https://github.com/orcaonmars/Orbit/releases/tag/v1.1.0), December 13, 2026 |
| Platforms | Windows x64, Linux x64 (`.deb`) | Android 8.0 and later |
| Languages | English, Simplified Chinese | English, Simplified Chinese |
| Pagoda account | none | none |
| Test date (UTC) | [2026-12-26](https://github.com/orcaonmars/orbit-desktop/actions/runs/51869944117) | [2026-12-25](https://github.com/orcaonmars/Orbit/actions/runs/51810021208) |
| Unit and integration tests passed | 6,379 | 4,941 |
| Skipped | 33 | 2 |
| Accessibility check (2026-12-23) | 96 screens, 0 problems | none |

## Test builds

| File | Size (1 MB = 1,000,000 bytes) | Date |
| --- | --- | --- |
| Android 1.2.0, unsigned APK | [7,290,868 bytes](https://github.com/orcaonmars/Orbit/actions/runs/51810021208/job/160172615203) | 2026-12-25 |
| `Pagoda-Setup-0.3.0-x64.exe` | 150.0 MB | 2026-12-23 |
| `Pagoda-Portable-0.3.0-x64.zip` | 149.9 MB | 2026-12-23 |
| `pagoda-desktop_0.3.0_amd64.deb` | 101.3 MB | 2026-12-23 |

## Providers

- [Desktop](../PROVIDERS.md) · [Android](https://github.com/orcaonmars/Orbit/blob/main/docs/PROVIDERS.md) · 8 hosted providers · OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, DeepSeek, xAI
- Local · LM Studio, Ollama
- Custom · OpenAI-compatible
- Android · Anthropic-compatible, self-hosted relay
- Desktop · [Plan sign-in](../PROVIDERS.md#other-connections) · [Fleet workers](../USER-GUIDE.md#running-tasks) · [Agent Client Protocol](https://agentclientprotocol.com)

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
| License | [AGPL-3.0](../../LICENSE) | [AGPL-3.0](https://github.com/orcaonmars/Orbit/blob/main/LICENSE) |
| Install | [Windows](../../INSTALL-WINDOWS.md), [Linux](../NATIVE-PACKAGES.md) | [Android](https://github.com/orcaonmars/Orbit/blob/main/docs/INSTALL.md) |
| Security | [Security guide](../../SECURITY.md) | [Security guide](https://github.com/orcaonmars/Orbit/blob/main/SECURITY.md) |
| What leaves the device | [FAQ](../FAQ.md) | [FAQ](https://github.com/orcaonmars/Orbit/blob/main/docs/FAQ.md) |
