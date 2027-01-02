# Get started

1. [Download the latest release](https://github.com/orcaonmars/orbit-desktop/releases/latest) and follow the [install guide](../INSTALL-WINDOWS.md).
2. [Choose a provider](PROVIDERS.md). Use its own API key, or connect a downloaded local model. Never paste credentials into a chat.
3. Send a short non-sensitive question. For images, choose a vision model and try a small batch before sending hundreds.
4. For tasks, review the plan and requested edits. [Pair a phone](PAIRING.md) to watch and steer existing work. Setup offers this once your model answers, and **Phone** in the sidebar opens it at any time.

## Try a Fleet goal for free

A Fleet lead splits one goal between several workers. This practice run uses a model on your own PC, so it costs nothing and needs no key. You need [Git](https://git-scm.com/downloads/win).

1. In LM Studio or [Ollama](OLLAMA.md), load a model that supports tools and set its context to at least 32,000 tokens. Larger coding models follow the plan more reliably than very small ones.
2. Make a small project. With Pagoda's source code and Node.js, `node scripts/make-practice-project.mjs` makes it in `orbit-practice`. Otherwise, in PowerShell, open the folder where it should go and run:

   ```powershell
   mkdir orbit-practice\lists, orbit-practice\guides
   cd orbit-practice
   Set-Content lists\packing.md "# Packing list", "- Tent", "- Water"
   Set-Content guides\campfire.md "# Campfire guide", "Pick a clear spot."
   git init -b main
   git add .
   git commit -m "Start the practice project"
   ```

   If Git asks who you are, run the two commands it shows, then the last line again.
3. In Pagoda, open **Task fleet → Lead**. Choose the `orbit-practice` folder, pick **LM Studio** or **Ollama**, and enter the model's name as that program lists it.
4. Paste this goal and choose **Draft a plan**:

   > Add three useful items to the packing list, and one line about putting the fire out to the campfire guide.

5. Read the plan, then choose **Approve and start**. The workers change separate copies, not your files.
6. When the work is finished, choose **Review changes**. To keep it, choose **Apply to my branch…** and confirm. To leave your files as they are, choose **Clear and plan another**.

If the plan or a task fails, try a larger model. Next, see [models for a lead run](USER-GUIDE.md#models-for-a-lead-run).

## Offline chat

Download a model into LM Studio or Ollama first. Local inference can run without internet; model downloads, hosted providers, web search and remote connections cannot. Keep hosted provider relay and web search off when working offline.
