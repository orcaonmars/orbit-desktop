# Troubleshooting

| Symptom | Try this |
| --- | --- |
| Key rejected | Choose the service that issued it; check project/model access and credit balance. A chat subscription is not an API key. |
| Local server unavailable | Load the model, start the server and confirm the address in [local setup](OLLAMA.md). Keep network exposure limited to your trusted devices. |
| A service can't be reached, but a browser opens its site | Pagoda uses the proxy set in your system's settings, and connects directly to this PC and your local network. Check that the proxy is running. On Windows, Codex gets the same proxy unless `HTTPS_PROXY` or a similar variable is set. Other agents read only those variables. |
| Reply stops | Check the connection and provider limit. Retry deliberately; do not assume incomplete work ran. |
| Photo batch unavailable | Use an image-capable model and check the batch requirements. Reduce the batch before retrying. |
| Paired PC unavailable | Keep the PC reachable, confirm both apps support the same pairing protocol, and review a fresh pairing rather than reusing an expired code. |
| Installer blocked | It isn't signed yet. Check that it came from this repository and matches `SHA256SUMS.txt`. If your PC's policy blocks unsigned apps, ask its administrator or [run from source](../CONTRIBUTING.md#try-a-change). Don't turn off Windows protection, and never bypass a malware or tampering warning. |
| Fleet lead says there isn't enough free space | Free some space on the drive it names. Pagoda keeps about 500 MB free for the workers' copies, and more for testing the combined result of a large project. It checks before it asks a model. Finished work is kept. |
| Fleet lead plan fails | Use a project folder with at least one commit, and folders of up to 128 files and 4 MB. A larger model follows the plan format more reliably. |
| No local model passes the check | Start Ollama or LM Studio, pick a model that supports tools and raise its context to at least 32,000 tokens. |
| A command can't write a file outside the project | Commands can change only the project and Pagoda's sandbox folder. Point the tool's cache or output into the project, or run that command in your own terminal. |
| Fleet task waits | Open its card. It may need your answer, an approval, a higher cap or a working key. |

If it persists, use the bug-report template with version, expected behavior and a small fictional example. Remove keys, pairing codes, local paths and personal content. [FAQ](FAQ.md) · [Provider setup](PROVIDERS.md)
