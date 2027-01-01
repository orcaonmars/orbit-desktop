# Use Ollama on this PC

1. [Install Ollama for Windows](https://ollama.com/download/windows) and open it.
   Orbit checks the service on this PC at `127.0.0.1:11434`. No API key or inbound
   firewall rule is needed.
2. In first-run setup choose **Free model**. Setup says when it has found
   Ollama and how many models it has. If you already use
   Orbit, open **Settings → Models** and select **Ollama** as the provider.
3. Choose **Refresh models**. Pick an installed chat model, or choose
   **Get llama3.2:3b** if offered. The download needs internet access and about
   2 GB. Wait for verification or choose **Cancel download**.
4. Choose **Test model**. When a short reply appears, select **Start chatting**
   in setup or **Save model** in Settings.

Models with names ending in `cloud` run on Ollama's servers. Your messages leave this PC,
and Ollama's own limits or charges apply. Orbit says so where you choose the model and
shows its cost as unknown.

Try a text question first. The recommended model is for text, not the
[large-photo demo](PHOTO-BATCHES.md).

**Installed but not responding?** Open Ollama before choosing **Refresh models**.
If the list stays empty, confirm you have a model installed on this same PC.
Keep the server local. To use these models on your phone, [pair it](PAIRING.md) and turn on
**Let paired phones chat with these models**. That doesn't open the Ollama port to your network.
