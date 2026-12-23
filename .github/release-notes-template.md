Orbit Desktop {{VERSION}} for Windows x64 and Linux x64.

- `Orbit-Setup-{{VERSION}}-x64.exe` installs Orbit for this Windows account and can update itself if you allow it.
- `Orbit-Portable-{{VERSION}}-x64.zip` runs on Windows without installing.
- `orbit-desktop_{{VERSION}}_amd64.deb` installs on Debian and Ubuntu. It doesn't update itself.

{{SIGNING}}

## Verify this download

1. Compare the file's SHA-256 with the list below. In PowerShell: `Get-FileHash <file>`. On Linux: `sha256sum <file>`.
2. Check that this repository built it, with the [GitHub CLI](https://cli.github.com): `gh attestation verify <file> -R orcaonmars/orbit-desktop`

```
{{SHA256SUMS}}
```
