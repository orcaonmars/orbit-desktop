# Security

Orbit keeps saved chats on your PC. Review the destination and requested action before allowing it.

Read [how Orbit protects your data](docs/SECURITY.md). To report a suspected vulnerability privately, email orcaonmars@gmail.com with “Orbit security” in the subject, or use **Security → Report a vulnerability** on GitHub if the button is shown. Don’t open a public issue with reproduction details, credentials or private files.

## Verify a download

Releases made by the **Publish release** workflow come with a checksum list and a signed statement of which commit and workflow built each file.

1. Compare the file with `SHA256SUMS.txt` from the same release. In PowerShell: `Get-FileHash <file>`. On Linux: `sha256sum <file>`.
2. Check where it was built, with the [GitHub CLI](https://cli.github.com): `gh attestation verify <file> -R orcaonmars/orbit-desktop`

The second check also covers `SHA256SUMS.txt` itself. It shows where a file came from, not that it has no bugs. Files from the
**Windows package** and **Native desktop packages** test runs aren't attested.
