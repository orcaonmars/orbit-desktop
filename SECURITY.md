# Security

Pagoda keeps saved chats on your PC. Review the destination and requested action before allowing it.

Read [how Pagoda protects your data](docs/SECURITY.md). To report a suspected vulnerability privately, email orcaonmars@gmail.com with “Pagoda security” in the subject, or use **Security → Report a vulnerability** on GitHub if the button is shown. Don’t open a public issue with reproduction details, credentials or private files.

## Verify a download

Releases made by the **Publish release** workflow come with a checksum list and a signed statement of which commit and workflow built each file.

1. Compare the file with `SHA256SUMS.txt` from the same release. In PowerShell: `Get-FileHash <file>`. On Linux: `sha256sum <file>`.
2. Check where it was built, with the [GitHub CLI](https://cli.github.com): `gh attestation verify <file> -R orcaonmars/orbit-desktop`

The second check also covers `SHA256SUMS.txt` itself. It shows where a file came from, not that it has no bugs. Files from the
**Windows package** and **Native desktop packages** test runs aren't attested.

## Sign a Windows update

The installed app verifies an Ed25519 signature before downloading an update. It checks the installer size and SHA-512
after download and again before restart. The public key in [update-manifest.mts](src/main/update-manifest.mts) ships in the
app. A feed cannot change it. Older builds need a verified manual install to gain this protection.

1. Keep the separate update key in the release owner's Windows account, encrypted with
   [Windows data protection](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.protecteddata.protect)
   outside the checkout. Keep an encrypted offline backup. Never put the key in a repository, a command argument or a log.
2. Finish the Windows installer, including any optional certificate signing. Check the final files on a trusted machine.
   Supply the base64 PKCS#8 DER value as `ORBIT_UPDATE_PRIVATE_KEY` only to
   `node scripts/windows-artifacts.mjs --sign-update`. Clear the variable immediately afterwards. The command stops
   if the key is missing or does not match the app.
3. Use the resulting `latest.yml` and refreshed `SHA256SUMS.txt` with those exact files. Sign before attesting.
   Ordinary package checks create unsigned metadata. Installed apps refuse it. Running the unsigned step again
   replaces the signature.

The signature covers the canonical manifest in `latest.yml`, including the version, both installer names and hashes,
byte count and release date. The provider supplies the display notes separately. To rotate keys, ship the new public key
in a build authenticated by the previous key. If the old key is lost, distribute a verified manual installer.

Keep `electron-updater` pinned to 6.8.11. The custom Windows launcher uses the NSIS download adapter. Before moving
to 7, resolve its [publisherName requirement](https://www.electron.build/docs/migration/v27-build-changes/)
and configure [crossOriginHeaders](https://www.electron.build/docs/migration/v27-runtime-changes/) before the first
check. Repeat the transfer and restart tests with the real adapter.
