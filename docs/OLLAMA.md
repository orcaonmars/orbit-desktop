# Use Ollama on this PC

1. [Install Ollama for Windows](https://ollama.com/download/windows) and open it.
   Pagoda checks the service on this PC at `127.0.0.1:11434`. No API key or inbound
   firewall rule is needed.
2. In first-run setup choose **Free model**. Setup says when it has found
   Ollama and how many models it has. If you already use
   Pagoda, open **Settings → Models** and select **Ollama** as the provider.
3. Pick an installed chat model, or choose **Get ministral-3:3b** if offered. The
   download needs internet access and about 3 GB. Wait for verification or choose
   **Cancel download**. In first-run setup Pagoda then tests the model and opens the chat.
4. With a model you already had, choose **Test model**. When a short reply appears, select **Start chatting**
   in setup or **Save model** in Settings.

Models with names ending in `cloud` run on Ollama's servers. Your messages leave this PC,
and Ollama's own limits or charges apply. Pagoda says so where you choose the model and
shows its cost as unknown.

Try a text question first. The recommended model can read a photo, but it is small:
check what it says, and use a larger one for the [large-photo demo](PHOTO-BATCHES.md).

The first start of a model takes longer, because it is loaded into memory. Setup waits up to 90 seconds.

**Installed but not running?** Choose **Start Ollama**, or open it yourself. Pagoda looks again every few seconds.
If the list stays empty, confirm you have a model installed on this same PC.
Keep the server local. To use these models on your phone, [pair it](PAIRING.md) and turn on
**Let paired phones chat with these models**. That doesn't open the Ollama port to your network.
