# Connect a model on Windows

Choose a route on first launch. Setup looks for Ollama and LM Studio on this PC and offers
one that answers. To repeat setup, use **Settings → Model connection →
Run first-run again**. A test sends a short greeting to the selected service. Hosted
tests can incur charges. Start with a non-sensitive example.

## Hosted API

Choose **Use an API key**, then select **Provider**. Use only a key issued for that
service. Enter it in the masked **API key** field, never in a chat, URL or file.
Choose **Check key** and select a chat model from the list. If the provider has no list, enter
an exact **Model ID**. In Settings, use **Load models**.

| Provider | Where to get access | What to check |
| --- | --- | --- |
| OpenAI | [OpenAI Platform](https://platform.openai.com/api-keys) | Use a key for a project with access to the selected API model. Plan sign-in is a different route. |
| Anthropic | [Anthropic console](https://platform.claude.com/settings/keys) | Select a model enabled for the workspace that issued the key. Use its ID, not a display name. |
| Google Gemini | [Google AI Studio](https://ai.google.dev/gemini-api/docs/api-key) | Use a Gemini API key for your project and the preset address. Pick the returned model ID without adding a URL. |
| OpenRouter | [OpenRouter keys](https://openrouter.ai/settings/keys) | Use an OpenRouter key and the full model ID, including the provider prefix. Check that model’s pricing and routing. |
| Mistral | [Mistral Studio](https://console.mistral.ai/) | Pick a chat model. An embedding model won’t answer a chat. |
| Groq | [Groq Console](https://console.groq.com/keys) | Choose a chat model. Compound runs its own tools and isn’t available through this connection. |
| DeepSeek | [DeepSeek Platform](https://platform.deepseek.com/api_keys) | Load models and use the ID your account returns. |
| xAI | [xAI Console](https://console.x.ai) | Pick a Grok chat model. Hidden thinking is billed too, so Orbit counts it as output. |

Choose **Test connection**, then **Start chatting** after a reply appears. The
example in the composer is a draft. If you used **Settings** directly, choose
**Test connection** with a model selected, then **Save connection**.

## Other connections

- **Sign in with ChatGPT:** Install the [official CLI](https://developers.openai.com/codex/cli/)
  on this PC and restart Orbit. Choose **Sign in** if prompted, finish in the browser,
  then **Check again**. Test and start chatting. The CLI handles sign-in. Plan limits
  apply. The plan connection accepts text, not photo batches.
- **Ollama:** Follow [local setup](OLLAMA.md) to choose or download a model.
- **LM Studio:** Load a chat model and [start the local server](https://lmstudio.ai/docs/developer/core/server)
  on port 1234. Choose **Use a free model on this PC → LM Studio → Refresh models**, select the
  loaded model, then test and start chatting.
- **OpenAI compatible:** In **Use an API key**, choose **OpenAI compatible**. Enter
  the server’s base URL, not a chat endpoint. Use HTTPS for a remote service. Confirm
  the host before entering a key. Use only that server’s credentials if required.
  Enter a supported chat model ID and test before saving.

## On Linux

The [Linux package](NATIVE-PACKAGES.md#saved-keys-on-linux) saves a key only when GNOME Keyring or
KWallet protects it. If Orbit says it can't, unlock or install one and restart Orbit, or use a
local model without a key.

## If a test fails

If access is denied, check the selected provider, project and model permissions.
For a missing model, load the list again or check the exact model ID. If you hit a
limit, wait for the provider’s reset or check your balance. Never post a key or full
request in a bug report.
