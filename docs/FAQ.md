# Pagoda Desktop FAQ

**Where do I get the Windows app?**

Open the [latest release](https://github.com/orcaonmars/orbit-desktop/releases/latest).
Use Pagoda-Setup for an installed copy or extract the portable ZIP.
Check the file against `SHA256SUMS.txt` from the same release before running it. If the release
notes say it isn't signed, Windows may warn, and a managed PC may block it.

**Antivirus or SmartScreen flagged Pagoda. Is it safe?**

A warning alone doesn't tell you. Pagoda isn't signed yet, and Windows warns about unsigned files that few people have
downloaded. The same warning also appears for changed copies, so check the file first:

1. Get it only from the [release page](https://github.com/orcaonmars/orbit-desktop/releases/latest), never from a mirror or a message.
2. Run `Get-FileHash <file>` in PowerShell and compare the result with `SHA256SUMS.txt` from the same release.
3. To check where it was built, run `gh attestation verify <file> -R orcaonmars/orbit-desktop` with the
   [GitHub CLI](https://cli.github.com).

If a check fails, delete the file and [report it](../SECURITY.md). If they pass and Windows says it protected your PC,
choose **More info**, then **Run anyway**. The checks show where a file came from, not that it has no bugs.

If your antivirus names a threat or removes the file, don't turn it off and don't add an exception. Report the name it gives, the
version and the file's hash with a [bug report](https://github.com/orcaonmars/orbit-desktop/issues). You can also
[send the file to Microsoft](https://www.microsoft.com/en-us/wdsi/filesubmission) for a second look. On a managed PC, ask
its administrator.

**Do I need an API key?**

No. [Use Ollama](OLLAMA.md) on this PC or sign in with an eligible plan through the
installed client. [Hosted API connections](PROVIDERS.md) use their own credentials
and can incur charges, including for a connection test.

**What leaves my PC?**

Pagoda keeps chat history on the PC. A hosted model receives your request and the
context included with it. A model with a name ending in `cloud` in Ollama is hosted too:
it runs on Ollama's servers, not on your PC. Review the destination before sharing files. If you enable
**Provider relay**, Pagoda shows the next service and the exact text before you share.
Choose **Cancel** to keep that text from going to the next service.
If you choose **Switch automatically** instead, Pagoda sends the chat to your next model without
asking, together with your personal settings and memory if they are on. It never sends files,
projects, web searches or text that looks like a password this way. It uses a model that can cost
money only if you allow that and set a daily amount. The last reply of a day can go over it.
[How Pagoda protects your work](SECURITY.md)

**Can I send 200 photos to any model?**

No. [Large photo reviews](PHOTO-BATCHES.md#capability-check) need a supported direct
connection. Check the model, batches and request count before approving. A stopped
request may still be billed.

**Can I control Fleet from Android?**

[Pair a phone](PAIRING.md) and enable Fleet access. You can answer questions, stop
tasks, and approve or change the plan of a Fleet lead run. Start a lead run on the PC.
Approve a worker's sensitive edits there too. Applying finished work also happens on
the PC, unless you allow it from the phone. Disconnecting does not stop a task.

**Why does Pagoda stop working in the background on my phone?**

If alerts arrive only when you open Pagoda, check **Settings > Apps > Pagoda > Notifications**.
For PC alerts, keep the paired computer awake and connected. If the phone puts Pagoda to sleep,
try the settings below for Pagoda alone. They can increase battery use. Names vary by software version.

**Samsung (One UI)**

- Open [Settings > Battery > Background usage limits](https://www.samsung.com/us/support/answer/ANS10002534/).
  Remove Pagoda from **Sleeping apps** or **Deep sleeping apps** if listed.
  In **Never auto sleeping apps**, tap **+ > Pagoda > Add**. Earlier versions call this **Never sleeping apps**.
- If the phone still pauses Pagoda, choose [Settings > Apps > Pagoda > Battery > Unrestricted](https://www.samsung.com/us/support/troubleshoot/TSG10001337/).

**Xiaomi (HyperOS)**

- Turn on Pagoda under [Settings > Apps > Permissions > Background autostart](https://www.mi.com/uk/support/faq/details/KA-507608/).
- Choose [Settings > Battery > Pagoda > No restrictions](https://www.mi.com/global/support/faq/details/KA-538010/).
  On phones with **Battery saver** in app info, use **Settings > Apps > Manage apps > Pagoda > Battery saver > No restrictions**.

Open Pagoda again after changing the settings. Android can still delay background work.

**Can Fleet change my project without asking?**

A lead run works in separate copies and puts its result on its own branch. Your branch
changes only after you review and apply that result, also in Full autonomy. An ordinary
Fleet task works in the folder you choose. It asks before each edit, unless you turn on
automatic changes for that folder. [Fleet guide](USER-GUIDE.md#running-tasks)

**Is a spending cap exact?**

Not to the cent. For a model whose price Pagoda knows, it sends a reply only when the most
that reply can cost still fits. Without a known price, or with an xAI model, the last reply can end past the cap.
Costs are estimates, except where OpenRouter reports its own. Set a limit in your provider's account too. [Spending limits](USER-GUIDE.md#spending-limits-for-a-lead-run)
