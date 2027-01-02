# Record the demo videos

Three short videos of the real app, with captions in English and Simplified Chinese. The times and captions are in
[cuts.json](cuts.json); `scripts/demo-cut.mjs` puts them under your recording. Change a caption there and in the table here.

## Before you record

- Use a new Windows account or a demo profile, and a demo phone profile. Use made-up files, such as the
  [practice project](../GETTING-STARTED.md#try-a-fleet-goal-for-free). `node scripts/make-practice-project.mjs` makes it for you.
- Turn off notifications. Never show a key, a pairing code, an email address, your name or a personal folder.
- Show checks only after they really passed, and keep the finished work apart from the original project until the last shot.
- Record what really happens. You may shorten waits, and the captions say so. Don't stage an answer or a passing test.
- Set the window to 1920 × 1080 at 100% scaling, and the app to the dark theme.

## Record

You need [FFmpeg](https://ffmpeg.org/download.html), and [ADB](https://developer.android.com/tools/adb) for the phone. For the PC, press **q** to stop:

```powershell
ffmpeg -f gdigrab -framerate 30 -i title="Pagoda" -c:v libx264 -crf 18 -pix_fmt yuv420p desktop-raw.mp4
```

If the picture stays black, use the Snipping Tool's screen recorder instead. For the phone, press **Ctrl+C** to stop. It records at most three minutes:

```powershell
adb shell screenrecord --bit-rate 12000000 /sdcard/orbit.mp4
adb pull /sdcard/orbit.mp4 android-raw.mp4
adb shell rm /sdcard/orbit.mp4
```

Trim each part to its times in the table. For the walkthrough, crop the status bar from every phone clip
**before** placing it beside the PC. Check the first and last frames of each transition.
Use the finished 75-second layout as `walkthrough-raw.mp4`.

## Add the captions

`--top` cuts that many pixels off the top. For the phone, that is the height of the status bar: take a screenshot and measure it.

```powershell
node scripts/demo-cut.mjs desktop en desktop-raw.mp4 orbit-desktop-en.mp4
node scripts/demo-cut.mjs android zh-CN android-raw.mp4 orbit-android-zh.mp4 --top 96
node scripts/demo-cut.mjs walkthrough en walkthrough-raw.mp4 orbit-walkthrough-en.mp4
```

The script removes the sound, checks the length and puts the captions below the picture, never over the app. Watch the whole result before you use it.

## Desktop, 40 seconds

| Seconds | Picture | English caption | 中文字幕 |
| --- | --- | --- | --- |
| 0 to 4 | **Task fleet → Lead**. The goal is typed and the project is chosen. | One goal for a team of models | 一个目标，交给一组模型 |
| 4 to 10 | **Draft a plan**. Cut to the plan: two or three tasks, each with a model and a rough cost. | A lead model splits it into tasks | 主导模型把它拆成多个任务 |
| 10 to 15 | Point at the spending cap, then **Approve and start**. | You approve the plan and the spending cap | 计划和费用上限由你批准 |
| 15 to 23 | Workers show **Working**, then **Being reviewed by the lead**. Speed this part up. | Workers use separate copies. Waits are shortened. | 各任务在独立副本中进行。等待时间已缩短。 |
| 23 to 31 | **Review changes**. Scroll slowly through one changed file. | Your branch is still untouched | 你的分支还没有任何改动 |
| 31 to 37 | **Apply to my branch…**, confirm in the Windows prompt, then **Applied to your branch.** | Apply it when you are ready | 确认后再应用 |
| 37 to 40 | Hold on the finished run with its cost. | Pagoda Desktop. Free and open source. | Pagoda Desktop：免费开源 |

## Android, 25 seconds

Take 200 screenshots of made-up fares, or use photos you may show. The answer differs by model: record the photo number it really gives.

| Seconds | Picture | English caption | 中文字幕 |
| --- | --- | --- | --- |
| 0 to 4 | An empty chat. **+ → Photos**, select 200 screenshots, back to the chat with the stack of photos. | 200 fare screenshots, one message | 200 张票价截图，一条消息 |
| 4 to 9 | Send “Which three fares are the cheapest?”. Hold on the question that says how many parts it will read. | Pagoda asks before a big job | 任务较大时，Pagoda 会先询问 |
| 9 to 14 | The reading progress, part by part. Speed this part up. | It reads them in parts. Waits are shortened. | 分批读取。等待时间已缩短。 |
| 14 to 19 | The answer, with its photo numbers. | The answer names the photos | 回答会指出是哪几张照片 |
| 19 to 23 | Tap **photo 37**. The full photo opens. | Tap one to check it | 点一下就能核对 |
| 23 to 25 | Hold on the photo. | Pagoda for Android. Free and open source. | Pagoda 安卓版：免费开源 |

## Walkthrough, 75 seconds

| Seconds | Picture | English caption | 中文字幕 |
| --- | --- | --- | --- |
| 0 to 7 | PC: the first setup screen. Choose **LM Studio** or **Ollama**, test, **Start chatting**. | Start with a free model on your PC, or your own key | 使用电脑上的免费模型，或你自己的密钥 |
| 7 to 15 | PC: a short question and its answer with a table. | Chat with the model you choose | 和你选择的模型聊天 |
| 15 to 23 | PC: the **Phone** page. Phone: **Pagoda Desktop** after pairing. Cut out the code and the fingerprint. | Pair your phone over your own network. No Pagoda account. | 通过自己的网络配对手机，不需要 Pagoda 账号 |
| 23 to 32 | PC: **Lead**, type the goal, **Draft a plan**. | Give one goal to a team of models | 把一个目标交给一组模型 |
| 32 to 41 | Phone: **Fleet** shows the plan. Read it, then **Approve and start**. | Approve the plan from your phone | 在手机上批准计划 |
| 41 to 51 | PC: workers side by side. Phone: the same run. Speed this part up. | Follow the work anywhere. Waits are shortened. | 随时查看进度。等待时间已缩短。 |
| 51 to 62 | Phone: **Review changes**, scroll one file, **Approve and apply**. This needs the setting on the PC to be on. | Read every change before it reaches your branch | 每处改动进入分支之前，都可以先查看 |
| 62 to 71 | PC: **Applied to your branch.** Then show **Undo** and its list of files, without confirming. | Changed your mind? Undo it. | 改主意了？可以撤销。 |
| 71 to 75 | PC and phone side by side. | Pagoda. Free and open source. | Pagoda：免费开源 |
