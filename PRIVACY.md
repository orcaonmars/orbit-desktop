# Privacy

Pagoda Desktop has no account, no analytics, no ads and no Pagoda servers. Its makers receive nothing from the app.

## What stays on your PC

- Chats, tasks, notes, settings and the files you work on.
- API keys, encrypted for your user account by Windows, or by the system key store on Linux and macOS.

## What leaves your PC

- **Your messages and the files a task reads** go to the provider you pick, with your own key or sign-in, under that provider's privacy policy. Pagoda changes provider by itself only if you turn that on. A model that runs on your PC sends nothing to the internet.
- **Websites, tool servers and SSH computers** are contacted only when you, or a task you started, use them.
- **Model prices** for Fleet can be looked up in OpenRouter's public list. That request holds no chat and no key.
- **Your paired phone** gets what you choose to share with it, over an encrypted link on your own network or your Tailscale network.
- **Update checks** ask GitHub for the newest version only if you turn them on. GitHub sees your IP address.
- **Crash reports** are never sent by themselves. You can read and change one first, then send it with your own email app or as a public GitHub issue. Pagoda leaves out your chats and your Windows user name.

## Permissions

- **Microphone:** only while you dictate. Pagoda never saves the audio.
- **Files and commands:** a task works in the folder you give it, and asks before commands that can do damage.

## Age

Pagoda Desktop is not meant for anyone under 18.

Questions: orcaonmars@gmail.com
