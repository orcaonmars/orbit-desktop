# Install Pagoda Desktop on Windows

Pagoda Desktop 0.3.0 is a Windows x64 app. The downloads are not signed yet, so Windows may warn before they run. [What to choose then](#if-windows-warns).

1. Get `Pagoda-Setup-0.3.0-x64.exe` (per-user install) or `Pagoda-Portable-0.3.0-x64.zip` (no install). Check the SHA-256 hash against `SHA256SUMS.txt` from the same download.
2. To install, open the installer as your normal Windows user and choose **Yes** to install for your account. For no install, extract the ZIP to a folder you own, such as `Documents\Pagoda`, and open `Pagoda.exe` in it. If Windows or an antivirus warns, [check the file first](docs/FAQ.md). On a managed PC, ask the administrator.
3. Open **Pagoda** from the Start menu, or `Pagoda.exe` in the extracted folder. Choose your provider under **Model setup**, select a model, and run the test message. To use a local service, start LM Studio or Ollama first and load a model there.

![Model setup in the dark theme](docs/screenshots/dark/setup.png)

4. The ZIP runs from its folder and needs no cache. A portable EXE that you build yourself with `npm run dist` instead prepares an app cache on first launch, under `%LOCALAPPDATA%\Orbit\portable`.

## If Windows warns

Windows warns about unsigned files that few people have downloaded. It shows the same warning for a changed copy, so check the file first.

1. Download only from the [release page](https://github.com/orcaonmars/orbit-desktop/releases/latest).
2. If Microsoft Edge holds the file back, open its menu (**…**) in the downloads list, choose **Keep**, then **Show more**, then **Keep anyway**.
3. In PowerShell, run `Get-FileHash <file>` and compare the result with the line for that file in `SHA256SUMS.txt`. If they differ, delete the file.
4. Open the file. If you see **Windows protected your PC**, choose **More info**, then **Run anyway**.
5. Smart App Control has no exception for a single app. If it blocks the installer, use the portable ZIP. If it blocks that too, Pagoda can't run on this PC until the downloads are signed.

Keep your antivirus on. If it names a threat or removes the file, see [Antivirus or SmartScreen flagged Pagoda](docs/FAQ.md).

## Uninstall

1. Close Pagoda.
2. For an installed copy, open **Uninstall Pagoda** from the Start menu, or find **Pagoda Desktop** in **Settings**, then **Apps**, then **Installed apps**.
3. At the data prompt, choose **No** to keep chats, keys and settings. Choose **Yes** only to remove that profile.
4. For the ZIP, close Pagoda and delete the extracted folder. Chats, keys and settings stay in your Windows profile, so deleting the folder keeps them.
5. For a portable EXE you built yourself, close Pagoda, delete the EXE, and optionally delete `%LOCALAPPDATA%\Orbit\portable`.
