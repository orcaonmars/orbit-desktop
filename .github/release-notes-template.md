Pagoda Desktop {{VERSION}} for Windows x64 and Linux x64.

{{CHANGES}}

## Download

- `Pagoda-Setup-{{VERSION}}-x64.exe` installs Pagoda for this Windows account and can update itself if you allow it.
- `Pagoda-Portable-{{VERSION}}-x64.zip` runs on Windows without installing.
- `pagoda-desktop_{{VERSION}}_amd64.deb` installs on Debian and Ubuntu. It doesn't update itself.

{{SIGNING}}

## Verify this download

1. Compare the file's SHA-256 with the list at the end. In PowerShell: `Get-FileHash <file>`. On Linux: `sha256sum <file>`.
2. Check that this repository built it, with the [GitHub CLI](https://cli.github.com): `gh attestation verify <file> -R orcaonmars/orbit-desktop`

---

# 简体中文

{{CHANGES_ZH}}

## 下载

- `Pagoda-Setup-{{VERSION}}-x64.exe`：为当前 Windows 账户安装 Pagoda，经你允许后可自动更新。
- `Pagoda-Portable-{{VERSION}}-x64.zip`：在 Windows 上免安装运行。
- `pagoda-desktop_{{VERSION}}_amd64.deb`：用于 Debian 和 Ubuntu，不会自动更新。

{{SIGNING_ZH}}

## 校验下载的文件

1. 将文件的 SHA-256 与文末列表对比。PowerShell：`Get-FileHash <file>`；Linux：`sha256sum <file>`。
2. 用 [GitHub CLI](https://cli.github.com) 确认文件由本仓库构建：`gh attestation verify <file> -R orcaonmars/orbit-desktop`

---

```
{{SHA256SUMS}}
```
