import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { defaultData } from '../src/main/history-codec';
import { asChoice, chooseLanguage, interpolate, matchLanguage, message, translatedIssue, translatedWatch } from '../src/ui/locale';
import { providerError } from '../src/main/provider';
import { connectionTestMessage, reachErrorMessage } from '../src/friendly-error';
import { pairingExpired, pairingExpiredNote } from '../src/ui/library';
import { replyWatch } from '../src/continuity-status';
import { WorkActivity } from '../src/ui/work-activity';
import { changesSummary } from '../src/ui/changes-panel';
import { ChangePreview } from '../src/ui/diff';
import { DriveDemoPanel, localizedDemoLabel } from '../src/ui/drive-demo';
import { CodexSignIn } from '../src/ui/codex-sign-in';
import { VoiceNotice } from '../src/ui/voice-input';
import { Palette } from '../src/ui/palette';
import { TaskControls } from '../src/ui/task-controls';
import { commandOptions, helpText } from '../src/ui/composer-menu';
import { builtInCommands } from '../src/composer';
import { TalkButton } from '../src/ui/drive-voice';
import PhotoBatches from '../src/ui/photo-batch-review';
import BrowserPreviewCard from '../src/ui/browser-preview';
import { OllamaSetup } from '../src/ui/ollama-setup';
import * as english from '../src/ui/locales/en';
import chinese from '../src/ui/locales/zh-CN';
import Settings, { localizedConnectionFailure } from '../src/ui/settings';
import { Onboarding, setupProblem } from '../src/ui/onboarding';
import { EmptyChat } from '../src/ui/empty-chat';

import { followUps } from '../src/follow-up';
import { ErrorNote } from '../src/ui/error-note';
import { followUpText, FollowUpChips } from '../src/ui/follow-up-chips';
import { contextLabel } from '../src/ui/utility-panels';
import { chatTime } from '../src/ui/chat-times';
import { chatGroupLabel } from '../src/ui/groups';

const noop = () => {};
afterEach(async () => {
  vi.stubGlobal('localStorage', { setItem: noop });
  await chooseLanguage('en');
  vi.unstubAllGlobals();
});

it('ships a nonempty translation with the same slots for every source string', () => {
  const phrases = [...new Set(Object.values(english))].sort();
  expect(Object.keys(chinese).sort()).toEqual(phrases);
  for (const phrase of phrases) {
    const translation = chinese[phrase];
    expect(translation.trim(), phrase).not.toBe('');
    const slots = (text: string) => (text.match(/\{\d+\}/g) ?? []).sort();
    expect(slots(translation), phrase).toEqual(slots(phrase));
  }
});

it('follows the renderer language with a safe English fallback and honors overrides', () => {
  expect(matchLanguage('system', 'zh-Hans-SG')).toBe('zh-CN');
  expect(matchLanguage('system', 'zh-CN')).toBe('zh-CN');
  expect(matchLanguage('system', 'zh-Hant-TW')).toBe('en');
  expect(matchLanguage('system', 'en-GB')).toBe('en');
  expect(matchLanguage('system', 'fr-CA')).toBe('en');
  expect(matchLanguage('system', undefined)).toBe('en');
  expect(matchLanguage('system', 'nonsense?')).toBe('en');
  expect(matchLanguage('en', 'zh-CN')).toBe('en');
  expect(matchLanguage('zh-CN', 'en-US')).toBe('zh-CN');
  expect(asChoice('not a language')).toBe('system');
});

it('keeps substitution data opaque, even if it looks like a label or another placeholder', () => {
  expect(interpolate('{1} / {0}', ['Close {1}', '{0}<b>'])).toBe('{0}<b> / Close {1}');
});

it('renders actual Settings labels in Chinese without changing stable IDs, names or chat titles', async () => {
  const save = vi.fn();
  vi.stubGlobal('localStorage', { setItem: save });
  await chooseLanguage('zh-CN');
  expect(save).toHaveBeenCalledWith('orbit.interface-language.v1', 'zh-CN');
  expect(message(english.settings)).toBe('设置');
  const data = defaultData();
  const page = renderToStaticMarkup(<Settings data={data} voiceMissing={false} update={noop} close={noop}
    runSetup={noop} unarchive={noop} deleteChat={noop}/>);
  expect(page).toContain('id="interface-language"');
  expect(page).toContain('跟随系统');
  expect(page).toContain('设置分类');
  expect(page).toContain('id="font-interface-font"');
  expect(page).toContain('id="font-code-font"');
  const chat = renderToStaticMarkup(<EmptyChat setPrompt={noop} openChat={noop}
    recent={[{ id: 'one', title: 'Close settings', updated: 1 }]}/>);
  expect(chat).toContain('Close settings');
  expect(chat).toContain('继续上次的对话');
});


it('shows a saved key placeholder in Chinese and keeps the mask as stored', async () => {
  vi.stubGlobal('localStorage', { setItem: noop });
  await chooseLanguage('zh-CN');
  const saved = { id: 'saved', kind: 'custom', name: 'Local server', model: 'demo', url: 'http://127.0.0.1:8000/v1', keyMask: '••••0000' } as const;
  const page = renderToStaticMarkup(<Settings data={{ ...defaultData(), connections: [saved], activeConnection: saved.id }}
    voiceMissing={false} update={noop} close={noop} runSetup={noop} unarchive={noop} deleteChat={noop}/>);
  expect(page).toContain('placeholder="已保存 ••••0000"');
  expect(page).not.toContain('Saved ••••0000');
  await chooseLanguage('en');
  expect(renderToStaticMarkup(<Settings data={{ ...defaultData(), connections: [saved], activeConnection: saved.id }}
    voiceMissing={false} update={noop} close={noop} runSetup={noop} unarchive={noop} deleteChat={noop}/>)).toContain('placeholder="Saved ••••0000"');
});

it('localizes first-run setup while keeping field routing and connection values stable', async () => {
  vi.stubGlobal('localStorage', { setItem: noop });
  await chooseLanguage('zh-CN');
  const html = renderToStaticMarkup(<Onboarding connections={[]} onFinish={noop} onSkip={noop}/>);
  expect(html).toContain('在这台电脑上使用免费模型');
  expect(html).toContain('无需账号或 API 密钥。推荐的模型需下载 2 GB');
  expect(html).toContain('data-route="local"');
  expect(setupProblem({ id: '', kind: 'custom', name: 'Example', model: 'demo', url: '' }, '', [], message))
    .toEqual({ field: 'url', message: '请输入服务器的基础网址。' });
});

it('renders localized suggestions, context disclosures and dates without rewriting custom content', async () => {
  vi.stubGlobal('localStorage', { setItem: noop });
  await chooseLanguage('zh-CN');
  expect(followUpText('What’s an example?')).toBe('能举个例子吗？');
  expect(followUpText('Demo content stays exact')).toBe('Demo content stays exact');
  const html = renderToStaticMarkup(<FollowUpChips questions={['What’s an example?']} draft="" use={noop}/>);
  expect(html).toContain('能举个例子吗？');
  expect(contextLabel(5400, 10000, 54, false)).toContain('较早的消息可能不再发给模型');
  const now = new Date(2026, 10, 18, 9, 5).getTime();
  expect(chatTime(now, now)).toBe('今天 09:05');
  expect(chatGroupLabel('October')).toMatch(/月/);
  expect(chatGroupLabel('2020')).toBe('2020');
});

it('does not re-offer the just-sent Chinese preset and leaves opaque diagnostics alone', async () => {
  vi.stubGlobal('localStorage', { setItem: noop });
  await chooseLanguage('zh-CN');
  const suggestions = followUps({ mode: 'chat' }, [
    { id: 'prompt', role: 'user', text: '能举个例子吗？', status: 'done' },
    { id: 'answer', role: 'assistant', text: 'Here is a short answer.', status: 'done' }
  ], 1, followUpText);
  expect(suggestions.map(followUpText)).toEqual(['还有什么我没考虑到？', '这为什么重要？']);
  const known = renderToStaticMarkup(<ErrorNote error="HTTP 429" name="Demo provider"/>);
  expect(known).toContain('Demo provider 已达到请求上限');
  const opaque = renderToStaticMarkup(<ErrorNote error="A provider diagnostic that must remain exact."/>);
  expect(opaque).toContain('A provider diagnostic that must remain exact.');
});

it('uses navigator.language when following the system without a main-process hook', async () => {
  vi.stubGlobal('localStorage', { setItem: noop });
  vi.stubGlobal('navigator', { language: 'zh-Hans-CN', languages: ['en-US'] });
  await chooseLanguage('system');
  expect(message(english.settings)).toBe('设置');
  vi.stubGlobal('navigator', {});
  await chooseLanguage('system');
  expect(message(english.settings)).toBe('Settings');
});

it('translates real normalized provider errors before showing the chat status', async () => {
  vi.stubGlobal('localStorage', { setItem: noop });
  await chooseLanguage('zh-CN');
  const name = 'demo provider';
  const limited = providerError(name, 429);
  const key = providerError(name, 401);
  const dropped = reachErrorMessage(new Error('Connection reset', { cause: { code: 'ECONNRESET' } }), name)!;
  expect(translatedIssue(limited, name)).toBe('demo provider 已达到请求上限。请等一分钟后再试。');
  expect(translatedIssue(dropped, name)).toBe('与 demo provider 的连接已中断，请重试。');
  expect(translatedIssue(key, 'other model')).toBe(key);
  expect(renderToStaticMarkup(<ErrorNote error={key} name={name}/>)).toContain('demo provider 拒绝了 API 密钥');
  await chooseLanguage('en');
  expect(translatedIssue(limited, name)).toBe(limited);
});

it('translates the fixed update restart errors shown in the toast', async () => {
  vi.stubGlobal('localStorage', { setItem: noop });
  await chooseLanguage('zh-CN');
  expect(translatedIssue('The downloaded update changed. Orbit will check again later.')).toBe('已下载的更新发生了变化。Orbit 稍后会重新检查。');
  expect(translatedIssue('Finish or pause your work before restarting Orbit.')).toBe('重启 Orbit 前请完成或暂停当前工作。');
  expect(translatedIssue('No update is ready.')).toBe('没有可安装的更新。');
  await chooseLanguage('en');
  expect(translatedIssue('No update is ready.')).toBe('No update is ready.');
});

it('localizes the local model check and keeps screenshot sharing disabled until a preview', async () => {
  vi.stubGlobal('localStorage', { setItem: noop });
  await chooseLanguage('zh-CN');
  expect(renderToStaticMarkup(<OllamaSetup onModels={noop}/>)).toContain('正在检查 Ollama…');
  const browser = renderToStaticMarkup(<BrowserPreviewCard thread="demo"
    step={{ id: 'preview', name: 'browser_action', params: { action: 'screenshot', site: 'test.example' }, status: 'pending' }}
    setFeedback={noop} decide={noop}/>);
  expect(browser).toContain('test.example');
  expect(browser).toMatch(/<button[^>]*disabled=""[^>]*>仅分享一次<\/button>/);
  expect(browser).not.toContain('<img');
});

it('keeps real reply countdowns, completion counts, and photo batches readable', async () => {
  vi.stubGlobal('localStorage', { setItem: noop });
  await chooseLanguage('zh-CN');
  const normal = replyWatch({ enabled: true, status: 'streaming', stallSeconds: 20 })!;
  const retry = replyWatch({ enabled: true, status: 'streaming', stallSeconds: 20, retryInSeconds: 5 })!;
  const finished = replyWatch({ enabled: true, status: 'done', stallSeconds: 20, restarts: 1, continuation: 2 })!;
  expect(translatedWatch(normal.detail)).toBe('如果回复在 20 秒内无响应，Orbit 会重启回复。');
  expect(translatedWatch(retry.detail)).toBe('将在 5 秒后重试。');
  expect(translatedWatch(finished.detail)).toBe('自动执行 2 步并重启 1 次后已完成。');
  expect(renderToStaticMarkup(<PhotoBatches progress={{ completed: 80, last: 120, total: 214 }}/>))
    .toContain('正在读取第 81 至 120 张，共 214 张');
  await chooseLanguage('en');
  expect(translatedWatch(normal.detail)).toBe(normal.detail);
});

it('keeps on-PC transcription selected and audio sharing unavailable before review in Chinese', async () => {
  vi.stubGlobal('localStorage', { setItem: noop });
  await chooseLanguage('zh-CN');
  const html = renderToStaticMarkup(<TalkButton
    connection={{ kind: 'openai', id: 'demo', name: 'Demo', model: 'fixture', url: '' }}
    setGoal={noop} setActive={noop}/>);
  expect(html).toContain('<option value="pc" selected="">在这台电脑上</option>');
  expect(html).toContain('按住说话');
  expect(html).not.toContain('发送音频以转成文字');
});

it('localizes real setup output and the code expiry notice without changing targets or validity', async () => {
  vi.stubGlobal('localStorage', { setItem: noop });
  await chooseLanguage('zh-CN');
  const message = connectionTestMessage('HTTP 401', 'Demo service', 'Demo model');
  expect(localizedConnectionFailure(message, 'Demo service', 'Demo model'))
    .toBe('Demo service 拒绝了 API 密钥。请检查「API 密钥」栏，再次测试。');
  const refused = connectionTestMessage('HTTP 403', 'Ollama', 'llama3.2', false);
  expect(localizedConnectionFailure(refused, 'Ollama', 'llama3.2'))
    .toBe('Ollama 拒绝了访问。请确认 Ollama 正在这台电脑上运行并且有模型 llama3.2，再次测试。');
  const wrongModel = connectionTestMessage('model_not_found', 'Demo service', 'Demo model');
  expect(localizedConnectionFailure(wrongModel, 'Demo service', 'Demo model'))
    .toBe('Demo service 没有模型 Demo model。请检查「模型」栏，或从列表中选择。');
  expect(localizedConnectionFailure('Unknown diagnostic text', 'Demo service', '')).toBe('Unknown diagnostic text');
  expect(pairingExpired(false, 1, 100)).toBe(true);
  expect(pairingExpired(true, 1, 100)).toBe(false);
  expect(english.phone_revoke_access).toBe('Revoke phone {0}');
  expect(chinese[english.phone_revoke_access]).toBe('撤销手机 {0} 的访问权限');
  expect(chinese[pairingExpiredNote]).toBe('该配对码已过期。选择「显示配对码」可获取新的配对码。');
});

it('localizes the renderer action history, sign-in and voice labels without rewriting paths', async () => {
  vi.stubGlobal('localStorage', { setItem: noop });
  await chooseLanguage('zh-CN');
  const title = 'Project notes';
  const activity = renderToStaticMarkup(<WorkActivity steps={[
    { id: 'read', name: 'read_file', params: { path: title }, status: 'approved' },
  ]}/>);
  expect(activity).toContain('读取了 Project notes');
  expect(activity).toContain('已完成');
  expect(changesSummary({ repository: true, branch: 'review/demo', files: [] }))
    .toBe('没有未提交的更改，分支：review/demo');
  expect(renderToStaticMarkup(<CodexSignIn/>)).toContain('正在检查 Codex CLI…');
  const voice = renderToStaticMarkup(<VoiceNotice error="no_microphone"/>);
  expect(voice).toContain('Orbit 无法使用麦克风');
  expect(voice).toContain('打开麦克风设置');
  const palette = renderToStaticMarkup(<Palette actions={[]} chats={[]} openChat={noop} close={noop}/>);
  expect(palette).toContain('aria-label="查找对话或操作"');
});

it('translates consent and help without changing approval values or a custom skill', async () => {
  vi.stubGlobal('localStorage', { setItem: noop });
  await chooseLanguage('zh-CN');
  const settings = renderToStaticMarkup(<TaskControls
    thread={{ id: 'test', title: 'Demo', mode: 'plan', updated: 1, messages: [], options: { policy: { run_command: 'deny' } } }}
    close={noop} save={noop} reads/>);
  const inspections = settings.match(/执行只读检查<select[^>]*>(.*?)<\/select>/)?.[1];
  expect(inspections).toContain('<option value="deny" selected="">不允许</option>');
  expect(inspections).not.toContain('value="allow"');
  const browser = settings.match(/在网页上点击和输入<select[^>]*>(.*?)<\/select>/)?.[1];
  expect(browser).toContain('value="ask"');
  expect(browser).not.toContain('value="allow"');
  expect(message(english.approval_private_page, 'test.example')).toContain('不使用已保存登录信息');
  expect(message(english.approval_site_submission, 'test.example')).toContain('可能向网站发送内容');
  expect(message(english.library_share_copy_failure, message(english.library_share_code_noun))).toBe('无法复制分享码，请重试。');
  expect(message(english.phone_copy_code_failed)).toBe('无法复制配对码，请重试。');
  const custom = { name: 'review', description: 'My exact skill description', source: 'workspace' as const, skill: true, body: 'demo' };
  expect(commandOptions([custom])[0]).toMatchObject({ label: '/review', detail: 'My exact skill description', note: '项目技能' });
  expect(commandOptions(builtInCommands)).toContainEqual(expect.objectContaining({ label: '/status', detail: '查看模型和上下文用量' }));
  expect(helpText([custom], true)).toContain('/review  My exact skill description（项目）');
});

it('labels diff lines and offline demo choices without changing files or demo IDs', async () => {
  vi.stubGlobal('localStorage', { setItem: noop });
  await chooseLanguage('zh-CN');
  const diff = renderToStaticMarkup(<ChangePreview changes={[{ path: 'example.txt', before: null, after: 'Exact file content' }]}/>);
  expect(diff).toContain('aria-label="新增行"');
  expect(diff).toContain('（文件不存在）');
  expect(diff).toContain('example.txt');
  expect(diff).toContain('Exact file content');
  const demo = renderToStaticMarkup(<DriveDemoPanel/>);
  expect(demo).toContain('<option value="navigation" selected="">指出计算器中的加号按钮</option>');
  expect(demo).toContain('<option value="refused">试用被禁止的窗口</option>');
  expect(localizedDemoLabel('Calculator')).toBe('计算器');
  expect(localizedDemoLabel('External label remains exact')).toBe('External label remains exact');
});

it('keeps English rewind wording and translates fleet notes, shortcuts and native-window labels in Chinese', async () => {
  const { RewindMenu } = await import('../src/ui/message-actions');
  const { rewindSummary } = await import('../src/rewind');
  const { translatedRewind } = await import('../src/ui/locale');
  const shownSummary = (scope: 'chat' | 'files' | 'both', messages: number, checkpoints: number) => translatedRewind(rewindSummary(scope, messages, checkpoints));
  const { localFleetNote } = await import('../src/ui/fleet-notes');
  const { outsideLink } = await import('../src/main/links');
  const { default: ShortcutsSheet } = await import('../src/ui/shortcuts-sheet');
  const { ApprovalActions } = await import('../src/ui/approval-actions');
  const rewind = () => renderToStaticMarkup(<RewindMenu messages={3} checkpoints={2} rewind={noop}
    blocked="Finish the pending review before rewinding."/>);
  const englishMenu = rewind();
  for (const scope of ['chat', 'files', 'both'] as const) {
    for (const [messages, checkpoints] of [[1, 1], [2, 1], [3, 2]]) expect(shownSummary(scope, messages, checkpoints)).toBe(rewindSummary(scope, messages, checkpoints));
  }
  expect(englishMenu).toContain('title="Finish the pending review before rewinding."');
  expect(localFleetNote('No response for 42 seconds. Retrying with the checkpoint.')).toBe('No response for 42 seconds. Retrying with the checkpoint.');
  expect(localFleetNote(outsideLink('src/far'))).toBe(outsideLink('src/far'));

  vi.stubGlobal('localStorage', { setItem: noop });
  await chooseLanguage('zh-CN');
  const chineseMenu = rewind();
  expect(shownSummary('chat', 1, 0)).toBe('移除这条消息，其文本会放回输入框。');
  expect(shownSummary('files', 2, 1)).toBe('查看并恢复这条消息之后创建的 1 个文件检查点（按从新到旧排列）。');
  expect(translatedRewind('Remove this message. Something else.')).toBe('Remove this message. Something else.');
  expect(shownSummary('both', 3, 2)).toBe('移除这条消息及其后的 2 条消息，这条消息的文本会放回输入框。查看并恢复这条消息之后创建的 2 个文件检查点（按从新到旧排列）。');
  expect(chineseMenu).toContain('请先完成待处理的审核，再回退。');
  expect(localFleetNote('No response for 42 seconds. Retrying with the checkpoint.')).toBe('42 秒内没有响应，正在从检查点重试。');
  expect(localFleetNote('All keys are resting. The next one is free in 7 seconds.')).toContain('7 秒后');
  expect(localFleetNote(outsideLink('src/far'))).toBe('Orbit 遇到一个指向此任务副本之外的链接，已停止处理：src/far');
  expect(localFleetNote('A provider sentence Orbit did not write.')).toBe('A provider sentence Orbit did not write.');
  const sheet = renderToStaticMarkup(<ShortcutsSheet close={noop}/>);
  expect(sheet).toContain('编辑上一条消息');
  expect(sheet).toContain('<kbd>Ctrl+Shift+E</kbd>');
  expect(sheet).not.toContain('Queue a follow-up');
  const actions = renderToStaticMarkup(<ApprovalActions feedback="" setFeedback={noop} confirming={false} setConfirming={noop}
    requiresConfirmation={false} decide={noop}/>);
  expect(actions).toContain('批准');
  expect(actions).not.toMatch(/>(Approve|Reject|Feedback)</);
});

it('translates the three fixed phone notices without altering other diagnostic text', async () => {
  const { ErrorNote } = await import('../src/ui/error-note');
  const notices = [
    ['Phone access is starting.', '正在启动手机连接。'],
    ['Phone access is unavailable.', '目前无法连接手机。'],
    ['Windows could not protect the phone key, so phone access is unavailable.', 'Windows 无法保护手机配对密钥，暂时无法连接手机。'],
  ] as const;
  const show = (text: string) => renderToStaticMarkup(<ErrorNote error={text}/>);
  for (const [english] of notices) expect(show(english)).toContain(english);
  vi.stubGlobal('localStorage', { setItem: noop });
  await chooseLanguage('zh-CN');
  for (const [english, chinese] of notices) {
    expect(show(english)).toContain(chinese);
    expect(show(english)).not.toContain(english);
  }
  expect(show('Phone access is unavailable. Fixture detail remains as written.')).toContain('Fixture detail remains as written.');
});
