import { mainProblemMessage, rendererGoneMessage, rendererUnresponsiveMessage, saveErrorMessage } from '../friendly-error';

export type NativeLanguage = 'en' | 'zh-CN';

// Native menus, dialogs and notifications follow the language the window resolved.
// Until the window reports one, everything stays English, so English startup is unchanged.
let language: NativeLanguage = 'en';

export function setNativeLanguage(value: unknown): void {
  if (value !== 'en' && value !== 'zh-CN') throw new Error('Unknown language.');
  language = value;
}

export const nativeLanguage = () => language;

const keep = '请保持 Orbit 打开，下次有更改时会再次保存。';
export const chinese = new Map<string, string>([
  // Drive tray
  ['Orbit Drive · {0}', 'Orbit Drive · {0}'],
  ['Drive · {0}', 'Drive · {0}'],
  ['Open Drive Settings', '打开 Drive 设置'],
  ['Stop Drive', '停止 Drive'],
  ['Reading the window', '正在读取窗口'],
  ['Choosing a step', '正在选择下一步'],
  ['Paused', '已暂停'],
  ['Showing Guide', '正在显示引导'],
  ['Waiting for your review', '等待你审核'],
  ['About to act', '即将执行'],
  ['Running', '运行中'],
  ['Idle', '空闲'],
  // Before a task opens a folder for the first time
  ['Trust this folder?', '信任此文件夹吗？'],
  ['Orbit can read files here and send what a task needs to the model you chose.', 'Orbit 可以读取这里的文件，并将任务所需的内容发送给你选择的模型。'],
  ['It follows the notes, commands and assistants kept in this folder, so trust only files whose source you know.', '它会遵循此文件夹中保存的说明、命令和助手，因此请只信任来源明确的文件。'],
  ['It can change files and run commands. It asks first, unless you allow otherwise.', '它可以更改文件和运行命令。除非你另行允许，否则会先询问。'],
  ['Read-only: Orbit reads files, leaves their instructions out and changes nothing.', '只读：Orbit 只读取文件，不采用其中的指令，也不做任何更改。'],
  ['Trust and continue', '信任并继续'],
  ['Open read-only', '以只读方式打开'],
  ['Keep read-only', '保持只读'],
  // Before Drive uses an app
  ['Let Orbit use {0}?', '允许 Orbit 使用{0}吗？'],
  ['Allow for 2 hours', '允许 2 小时'],
  ['Allow once', '允许一次'],
  ['In {0}: “{1}”', '在{0}中：“{1}”'],
  ['Sends the names of its controls to {0}.', '会将其控件名称发送到 {0}。'],
  ['Sends the names of its controls and a picture of the window to {0}.', '会将其控件名称和窗口图片发送到 {0}。'],
  ['Reads the names of its controls on this PC. No model is used.', '在这台电脑上读取其控件名称，不使用模型。'],
  ['Runs for at most {0} minutes, including pauses.', '最多运行 {0} 分钟，含暂停时间。'],
  ['Drive stopped. No next step or result check arrived within 90 seconds.', '等待下一步或结果确认已超过 90 秒，Drive 已停止。'],
  ['Drive stopped. No next step or result check arrived within {0} minutes.', '等待下一步或结果确认已超过 {0} 分钟，Drive 已停止。'],
  ['Drive stopped. No next step or result check arrived within {0} seconds.', '等待下一步或结果确认已超过 {0} 秒，Drive 已停止。'],
  ['Drive can’t use “{0}”. Leave out passwords, codes and other private details.', 'Drive 不能使用“{0}”。请去掉密码、验证码和其他私人信息。'],
  ['Drive can’t use long numbers or codes. Leave them out.', 'Drive 不能使用较长的数字或代码，请去掉。'],
  ['Drive can’t type “{0}”.', 'Drive 不能输入“{0}”。'],
  ['Drive can only open a plain web address, without a user name or password in it.', 'Drive 只能打开普通网址，网址中不能含有用户名或密码。'],
  ['Choose Drive or Dry-run to open a web page.', '要打开网页，请选择“Drive”或“试运行”。'],
  ['Check that the foreground page or folder is {0} before allowing the next step.', '在允许下一步前，请确认当前网页或文件夹是 {0}。'],
  ['The foreground destination could not be confirmed. No further input was sent.', '无法确认当前窗口是否是指定位置。未继续发送输入。'],
  ['Open {0}', '打开{0}'],
  ['Opened {0}, but it didn’t come to the front. The rest of your request didn’t run.', '已打开{0}，但它没有显示在最前面。你的其余请求没有执行。'],
  ['Windows couldn’t open {0}.', 'Windows 无法打开{0}。'],
  ['Drive can’t use the word “{0}” in a request. Text to type goes between double quotes.', 'Drive 的请求中不能使用“{0}”。要输入的文字请放在英文双引号中。'],
  ['Drive can’t use letters and numbers joined together, such as “a1”.', 'Drive 不能使用连在一起的字母和数字，例如“a1”。'],
  ['Drive can’t use the character “{0}”. Use letters, numbers and simple punctuation.', 'Drive 不能使用字符“{0}”。请使用字母、数字和简单标点。'],
  ['Drive stopped at the {0}-minute limit.', '已达到 {0} 分钟的时限，Drive 已停止。'],
  ['Drive stopped. The window did not confirm the requested result.', 'Drive 已停止。当前窗口未显示任务已完成。'],
  ['Drive stopped. Repeated attempts ran without visible progress.', 'Drive 已停止。多次尝试后，窗口仍没有可见进展。'],
  ['Done before that', '此前已完成'],
  ['Step {0}, {1} min left', '第 {0} 步，剩余 {1} 分钟'],
  ['Shows one step. Clicks and types nothing.', '只显示一步，不点击也不输入。'],
  ['Marks up to three controls. You do the clicking.', '最多标记三个控件，由你来点击。'],
  ['Sending, paying and deleting always wait for F8.', '发送、付款和删除始终等待你按 F8。'],
  ['Full auto: types in Notepad and uses Calculator without a countdown. Every other step waits for F8.', '全自动：在记事本中输入和使用计算器时没有倒计时。其他每一步都等待你按 F8。'],
  ['Every step waits for F8.', '每一步都等待你按 F8。'],
  ['Windows listens for “stop” on this PC until it ends.', '结束前，Windows 会在这台电脑上听取“停止”。'],
  ['Move the mouse to pause. Press Esc twice to stop.', '移动鼠标可暂停，连按两次 Esc 可停止。'],
  // Pictures in saved documents
  ['Diagram', '图表'],
  ['Chart', '数据图'],
  ['Formula', '公式'],
  // Profiles
  ['Switch profile', '切换配置'],
  ['Replies and tasks that are still running will stop.', '仍在进行的回复和任务会停止。'],
  ['Delete profile', '删除配置'],
  ['Delete the profile “{0}”?', '删除配置“{0}”？'],
  ['Its keys, chats and settings go to the Recycle Bin or Trash.', '其中的密钥、对话和设置会移到回收站。'],
  // Notifications
  ['Needs you: {0}', '需要你处理：{0}'],
  ['Done: {0}', '已完成：{0}'],
  ['Failed: {0}', '失败：{0}'],
  ['1 file changed', '更改了 1 个文件'],
  ['{0} files changed', '更改了 {0} 个文件'],
  ['Run `{0}`?', '运行 `{0}` 吗？'],
  ['Change {0}?', '更改 {0} 吗？'],
  ['Allow this step?', '允许这一步吗？'],
  // Adding an agent
  ['Add an agent', '添加代理程序'],
  ['Let Fleet start this program?', '允许 Fleet 启动这个程序吗？'],
  ['It runs as you, with its own tools, sign-in and bill. Orbit can’t limit what it does. It starts only when you choose it for a task.', '它以你的身份运行，使用自己的工具、登录和账单。Orbit 无法限制它的行为。只有你为任务选择它时，它才会启动。'],
  ['Add agent', '添加代理程序'],
  // Update restart
  ['Restart Orbit', '重启 Orbit'],
  ['Unsaved text and attachments will be lost.', '未保存的文字和附件将会丢失。'],
  ['Cancel', '取消'],
  ['Restart to update', '重启以更新'],
  // Crash report
  ['Orbit had a problem last time. Send a report?', 'Orbit 上次出现了问题。要发送报告吗？'],
  ['It says what failed and where in the app, and nothing from your chats, files or keys. You can read and change it before it is sent. GitHub issues are public.',
    '报告只说明什么出了问题以及在应用的哪个位置，不含你的对话、文件或密钥。发送前你可以查看和修改。GitHub 议题是公开的。'],
  ['Don’t send', '不发送'],
  ['Report on GitHub', '在 GitHub 上报告'],
  ['Send by email', '通过电子邮件发送'],
  // Update question
  ['Should Orbit check for updates?', '要让 Orbit 检查更新吗？'],
  ['Orbit would ask GitHub for a newer release at each start and every four hours, and download it. GitHub sees your IP address. Nothing is installed until you choose to restart. You can change this in Settings.',
    'Orbit 会在每次启动时以及每四小时向 GitHub 查询新版本，并下载它。GitHub 会看到你的 IP 地址。在你选择重启之前不会安装任何内容。你可以在“设置”中更改。'],
  ['Don’t check', '不检查'],
  ['Check for updates', '检查更新'],
  // Update that can't be verified
  ['A new version is on GitHub', 'GitHub 上有新版本'],
  ['Orbit couldn’t check that this update is genuine, so it downloaded nothing. You can get the new version from the Releases page.',
    'Orbit 无法确认此更新是否为官方版本，因此没有下载任何内容。你可以从发布页面获取新版本。'],
  ['Not now', '暂不'],
  ['Open Releases', '打开发布页面'],
  ['Open link', '打开链接'],
  ['Open this address in your browser?', '要在浏览器中打开这个地址吗？'],
  ['Open', '打开'],
  // Fleet lead apply
  ['Apply Fleet work', '应用 Fleet 的成果'],
  ['Change your branch {0}?', '要更改你的分支 {0} 吗？'],
  ['{0} files will change in your project folder. Nothing is pushed.', '项目文件夹中将有 {0} 个文件发生更改。不会推送任何内容。'],
  ['Your checks passed on this exact result.', '你的检查已在这个结果上通过。'],
  ['This result has not been tested.', '这个结果尚未经过测试。'],
  ['This work also changed files those checks rely on: {0}', '这项成果还更改了检查所依赖的文件：{0}'],
  ['Unfinished or out-of-date tasks: {0}', '未完成或已过时的任务：{0}'],
  ['The review of all changes together found problems.', '对全部更改的整体审核发现了问题。'],
  ['Apply to my branch', '应用到我的分支'],
  // Fleet lead undo
  ['Undo Fleet work', '撤销 Fleet 的成果'],
  ['Undo the applied work on your branch {0}?', '要在你的分支 {0} 上撤销已应用的成果吗？'],
  ['A new commit takes this work out. Your other commits stay.', '将用一个新提交移除这项成果。你的其他提交会保留。'],
  ['Later commits also changed these files: {0}', '后续提交也更改了这些文件：{0}'],
  ['{0} and {1} more', '{0}，另有 {1} 个'],
  ['Undo on my branch', '在我的分支上撤销'],
  // Project environment
  ['Project environment', '项目环境'],
  ['Let Fleet start these commands without asking?', '允许 Fleet 无需询问就启动这些命令吗？'],
  ['They run in every new separate copy of this project, also for schedules and tasks from your phone. They can read your files and use the network, but write only in the copy.', '它们会在此项目的每个新独立副本中运行，包括定时任务和手机发起的任务。它们可以读取你的文件并使用网络，但只能在副本中写入。'],
  ['Save', '保存'],
  // Fleet lead pull request
  ['Publish Fleet work', '发布 Fleet 的成果'],
  ['Push to {0} and open a pull request?', '要推送到 {0} 并创建拉取请求吗？'],
  ['Push to {0} and update its pull request?', '要推送到 {0} 并更新其拉取请求吗？'],
  ['This repository is public. Anyone can read what you push, and copies can stay after you delete it.', '此仓库是公开的。任何人都能读取你推送的内容，删除后仍可能留有副本。'],
  ['Everyone with access to this repository can read what you push.', '有权访问此仓库的所有人都能读取你推送的内容。'],
  ['Commits: {0}. Files: {1}. Branch: {2}', '提交：{0} 个。文件：{1} 个。分支：{2}'],
  ['The branch is pushed to your fork {0}.', '该分支将推送到你的复刻仓库 {0}。'],
  ['Your own commits that aren’t on GitHub yet go along: {0}', '你自己尚未推送的提交也会一并推送：{0} 个'],
  ['These files may hold keys or passwords: {0}', '这些文件可能包含密钥或密码：{0}'],
  ['Push to GitHub', '推送到 GitHub'],
  // File pickers
  ['Choose an Orbit workspace', '选择 Orbit 工作区'],
  ['Choose an Orbit plugin folder', '选择 Orbit 插件文件夹'],
  ['Choose a chat export', '选择聊天导出文件'],
  ['Open an Orbit chat backup', '打开 Orbit 聊天备份'],
  ['Open a Claude Code or Codex session', '打开 Claude Code 或 Codex 会话'],
  ['Choose a folder your phone can work in', '选择手机可以使用的文件夹'],
  ['Choose a folder for this task', '为此任务选择文件夹'],
  ['Choose an export destination', '选择导出位置'],
  ['Conversation file', '对话文件'],
  ['Orbit chat backup', 'Orbit 聊天备份'],
  ['Agent session', '代理会话'],
  ['Text', '文本'],
  // Screen question consent
  ['Ask about this window', '询问此窗口'],
  ['Share the window behind Orbit once?', '要分享 Orbit 后面的窗口一次吗？'],
  ['This sends a masked screenshot and short control labels to {0}. No typing or clicking. Only the question and answer are saved in this chat.',
    '将向 {0} 发送一张已遮挡敏感内容的截图和简短的控件标签，不会输入或点击。此聊天只保存问题和回答。'],
  ['Share once', '仅分享一次'],
  // Spelling menu
  ['Cut', '剪切'],
  ['Copy', '复制'],
  ['Paste', '粘贴'],
  ['Select all', '全选'],
  ['Copy link', '复制链接'],
  ['Copy image', '复制图片'],
  ['Save image', '保存图片'],
  ['Orbit could not save this picture.', 'Orbit 无法保存这张图片。'],
  ['Copy text', '复制文字'],
  ['Copy as Markdown', '复制为 Markdown'],
  ['Rewind', '回退'],
  ['Fork chat', '从此处创建对话分支'],
  ['No suggestions', '没有拼写建议'],
  ['Add to dictionary', '添加到词典'],
  // Recovery and save warnings
  ['Reload', '重新加载'],
  ['Close', '关闭'],
  ['1 needs you', '1 个任务需要你'],
  ['{0} need you', '{0} 个任务需要你'],
  ['Wait', '等待'],
  ['Keep working', '继续工作'],
  ['Orbit couldn’t open saved drafts. Copy any new drafts before closing Orbit, then try again.', 'Orbit 无法打开已保存的草稿。请先复制新草稿，再关闭 Orbit 并重试。'],
  [mainProblemMessage, 'Orbit 出现了问题。如果界面显示异常，请重新加载窗口。已保存的聊天不受影响。'],
  [rendererGoneMessage('oom'), '此窗口内存不足，已停止运行。聊天已保存，重新加载即可继续工作。'],
  [rendererGoneMessage(), '此窗口已停止运行。聊天已保存，重新加载即可继续工作。'],
  [rendererUnresponsiveMessage, 'Orbit 暂时没有响应。你可以等待，也可以重新加载窗口。聊天已保存。'],
  [saveErrorMessage({ code: 'ENOSPC' }), '磁盘已满，最近的更改未能保存。请释放一些空间。' + keep],
  [saveErrorMessage({ code: 'EACCES' }), 'Orbit 无法写入其数据文件夹，最近的更改未能保存。请检查该文件夹的权限。' + keep],
  [saveErrorMessage({ code: 'EBUSY' }), '另一个应用（例如备份工具）正在使用 Orbit 的文件，最近的更改未能保存。' + keep],
  [saveErrorMessage(undefined), '最近的更改未能保存。' + keep],
]);

/** Translate one fixed English sentence written by Orbit. Unknown text, such as a provider's name, stays verbatim. */
export function nativeText(english: string, ...args: readonly string[]): string {
  const pattern = language === 'zh-CN' ? chinese.get(english) ?? english : english;
  return pattern.replace(/\{(\d+)\}/g, (placeholder, index: string) => args[Number(index)] ?? placeholder);
}
