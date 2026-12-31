# Install Orbit Desktop on Windows

Orbit Desktop 0.3.0 is a Windows x64 app. The downloads are not signed yet, so Windows may warn before they run.

1. Get `Orbit-Setup-0.3.0-x64.exe` (per-user install) or `Orbit-Portable-0.3.0-x64.zip` (no install). Check the SHA-256 hash against `SHA256SUMS.txt` from the same download.
2. To install, open the installer as your normal Windows user and choose **Yes** to install for your account. For no install, extract the ZIP to a folder you own, such as `Documents\Orbit`, and open `Orbit.exe` in it. If Windows or an antivirus warns, [check the file first](docs/FAQ.md). On a managed PC, ask the administrator.
3. Open **Orbit** from the Start menu, or `Orbit.exe` in the extracted folder. Choose your provider under **Model setup**, select a model, and run the test message. To use a local service, start LM Studio or Ollama first and load a model there.

![Model setup in the dark theme](docs/screenshots/dark/setup.png)

4. The ZIP runs from its folder and needs no cache. A portable EXE that you build yourself with `npm run dist` instead prepares an app cache on first launch, under `%LOCALAPPDATA%\Orbit\portable`.

## Uninstall

1. Close Orbit.
2. For an installed copy, open **Uninstall Orbit** from the Start menu, or find **Orbit Desktop** in **Settings**, then **Apps**, then **Installed apps**.
3. At the data prompt, choose **No** to keep chats, keys and settings. Choose **Yes** only to remove that profile.
4. For the ZIP, close Orbit and delete the extracted folder. Chats, keys and settings stay in your Windows profile, so deleting the folder keeps them.
5. For a portable EXE you built yourself, close Orbit, delete the EXE, and optionally delete `%LOCALAPPDATA%\Orbit\portable`.
