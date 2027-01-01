# Orbit launch drafts

Publisher **Orcaonmars**

## r/LocalLLaMA

**Title**

I built Orbit to ask about up to 200 screenshots in one chat and open the photo behind each answer

**Body**

On Android, Orbit can read up to 200 screenshots in one chat across compatible vision providers and cite the exact photo for each result. There’s also a Windows desktop agent for project tasks.

If you run **Ollama or LM Studio**, the phone can talk to a model on your PC over USB or your local network. Try two screenshots with similar prices first. Ask for the cheapest ticket, the price and the photo number. If a digit looks off, I want to check it without hunting through my gallery.

Orbit numbers the images, asks the model for notes in batches, then uses those notes and a smaller overview to answer. In the README example, tapping “photo 37” opens the €17 Lyon fare. The fares and reply are simulated. A citation is a way to check the model’s work.

You need image support and enough context. Batch sizes vary, and a hosted provider can bill each request. The Windows batch demo needs a supported direct OpenAI connection. Local chat works on both platforms.

[Android](https://github.com/orcaonmars/Orbit) has a release APK for chat and photos. Build from main for tappable references and phone control of [Orbit Desktop](https://github.com/orcaonmars/orbit-desktop).

Which local vision model would you try on near-identical screenshots?

## Show HN

**Title**

Show HN: Orbit – Ask about 200 screenshots and open the photo behind an answer

**URL**

https://github.com/orcaonmars/Orbit

**First comment**

I wanted to ask “Which three trains are cheapest?” and check each price without scrolling back through 200 screenshots.

Orbit keeps the attachment order. On Android it splits a large set into groups, asks a vision model for short numbered notes, then sends the notes and a smaller overview for the final answer. Ask for photo numbers. Tap “photo 37” to see the screenshot the model cited. A bad transcription can survive both passes, so I’d check the original before buying anything.

The README uses fictional fares and a simulated reply. The release APK handles photos. Tappable references require building Android from main.

Android can use a compatible hosted model or a vision model running on your PC via Ollama or LM Studio. The [Windows example](https://github.com/orcaonmars/orbit-desktop) uses direct OpenAI with approval for 20 groups of ten and one final text request. Limits vary and each hosted request may cost money.

What would you use to test the numbering?

## r/LocalLLM

**Title**

Which local vision model keeps the right receipt numbers across batches?

**Body**

I’m working on [Orbit](https://github.com/orcaonmars/Orbit). Android can ask a model on your PC about a stack of screenshots over USB or LAN. Try two mock receipts with the same total and different dates. Ask for the older one and its photo number, then tap the citation to check it in the current source build.

The 200-image example needs a compatible vision model and enough context. Orbit reads in batches. Hosted calls can cost money. I’d be interested in cases where the date is right but the photo number is wrong.

## r/ollama

**Title**

Using Ollama on my PC to answer photo questions from Android

**Body**

I built [Orbit](https://github.com/orcaonmars/Orbit) so the model can run on my PC while I ask from my phone. The [USB setup](https://github.com/orcaonmars/Orbit/blob/main/docs/OLLAMA.md#connect-over-usb) works without opening a port to the LAN. Turn off web search and hosted relay for offline chat with a downloaded model.

For screenshots, choose a vision model. Ask it to cite “photo 1” or “photo 2” before trying a bigger batch. Build Android from main to tap those numbers. How well does your model handle two screenshots that differ by one line?

## r/fossdroid

**Title**

Orbit, an open-source Android chat app that can use a model on your PC

**Body**

[Orbit](https://github.com/orcaonmars/Orbit) runs on Android 8+. The [GitHub release APK](https://github.com/orcaonmars/Orbit/releases/latest) supports chat and photos. There’s [Obtainium setup](https://github.com/orcaonmars/Orbit/blob/main/docs/GETTING-STARTED.md#obtainium) too.

You can use Ollama or LM Studio on your own PC over USB or LAN. For offline chat, download the model first and switch off web search and hosted relay. If you choose a hosted service, it receives what you send and may charge per request.

Photos need a vision model. Build from main for tappable photo references and for steering tasks on a paired Windows PC.

## V2EX

**标题**

做了个开源的 Android 聊天工具，问完 200 张截图，还能点回去看原图

**正文**

假设相册里攒了一堆车票截图，想挑出最便宜的三趟。模型说去里昂只要 17 欧，我的第一反应是，哪张写的？要是还得自己翻一遍相册，前面就白问了。

所以我给 Orbit 加了个小功能。把截图放进同一条消息，让模型列出票价和图片编号。答案里写着「photo 37」，点一下就能核对第 37 张。README 里的票价是虚构的，回复也是模拟的，演示主要是让大家看看怎么查回去。

Android 端可以连电脑上的 Ollama、LM Studio，也能接在线服务。先拿几张图试试，得选能看图的模型。200 张会分批读，能不能跑完还得看上下文和图片大小。用在线服务，每次请求都可能计费。

[Android 源码和 APK](https://github.com/orcaonmars/Orbit) 都在 GitHub。发行版能聊、能发图，想点编号看原图，或者用手机给 [Windows 端](https://github.com/orcaonmars/orbit-desktop) 的项目任务补一句要求，目前要从 main 编译。

大家相册里哪类截图最难翻出来？

## LINUX DO

**标题**

用 Ollama 或 LM Studio 给手机看图，分批之后怎么对得上原来的图号？

**正文**

我在做开源客户端 [Orbit](https://github.com/orcaonmars/Orbit)。想试本地推理，可以先在电脑上跑一个视觉模型，手机按 [USB 连接说明](https://github.com/orcaonmars/Orbit/blob/main/docs/OLLAMA.md#connect-over-usb) 接过去。模型下载好，关掉联网搜索和在线中转，断外网也能聊。

有个例子很适合拿来测模型会不会串图。拿两张除了日期都一样的收据，分别放在第一批和最后一批，问「哪张更早？请用 photo 加原图序号标出来」。日期答对了，图号还得再核一次。

Android 端可以把多达 200 张截图放进同一条消息里提问。每批按原来的顺序记下编号和要点，最后把笔记和缩略总览一起交给模型。小字看错了，后面也可能跟着错。想点图号回看，得自己编译 main。批次大小受模型、上下文和设备限制，换成在线接口还要留意每次请求的费用。

[Windows 端](https://github.com/orcaonmars/orbit-desktop) 也能接本地模型聊天，还能在独立的 Git 工作树里跑项目任务。目前桌面端的 200 张图示例要直连支持的 OpenAI 模型。

有跑过类似对照的朋友吗？想听听模型名、上下文长度，以及最先出错的是小字还是图号。

## Likely questions

1. **Is this another AI wrapper?** It’s a client. You supply the model. The part I’d try is following a price back to the screenshot, or comparing up to four answers in one Android chat.
2. **Who sees my screenshots?** The service you choose receives the images you send. Use invented examples to try it out. Check the destination before sharing anything private.
3. **Does it record my screen to get those 200 images?** For this workflow you attach the screenshots yourself. Windows also has a separate Snip to Ask tool for a region you select.
4. **Does the model run on the phone?** In the Ollama and LM Studio setup it runs on your PC. The phone needs a USB or local network connection to it.
5. **Can I unplug the internet?** Yes for local chat with a downloaded model, web search off and hosted relay off. Keep the phone connected to the PC if you’re using Android.
6. **Will any model that answers a chat handle 200 photos?** No. You need vision support, enough context and a compatible connection. Image sizes, memory and request limits matter. Try a small set first.
7. **Does the Windows demo work with my local server or ChatGPT plan?** Use a supported direct OpenAI API connection for that demo. Local chat and plan sign-in are separate options.
8. **How many calls am I paying for?** The Windows example shows 20 image requests and one text request. Android groups can differ. Hosted providers can charge for each call, including interrupted requests.
9. **How do you know the price is right?** I don’t. Open the cited photo and check the amount, date and route. A model can misread a digit or cite the wrong image.
10. **Was the demo recorded against a live model?** The README shows fictional fares and a simulated reply with shorter waits. You can’t infer speed or accuracy from it.
11. **Why can’t I tap the numbers in the APK?** The released APK handles chat and photos. Install a [build from main](https://github.com/orcaonmars/Orbit/blob/main/docs/BUILDING.md#build) for photo links and Fleet.
12. **Why isn’t there a Play Store link?** The documented download is the APK under GitHub Releases. There’s an Obtainium guide for updates. I don’t have a store date to share.
13. **Where’s the Windows release?** There’s no published Windows release yet. Sign in to GitHub for the latest successful main Windows package, or follow the README’s source build steps.
14. **Why should I run an unsigned installer?** You can build from source or wait. For a release, check the SHA-256 against `SHA256SUMS.txt`. Never dismiss a malware or tampering alert.
15. **Can the desktop agent change my project from my phone?** A paired phone can start, guide or stop Fleet tasks. Review Fleet changes on the PC. You can put tasks in separate Git worktrees.
