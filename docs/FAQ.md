# Orbit Desktop FAQ

**Where do I get the Windows app?**

Open [Windows package](https://github.com/orcaonmars/orbit-desktop/actions/workflows/windows-package.yml?query=branch%3Amain)
while signed in to GitHub. Pick the latest successful run on `main`. Download and extract
the artifact starting with `Orbit-Windows-x64-`. Artifacts expire after 14 days.
Use Orbit-Setup for an installed copy or extract the portable ZIP.
Check the file against the included SHA256SUMS.txt before running it. It isn't signed
yet, so Windows may warn, and a managed PC may block it. The
[release download](https://github.com/orcaonmars/orbit-desktop/releases/latest) is for published builds only.

**Do I need an API key?**

No. [Use Ollama](OLLAMA.md) on this PC or sign in with an eligible plan through the
installed client. [Hosted API connections](PROVIDERS.md) use their own credentials
and can incur charges, including for a connection test.

**What leaves my PC?**

Orbit keeps chat history on the PC. A hosted model receives your request and the
context included with it. A model with a name ending in `cloud` in Ollama is hosted too:
it runs on Ollama's servers, not on your PC. Review the destination before sharing files. If you enable
**Provider relay**, Orbit shows the next service and the exact text before you share.
Choose **Cancel** to keep that text from going to the next service.
[How Orbit protects your work](SECURITY.md)

**Can I send 200 photos to any model?**

No. [Large photo reviews](PHOTO-BATCHES.md#capability-check) need a supported direct
connection. Check the model, batches and request count before approving. A stopped
request may still be billed.

**Can I control Fleet from Android?**

[Pair a phone](PAIRING.md) and enable Fleet access. You can answer questions, stop
tasks, and approve or change the plan of a Fleet lead run. Start a lead run on the PC.
Approve a worker's sensitive edits there too. Applying finished work also happens on
the PC, unless you allow it from the phone. Disconnecting does not stop a task.

**Can Fleet change my project without asking?**

A lead run works in separate copies and puts its result on its own branch. Your branch
changes only after you review and apply that result, also in Full autonomy. An ordinary
Fleet task works in the folder you choose. It asks before each edit, unless you turn on
automatic changes for that folder. [Fleet guide](USER-GUIDE.md#running-tasks)

**Is a spending cap exact?**

Not to the cent. For a model whose price Orbit knows, it sends a reply only when the most
that reply can cost still fits. Without a known price, or with an xAI model, the last reply can end past the cap.
Costs are estimates, except where OpenRouter reports its own. Set a limit in your provider's account too. [Spending limits](USER-GUIDE.md#spending-limits-for-a-lead-run)
