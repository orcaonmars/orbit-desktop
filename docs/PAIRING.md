# Pair Pagoda Desktop with Android

Use a Windows PC and the [latest Pagoda for Android](https://github.com/orcaonmars/Orbit/releases/latest).
The older Python companion is not needed.

1. Keep Pagoda Desktop open. Connect both devices to the same trusted network.
   On the PC, open **Phone**.
2. Select **Show pairing code**. This also turns on **Let paired phones connect**.
   If Windows asks, allow private networks only. Do not forward a router port. On Android, choose **Pagoda Desktop** from the
   sidebar profile menu. Use **Photograph QR code** with a trusted camera app,
   or use **Copy as text** on the PC and paste privately on the phone. Select
   **Review code**. The code is single-use and expires in five minutes.
3. Compare the first three groups of the PC fingerprint on both screens.
   If they differ, cancel. Otherwise enter the last four characters from the PC,
   choose the expected address and tap **Pair this phone**.
4. Match the phone fingerprint against **Paired phones** on the PC. Choose
   **Revoke** for any unknown device. Clear the clipboard if you pasted a code.
   Keep pairing text and QR images out of screenshots and public reports.

## Choose what the phone can do

Under **Phone → Network and task access**, turn on **Allow Fleet access** only
if you want to steer Fleet. Starting tasks can spend the PC’s provider balance.
Use **Add a folder** only for projects you want to share. Approve a task's file
changes and each file listing or preview on the PC.

To chat on the phone with the models in LM Studio or Ollama on this PC, turn on **Let paired phones chat
with these models**. The chat uses the encrypted pairing, so you don't open the model server to your network.
The PC must be awake with Pagoda and the model program open. It stays awake while a reply is being written, but the phone can't wake it.

For a Fleet lead run, the phone can start a goal, approve or change the plan, raise a cap,
answer and stop. A goal starts only in a folder you shared, with the models you last chose for
that project on the PC and a spending cap you set on the phone. Planning uses those models.
No worker starts until you approve the plan, also when Full autonomy is on. **Allow approving candidates from my paired phone** is
a separate setting, off by default. It lets the phone
[review and apply finished work](USER-GUIDE.md#approve-finished-work-from-your-phone).

**Allow answering settings changes from my paired phone** is separate too, and off by default. It lets the phone
[approve or decline what the settings agent proposes](USER-GUIDE.md#answer-a-settings-change-from-your-phone).

Away from home, use your own Tailscale network on both devices and enable
**Also accept phones on my Tailscale network** on the PC before creating a fresh
code. If the code expires, choose **Show pairing code** again. After a disconnect,
reconnect and check the current task before repeating any action.

If no phone gets through for a while, the Phone page offers two things. **Check the network** tells whether Pagoda answers
at this PC's network address and whether Windows treats the network as Public, where it may block phones. It changes
nothing and can't see the firewall's rules. **Open firewall settings** opens the Windows page where you allow Pagoda.

To end access, choose **Revoke** on the PC. Forgetting the PC on Android removes
that phone’s local pairing only. See the [phone link protocol](PROTOCOL.md).
