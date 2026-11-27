# Install Orbit Desktop on Windows

Orbit Desktop is the Windows app for model chat and workspace tasks. The PC Companion is a separate component for sending read requests from Android to Windows.

1. Get the Windows x64 `Orbit-Setup-0.1.0-x64.exe` from the Orbit alpha bundle. When building locally, find it under `apps/desktop/release`. Use the expected SHA-256 from the release report to confirm the file.
2. Open the installer as your normal Windows user. Choose **Yes** to install for your account. The alpha installer is unsigned. If Windows blocks an organization-managed PC, contact that PC’s administrator.
3. Open **Orbit** from the Start menu. Choose your provider in **Model setup**, select a model, and run the test message. To use a local service, start LM Studio or Ollama first and load a model there. You can reopen setup from **Settings**.

![Orbit Desktop model setup showing the four provider options](../../docs/screenshots/desktop/setup-provider-light.png)

4. To use the portable edition, open `Orbit-Portable-0.1.0-x64.exe` from the same bundle. Its first launch prepares an app cache for your Windows account. Later launches reuse that cache for the same version and package.
5. For phone pairing and the first approved file preview, follow the [PC Companion setup](../windows-agent/INSTALL-WINDOWS.md).

## Uninstall Orbit Desktop

1. Close Orbit.
2. Open **Uninstall Orbit** from the Start menu, or find **Orbit Desktop** in **Settings**, then **Apps**, then **Installed apps**.
3. Confirm that you want to uninstall. Choose **No** at the separate data prompt to keep chats, connections, and settings. Choose **Yes** only if you want to remove that local profile.
4. For the portable edition, close Orbit and remove the portable EXE. Its unpacked cache is under `%LOCALAPPDATA%\Orbit\portable`. You can remove that cache after closing Orbit.
5. To also remove the Companion, follow [Uninstall the PC Companion](../windows-agent/INSTALL-WINDOWS.md#uninstall-the-pc-companion).
