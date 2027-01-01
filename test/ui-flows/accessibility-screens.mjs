// Every screen and state the accessibility check opens, each with the real controls.
// `route` picks the app's own sample data (src/main/fixtures.ts). `scene` picks the data in accessibility-host.cjs.
import { button, visible } from './launch.mjs';

const named = (page, role, name) => page.getByRole(role, { name, exact: true });

/** The sidebar folds away in a narrow window. */
export async function sidebar(page) {
  const show = button(page, 'Show sidebar');
  if (await show.count()) await show.click();
}
export async function go(page, name) {
  await sidebar(page);
  await page.locator('.sidebar').getByRole('button', { name, exact: true }).click();
}
/** Opens every closed disclosure on a page, so its contents are checked too. */
const unfold = page => page.evaluate(() => {
  for (const item of document.querySelectorAll('.settings details:not(.fleet-menu), .task-controls details, .messages .chat-usage, .work-activity details, .messages details:not(.message-menu)')) item.open = true;
});
const settings = async page => { await go(page, 'Settings'); await visible(named(page, 'heading', 'Settings')); };
const fleet = async (page, section) => {
  await go(page, 'Task fleet');
  await page.locator(section === 'create' ? '.fleet-heading-actions .primary' : '[data-fleet="' + section + '"]').click();
};
const lead = async page => { await fleet(page, 'lead'); await visible(named(page, 'heading', 'Fleet lead')); await unfold(page); };
const chatAction = async (page, name) => {
  await sidebar(page);
  await page.locator('[aria-label="Chat actions"]').first().click();
  if (name) await page.locator('.thread-actions[open] .flyout').getByRole('button', { name, exact: true }).click();
};
const library = async (page, tab) => {
  await go(page, 'Library');
  await button(page, tab).click();
  await unfold(page);
};
const setup = async (page, route, provider) => {
  await page.locator('[data-route="' + route + '"]').click();
  if (provider) await page.locator('[data-provider]').selectOption(provider);
};
const ask = async page => {
  // The box is there before the chat is, and opening the chat brings its own draft.
  await visible(page.locator('.last-reply'));
  await page.locator('#message-box').fill('What should I bring?');
  await button(page, 'Send message').click();
};
/** One Settings group at the top of the window, with everything in it unfolded. */
/** Drive's own small windows, at the size they have over other apps. */
const overlay = (scene, view) => ({ route: 'empty', scene, open: async page => {
  const zoom = page.viewportSize().width / await page.evaluate(() => innerWidth);
  const [width, height, name] = view === 'pill' ? [400, 36, '.drive-pill'] : [340, 210, '.drive-companion'];
  await page.setViewportSize({ width: width * zoom, height: height * zoom });
  await page.goto('orbit://app/index.html?drive-companion=' + view);
  await visible(page.locator(name));
} });
const group = id => ({ route: 'settings', open: async page => {
  await settings(page);
  await unfold(page);
  await page.locator('#' + id).evaluate(element => element.closest('section').scrollIntoView({ block: 'start', behavior: 'instant' }));
} });

/** Another window, and back after twelve minutes. */
const look = (page, here, later = 0) => page.evaluate(([here, later]) => {
  const now = Date.now;
  Date.now = () => now() + later;
  document.hasFocus = () => here;
  dispatchEvent(new Event(here ? 'focus' : 'blur'));
}, [here, later]);
/** The row may be drawn again just after it appears, which closes it. */
const driveRow = async page => {
  const row = page.locator('.drive-row');
  for (let tries = 0; tries < 20 && !await row.locator('ol').isVisible(); tries++) {
    await row.evaluate(element => { element.open = true; });
    await page.waitForTimeout(100);
  }
  await visible(row.locator('ol'));
};
/** The view of steps is remembered, so an earlier screen may have left every detail open. */
const shortSteps = async page => { await visible(page.getByText('One page still fails')); if (await page.evaluate(() => localStorage.getItem('orbit-step-details') === 'shown')) await page.keyboard.press('Control+o'); await visible(page.locator('.explored:not(.edited)')); };
export const screens = {
  'first setup': { route: 'setup-lm', scene: 'first-run', open: page => visible(page.locator('[data-route="local"]')) },
  'first setup, service': { route: 'setup-lm', scene: 'first-run', open: page => setup(page, 'key') },
  'first setup, plan': { route: 'setup-lm', scene: 'first-run', open: page => setup(page, 'plan') },
  'first setup, Ollama': { route: 'setup-lm', scene: 'first-run', open: page => setup(page, 'local') },
  'first setup, connected': { route: 'setup-lm', open: async page => {
    await setup(page, 'pc', 'lmstudio'); await button(page, 'Test model').click(); await visible(button(page, 'Start chatting'));
  } },
  'first setup, failed test': { route: 'setup-lm', scene: 'setup-error', open: async page => {
    await setup(page, 'pc', 'lmstudio'); await button(page, 'Test model').click(); await visible(page.locator('#onboard-error'));
  } },

  'empty chat': { route: 'empty', open: page => visible(page.locator('#message-box')) },
  'empty chat, nothing saved': { route: 'empty', scene: 'first-run', open: async page => { await visible(page.locator('#message-box')); await sidebar(page); } },
  'profile menu': { route: 'empty', open: async page => { await sidebar(page); await page.locator('.profile-menu summary').click(); await visible(named(page, 'button', 'Museum work')); } },
  'empty task': { route: 'task-empty', open: page => visible(page.locator('.scope-bar, .welcome').first()) },
  'temporary chat': { route: 'temporary', open: page => visible(page.locator('.temporary-banner')) },
  'project page': { route: 'project', open: page => visible(page.locator('.project-page')) },
  'chat with code and a table': { route: 'chat', open: async page => {
    await visible(page.locator('.markdown-table')); await visible(page.locator('.code-block .token.keyword').first()); await visible(page.locator('.katex-display')); await unfold(page);
  } },
  'back at a chat that went on': { route: 'chat', open: async page => { await ask(page); await visible(page.locator('.assistant-row[aria-busy="true"]').first()); await look(page, true); await look(page, false);
    await page.evaluate(() => window.orbit.stop('fixture-chat')); await visible(button(page, 'Send message').first()); await look(page, true, 720_000); await visible(page.locator('.recap')); } },
  'streaming reply': { route: 'chat', open: async page => { await ask(page); await visible(page.locator('.assistant-row[aria-busy="true"] .markdown strong')); } },
  'a step at work': { route: 'chat', scene: 'step', open: async page => { await ask(page); await visible(page.locator('.working-line').getByText('Running npm test')); } },
  'a model that stays quiet': { route: 'chat', scene: 'quiet', open: async page => {
    await ask(page); await visible(page.locator('.working-line'));
    await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 21_000; });
    await visible(page.getByText('No reply for 20 s. Still waiting.'));
  } },
  'the last retry': { route: 'chat', scene: 'retry', open: async page => { await ask(page); await visible(page.locator('.working-line').getByText('attempt 3 of 3')); } },
  'the end of a longer turn': { route: 'chat', scene: 'worked', open: page => visible(page.getByText('Worked for 2m 5s')) },
  'queued follow-up': { route: 'chat', open: async page => {
    await ask(page); await visible(page.locator('.assistant-row[aria-busy="true"] .markdown strong'));
    await page.locator('#message-box').fill('And how long does it take?'); await page.keyboard.press('Enter'); await visible(page.locator('.queue-text'));
  } },
  'a longer queue': { route: 'chat', open: async page => {
    await ask(page); await visible(page.locator('.assistant-row[aria-busy="true"] .markdown strong'));
    for (const text of ['And how long does it take?', 'Which room should I see first when I only have an hour for the whole museum?', 'Is there a cafe?', 'When does it close?', 'Can I bring a bag?']) {
      await page.locator('#message-box').fill(text); await page.keyboard.press('Enter'); await page.waitForFunction(() => document.querySelector('#message-box').value === '');
    }
    await visible(page.locator('.queue-more'));
  } },
  'a message that was not sent': { route: 'chat', scene: 'held', open: page => visible(page.locator('.queue-held')) },
  'work from a phone': { route: 'chat', scene: 'phone-work', open: async page => { await visible(page.locator('.queue-strip p')); await visible(page.locator('.queue-phone')); } },
  'failed reply': { route: 'chat', scene: 'error', open: page => visible(page.locator('.reply-error')) },
  'stopped reply': { route: 'chat', scene: 'stopped', open: page => visible(page.getByText('Visit around low')) },
  'a task stopped inside a step': { route: 'plan-act', scene: 'stopped-task', open: page => visible(page.locator('.reply-stopped').getByRole('button', { name: 'Continue' })) },
  'reply paused by its time budget': { route: 'chat', scene: 'budget', open: page => visible(page.locator('.watch-status')) },
  'reply to unreadable images': { route: 'chat', scene: 'unread-images', open: page => visible(page.locator('.reply-error').getByRole('button', { name: 'Remove images' })) },
  'settings, from a failed reply': { route: 'chat', scene: 'error', open: async page => {
    await visible(page.locator('.reply-error')); await button(page, 'Open Settings').click();
    await page.waitForFunction(() => document.activeElement?.id === 'connection-key');
    // The mark goes after 1.2 s. Keep it for the checks and the picture.
    await page.evaluate(() => { const mark = document.querySelector('#connection-key'); mark.dataset.flash = ''; new MutationObserver(() => { if (!('flash' in mark.dataset)) mark.dataset.flash = ''; }).observe(mark, { attributes: true }); });
  } },
  'failed send': { route: 'chat', scene: 'send-error', open: async page => { await ask(page); await visible(page.getByRole('alert')); } },
  'usage': { route: 'chat-usage', open: async page => {
    await visible(page.locator('.chat-usage')); await unfold(page); await page.locator('.chat-usage').scrollIntoViewIfNeeded();
  } },
  'comparison': { route: 'chat', open: async page => {
    await button(page, 'Try again').last().or(page.locator('.last-reply summary[aria-label="Try again"]')).first().click();
    await page.locator('.flyout').getByText('Compare with another model').click();
    await button(page, 'local-coder').click(); await visible(page.locator('.compare-card').nth(1));
  } },
  'canvas': { route: 'canvas-code', open: async page => { await page.locator('.header-actions').getByRole('button', { name: 'Canvas', exact: true }).click(); await visible(page.locator('.canvas-source .token.tag').first()); } },
  'diagram': { route: 'canvas-diagram', open: async page => { await visible(page.locator('.katex-display')); await button(page, 'Canvas').first().click(); await visible(page.getByText('Drawn offline in a sandbox.', { exact: false })); await page.locator('.canvas-preview [role=status]').waitFor({ state: 'hidden' }); } },
  'going back to a message': { route: 'plan-act', scene: 'rewind', open: async page => { await page.locator('.rewind-menu summary').first().click(); await visible(page.locator('.rewind-menu .flyout')); } },
  'files in a newer commit': { route: 'plan-act', scene: 'rewind', open: async page => { await page.locator('.rewind-menu summary').first().click(); await button(page, 'Undo file changes only').click(); await visible(page.locator('.edit-offer')); } },
  'steps of a task': { route: 'plan-act', scene: 'long-task', open: shortSteps },
  'edited files of a task': { route: 'plan-act', scene: 'long-task', open: async page => { await shortSteps(page); const row = page.locator('.edited'); await row.locator('> summary').click(); for (const file of await row.locator('details > summary').all()) await file.click(); await visible(row.locator('.diff-gap:visible').first()); } },
  'changes of a task': { route: 'plan-act', scene: 'long-task', open: async page => { await shortSteps(page); await page.locator('.work-done button').click(); await visible(page.locator('.work-answers').first()); } },
  'comments on the changes': { route: 'plan-act', scene: 'long-task', open: async page => { await shortSteps(page); await page.locator('.work-done button').click(); await page.locator('.work-answers button', { hasText: 'Comment' }).first().click(); await page.locator('.work-comment textarea').fill('Is this the summer time?'); await button(page, 'Add comment').click(); await page.locator('.diff-line-pick:visible').nth(1).click(); await visible(page.locator('.work-comment')); } },
  'the same error again': { route: 'plan-act', scene: 'same-error', open: page => visible(page.getByText('Stuck: same error 3 times')) },
  'stopped task with changes': { route: 'plan-act', scene: 'long-task-stopped', open: async page => { await visible(page.locator('.work-pill')); } },
  'steps of a task, in detail': { route: 'plan-act', scene: 'long-task', open: async page => { await shortSteps(page); await page.keyboard.press('Control+o'); await page.locator('.explored:not(.edited)').waitFor({ state: 'detached' }); } },
  'message being edited': { route: 'chat', open: async page => { await button(page, 'Edit').first().click(); await visible(page.locator('.edit-message')); } },

  'approval of an edit': { route: 'plan-act', open: page => visible(page.locator('.approval-actions button.secondary')) },
  'approval of a command': { route: 'command', open: page => visible(page.locator('.approval-actions button.secondary')) },
  'approval with a project answer': { route: 'command', scene: 'allowed', open: page => visible(page.locator('.approval-actions button').nth(2)) },
  'task in a read-only folder': { route: 'task-empty', scene: 'read-only', open: page => visible(button(page, 'Read-only')) },
  'offer of auto-edit': { route: 'command', scene: 'edit-offer', open: page => visible(page.locator('.edit-offer')) },
  'approval, second confirmation': { route: 'command', open: async page => {
    await page.locator('.approval-actions button.primary').click(); await visible(page.locator('.risk-confirm'));
  } },
  'approval of an outside tool': { route: 'external', open: page => visible(page.locator('.approval-actions button.secondary')) },
  'blocked command': { route: 'blocked-command', open: page => visible(page.locator('.approval.blocked')) },
  'change review': { route: 'diff', open: page => visible(page.locator('.diff-panel')) },
  'a goal that waits': { route: 'plan-act', scene: 'goal', open: page => visible(page.locator('.goal-row').getByText('Waiting')) },
  'a goal on hold': { route: 'plan-act', scene: 'goal-held', open: page => visible(page.locator('.goal-row').getByText('Paused')) },
  'editing a goal': { route: 'plan-act', scene: 'goal-held', open: async page => { await button(page, 'Edit the goal').click(); await visible(page.locator('.goal-row input')); } },
  'plan ready': { route: 'plan', open: page => visible(page.locator('.plan-card .approval-actions')) },
  'task with to-dos and summary': { route: 'agent-task', open: async page => { await visible(page.locator('.summary-notice')); await unfold(page); } },
  'chat that is nearly full': { route: 'chat', scene: 'nearly-full', open: page => visible(page.getByText('This chat is nearly full')) },
  'chat longer than the loaded context': { route: 'chat', scene: 'small-context', open: async page => { await visible(page.getByText('tokens the server loaded')); await page.locator('.model-chip').click(); await visible(page.getByText('Loaded with 8.2k tokens of context')); } },
  'messages before a summary': { route: 'agent-task', open: async page => { await button(page, 'Show originals').click(); await visible(button(page, 'Hide originals')); } },
  'delegated step': { route: 'delegate', open: async page => { await visible(page.locator('.work-activity').first()); await unfold(page); } },
  'file preview': { route: 'file-preview', open: page => visible(page.locator('.side-panel')) },
  'uncommitted changes': { route: 'checkpoint', open: async page => {
    await page.locator('.changes-panel summary').click(); await button(page, 'field-guide.md').click(); await visible(page.locator('.changes-diff'));
  } },

  'reply with its thinking': { route: 'chat', scene: 'thinking', open: page => visible(page.locator('.thought-text').last()) },
  'model picker': { route: 'empty', open: async page => { await page.locator('.model-chip').click(); await visible(page.getByRole('radio', { name: 'local-coder' }).first()); } },
  'pasted text in the message box': { route: 'plan-act', open: async page => {
    const paste = text => page.locator('#message-box').evaluate((box, text) => {
      box.focus();
      const clipboardData = new DataTransfer(); clipboardData.setData('text/plain', text);
      box.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    }, text);
    await paste('Reef survey notes. '.repeat(53).slice(0, 1003));
    await visible(page.locator('.upload-chip:enabled').getByText('1,003 chars'));
    await page.locator('#message-box').fill(Array.from({ length: 9 }, (_, line) => 'Line ' + (line + 1)).join('\n'));
  } },
  'model picker, with chosen models': { route: 'chat', scene: 'chosen-models', open: async page => { await page.evaluate(() => { const choice = (key, ...models) => localStorage.setItem('orbit-' + key + '-models', JSON.stringify(models)); choice('recent', ['fixture-lm', 'local-coder'], ['fixture-cloud', 'gpt-5-mini']); choice('favorite', ['fixture-cloud', 'gpt-5.4']); }); await page.locator('.model-chip').click(); await visible(page.getByRole('radio', { name: 'gpt-5-mini' })); await visible(page.getByRole('radio', { name: 'gemma-orbit' }).first()); await page.evaluate(() => { localStorage.removeItem('orbit-recent-models'); localStorage.removeItem('orbit-favorite-models'); }); } },
  'commands menu': { route: 'plan-act', open: async page => { await page.locator('#message-box').fill('/'); await visible(page.locator('.composer-option').first()); } },
  'files menu': { route: 'checkpoint', open: async page => { await page.locator('#message-box').fill('@'); await visible(page.locator('.composer-option').first()); } },
  'add menu': { route: 'empty', open: page => button(page, 'Add to message').click() },
  'mode menu': { route: 'empty', open: page => page.locator('.mode-chip').click() },
  'mode menu of a task': { route: 'agent-task', open: page => page.locator('.mode-chip').click() },
  'permission menu': { route: 'agent-task', open: page => page.locator('.access-chip').click() },
  'full access dialog': { route: 'agent-task', open: async page => { await page.locator('.access-chip').click(); await page.keyboard.press('3'); await visible(page.getByRole('alertdialog')); } },
  'share menu': { route: 'chat', open: page => page.locator('.share-menu summary').click() },
  'retry menu': { route: 'chat', open: page => page.locator('.last-reply summary[aria-label="Try again"]').click() },
  'reply menu': { route: 'chat', open: page => page.locator('.last-reply summary[aria-label="More reply actions"]').click() },
  'chat menu': { route: 'chat', open: page => chatAction(page) },
  'chat menu, right click': { route: 'chat', open: async page => { await sidebar(page); await page.locator('.chat-history-title').first().click({ button: 'right' }); await visible(page.locator('.thread-actions[open] .flyout')); } },
  'sidebar': { route: 'chat', open: async page => { await sidebar(page); await visible(page.locator('.sidebar')); } },

  'search': { route: 'chat', open: async page => { await visible(page.locator('#message-box')); await page.keyboard.press('Control+k'); await page.locator('.palette input').fill('o'); await visible(page.locator('.palette [role="option"]').first()); } },
  'search, nothing found': { route: 'chat', open: async page => { await visible(page.locator('#message-box')); await page.keyboard.press('Control+k'); await page.locator('.palette input').fill('zzzz'); await visible(page.locator('.palette-empty')); } },
  'rename dialog': { route: 'chat', open: page => chatAction(page, 'Rename') },
  'deleted chat': { route: 'chat', open: async page => { await chatAction(page, 'Delete'); await visible(page.locator('.toast button')); } },
  'tooltip': { route: 'chat', open: async page => { await page.locator('.tooltip').waitFor({ state: 'attached' }); await button(page, 'Temporary chat').hover(); await visible(page.locator('.tooltip')); } },
  'find in chat': { route: 'chat', open: async page => { await visible(page.locator('#message-box')); await page.keyboard.press('Control+f'); await page.locator('#find-words').fill('the'); await visible(page.locator('.find-count').filter({ hasText: /\d/ })); } },
  'new project dialog': { route: 'chat', open: async page => { await go(page, 'New project'); await visible(page.getByRole('dialog').locator('[data-swatch]').first()); } },
  'memory dialog': { route: 'chat', open: async page => { await page.locator('.last-reply summary[aria-label="More reply actions"]').click(); await button(page, 'Remember this').click(); } },
  'save dialog': { route: 'chat', open: async page => { await page.locator('.code-block').getByRole('button', { name: /^Save/ }).first().click(); await visible(page.getByRole('dialog')); } },
  'shortcuts': { route: 'empty', open: async page => { await visible(page.locator('#message-box')); await page.keyboard.press('Control+/'); await visible(page.locator('.shortcuts-sheet')); } },
  'what’s new': { route: 'settings', open: async page => { await settings(page); await page.locator('.whats-new-reopen').click(); await visible(page.locator('.whats-new')); } },
  'task controls': { route: 'delegate', open: async page => { await button(page, 'Task controls').click(); await visible(page.locator('.task-controls select').first()); await unfold(page); } },

  'what Drive did': { route: 'command', scene: 'drive-log', open: driveRow },
  'what Drive did, one step': { route: 'command', scene: 'drive-log', open: async page => {
    await driveRow(page);
    await button(page, 'Look at each step').click();
    await page.keyboard.press('ArrowRight');
    await visible(page.getByText('Step 2 of 5'));
  } },
  'Drive pill, working': overlay('drive-running', 'pill'),
  'Drive pill, paused': overlay('drive-paused', 'pill'),
  'Drive steps, working': overlay('drive-running', '1'),
  'Drive steps, paused': overlay('drive-paused', '1'),
  'Drive steps, a page with instructions': overlay('drive-instructed', '1'),
  'Drive steps, asking': overlay('drive-confirm', '1'),
  'word from another chat': { route: 'chat', scene: 'called', open: page => visible(page.locator('.called')) },
  'settings, general': group('settings-general'),
  'settings, connection': group('settings-connection'),
  'settings, Drive': { ...group('drive-title'), scene: 'allowed' },
  'settings, Drive turned on': { route: 'settings', scene: 'allowed', open: async page => {
    await group('drive-title').open(page);
    await page.getByRole('switch', { name: 'Enable Drive until I leave Settings' }).click();
    await page.locator('select:has(option[value="semantic"])').selectOption('drive');
    await visible(page.getByRole('checkbox', { name: 'Stop when I say' }));
  } },
  'settings, approvals': { ...group('settings-approvals'), scene: 'allowed' },
  'settings, Full autonomy': group('settings-autonomy'),
  'settings, keep work going': group('settings-continuity'),
  'settings, appearance': group('settings-appearance'),
  'settings, about': group('settings-about'),
  'settings, personal': group('settings-profile'),
  'settings, memory': group('settings-memory'),
  'settings, profiles': group('settings-profiles'),
  'settings, from the profile menu': { route: 'empty', open: async page => { await sidebar(page); await page.locator('.profile-menu summary').click();
    await button(page, 'Manage profiles').click(); await page.locator('#settings-profiles:focus').waitFor();
    await page.waitForTimeout(300); await page.locator('#settings-profiles:focus').waitFor({ timeout: 1000 }); } },
  'settings, archived chats': group('settings-archive'),
  'Full autonomy warning': { route: 'settings', open: async page => {
    await settings(page); await page.locator('[aria-labelledby="settings-autonomy"] input').click(); await visible(page.getByRole('alertdialog'));
  } },

  'library, prompts': { route: 'library', open: page => library(page, 'Saved prompts') },
  'library, personas': { route: 'library', open: page => library(page, 'Assistants') },
  'library, plugins': { route: 'library', open: async page => { await library(page, 'Plugins'); await visible(page.locator('.plugin-card').first()); } },
  'library, backups': { route: 'library', open: page => library(page, 'Chat backups') },

  'phone': { route: 'phone', open: async page => { await go(page, 'Phone'); await visible(page.getByText('No phones are paired.')); await unfold(page); } },
  'phone, pairing code': { route: 'phone', open: async page => { await go(page, 'Phone'); await button(page, 'Show pairing code').click(); await visible(page.locator('.phone-qr')); } },
  'phone, paired': { route: 'phone', scene: 'phone-paired', open: async page => { await go(page, 'Phone'); await visible(page.getByText('Museum phone')); } },
  'phone, chats to sync': { route: 'phone', scene: 'phone-paired', open: async page => { await go(page, 'Phone'); const walk = page.getByRole('checkbox', { name: 'Walk 1', exact: true });
    await walk.scrollIntoViewIfNeeded(); await walk.click(); await visible(page.getByText('Sync at most 50 chats.')); } },

  'fleet tasks': { route: 'fleet', scene: 'fleet', open: async page => { await fleet(page, 'tasks'); await visible(page.locator('.fleet-task').first()); await unfold(page); } },
  'fleet, a task opened': { route: 'fleet', scene: 'fleet', open: async page => { await page.evaluate(() => localStorage.removeItem('orbit-fleet-opened')); await page.reload(); await fleet(page, 'tasks'); await button(page, 'Review Correct the ferry times').click(); await visible(page.getByText('src/ferries.ts')); await unfold(page); } },
  'fleet, task menu': { route: 'fleet', scene: 'fleet', open: async page => { await fleet(page, 'tasks'); await page.locator('.fleet-menu summary').first().click(); await visible(page.locator('.fleet-menu .flyout').first()); } },
  'fleet, no tasks': { route: 'fleet', scene: 'fleet-empty', open: page => fleet(page, 'tasks') },
  'fleet schedules': { route: 'fleet', scene: 'fleet', open: async page => { await fleet(page, 'schedules'); await unfold(page); } },
  'settings, Fleet keys': { route: 'fleet', scene: 'fleet', open: async page => { await group('settings-keys').open(page); await visible(page.locator('.fleet-keys').first()); } },
  'settings, MCP servers': { route: 'fleet', scene: 'fleet', open: async page => { await group('settings-mcp').open(page); await visible(page.locator('.tool-rule').first()); } },
  'fleet, new task': { route: 'fleet', scene: 'fleet', open: async page => { await fleet(page, 'create'); await unfold(page); } },
  'fleet, new agent task': { route: 'fleet', scene: 'fleet', open: async page => {
    await fleet(page, 'create'); await page.locator('select:has(option[value="agent:gemini"])').selectOption('agent:gemini'); await visible(page.getByText('gemini --acp')); await unfold(page);
  } },
  'fleet, project environment': { route: 'fleet', scene: 'fleet', open: async page => {
    await fleet(page, 'create'); await button(page, 'Choose folder').click(); await page.getByLabel('Work in a separate copy').check(); await unfold(page);
    await page.getByLabel('Variables, one NAME=value per line').fill('no value'); await button(page, 'Save for this project').click(); await visible(page.getByText('Write each variable once, as NAME=value.'));
  } },
  'fleet, a copy put away': { route: 'fleet', scene: 'fleet-prepared', open: async page => { await fleet(page, 'tasks'); const row = button(page, 'Restore copy of Sort the photo captions'); await visible(row); await row.scrollIntoViewIfNeeded(); } },
  'fleet, prepared copies': { route: 'fleet', scene: 'fleet-prepared', open: async page => { await fleet(page, 'tasks'); await visible(page.getByText('Ended with code 1')); await unfold(page); } },
  'fleet, server folder': { route: 'fleet', scene: 'fleet', open: async page => {
    await fleet(page, 'create'); await button(page, 'Use a folder on a server').click();
    await page.getByLabel('Server, as you type it after ssh').fill('devbox'); await page.getByLabel('Project folder on the server').fill('~/tides');
    await button(page, 'Connect').click(); await visible(page.getByText('devbox:/home/me/tides'));
    await page.getByLabel('Model', { exact: true }).fill('gpt-5-mini'); await visible(page.getByText('There is no sandbox there.')); await unfold(page);
  } },
  'fleet, server refused': { route: 'fleet', scene: 'fleet', open: async page => {
    await fleet(page, 'create'); await button(page, 'Use a folder on a server').click();
    await page.getByLabel('Server, as you type it after ssh').fill('nowhere'); await page.getByLabel('Project folder on the server').fill('~/tides');
    await button(page, 'Connect').click(); await visible(page.getByText('Your PC can’t find nowhere'));
  } },
  'fleet, server asks': { route: 'fleet', scene: 'fleet-server', open: async page => { await fleet(page, 'tasks'); await visible(page.getByText('Run a command on devbox')); await unfold(page); } },
  'fleet, agent asks': { route: 'fleet', scene: 'fleet-agent', open: async page => { await fleet(page, 'tasks'); await visible(page.getByText('Gemini CLI wants to run a command')); await unfold(page); } },
  'fleet, pull requests': { route: 'fleet', scene: 'pulls', open: async page => {
    await fleet(page, 'pulls'); await button(page, 'Show open pull requests').click(); await visible(page.locator('.github-list').getByText('#14 Add tide times to the map')); await page.locator('.github-work details').evaluate(item => { item.open = true; });
  } },
  'fleet, pull requests, fix a check': { route: 'fleet', scene: 'pulls', open: async page => {
    await fleet(page, 'pulls'); await button(page, 'Show open pull requests').click(); const row = page.locator('.github-list > li').filter({ hasText: '#16' }); await row.locator('summary').click(); await row.getByLabel('Model', { exact: true }).fill('coder'); await row.scrollIntoViewIfNeeded();
  } },
  'fleet, pull requests, review a fix': { route: 'fleet', scene: 'pull-fix', open: async page => {
    await fleet(page, 'pulls'); await button(page, 'Review changes').click(); await visible(page.getByText('src/captions.ts').first()); await page.locator('.github-review details').evaluate(item => { item.open = true; });
  } },
  'fleet, pull requests, a list': { route: 'fleet', scene: 'pulls', open: async page => {
    await fleet(page, 'pulls'); await button(page, 'Show open pull requests').click(); await page.locator('.github-order summary').click();
    await button(page, 'Add #14 to the list').click(); await button(page, 'Add #12 to the list').click(); await page.getByLabel('Let a model fix failed checks and conflicts').check();
  } },
  'fleet, pull requests, a merge to allow': { route: 'fleet', scene: 'pull-ask', open: async page => { await fleet(page, 'pulls'); await visible(page.getByText('Waiting for you to allow the merge')); } },
  'plan a goal': { route: 'fleet', open: async page => { await fleet(page, 'plan'); await unfold(page); } },
  'plan a goal, six at once': { route: 'fleet', scene: 'fleet-roomy', open: async page => {
    await fleet(page, 'plan'); await page.locator('#plan-goal').fill('Organize the museum guide'); await button(page, 'Choose folder').click();
    await button(page, 'Draft plan').click();
    for (let task = 4; task <= 6; task++) await button(page, 'Add task').click();
    for (let task = 3; task < 6; task++) {
      await page.getByLabel('Task name', { exact: true }).nth(task).fill('Room ' + (task + 1)); await page.getByLabel('Path in project', { exact: true }).nth(task).fill('rooms/' + (task + 1));
    }
    await page.getByLabel('Tasks at once').fill('6');
    await page.getByText('More workers cost more and conflict more.').scrollIntoViewIfNeeded();
  } },
  'plan a goal, preview': { route: 'fleet', open: async page => {
    await fleet(page, 'plan'); await page.locator('#plan-goal').fill('Organize the museum guide'); await button(page, 'Choose folder').click();
    await button(page, 'Draft plan').click(); await button(page, 'Preview plan').click(); await visible(named(page, 'heading', 'Plan preview')); await unfold(page);
  } },
  'fleet lead, start': { route: 'fleet', scene: 'lead-start', open: lead },
  'fleet lead, models': { route: 'fleet', scene: 'lead-start', open: async page => {
    await lead(page); await button(page, 'Add a model').click(); await button(page, 'Add a model').click(); await page.locator('.fleet-lead-workers input').first().fill('unlisted-model');
  } },
  'fleet lead, plan review': { route: 'fleet', scene: 'lead-plan', open: lead },
  'fleet lead, running': { route: 'fleet', scene: 'lead-running', open: lead },
  'fleet lead, choosing a version': { route: 'fleet', scene: 'lead-race', open: async page => { await lead(page); await visible(page.locator('.fleet-lead-choice')); await unfold(page); } },
  'fleet lead, interrupted': { route: 'fleet', scene: 'lead-interrupted', open: lead },
  'fleet lead, finished': { route: 'fleet', scene: 'lead-finished', open: lead },
  'fleet lead, problems in the whole result': { route: 'fleet', scene: 'lead-whole', open: async page => { await lead(page); await visible(page.getByText('The export notes do not name the new column.')); } },
  'fleet lead, review of changes': { route: 'fleet', scene: 'lead-finished', open: async page => {
    await lead(page); await button(page, 'Review changes').click(); await page.getByRole('button', { name: /^Comment: / }).first().click(); await visible(page.locator('.fleet-lead-comment textarea'));
  } },
  'fleet lead, goal from an issue': { route: 'fleet', scene: 'lead-start', open: async page => {
    await lead(page); await button(page, 'Choose folder').click(); await button(page, 'Start from a GitHub issue…').click();
    await page.getByLabel('Open issues in museum/receipts').selectOption('12'); await visible(page.getByText('Only the first part of the issue fits.'));
  } },
  'fleet lead, preparing a pull request': { route: 'fleet', scene: 'lead-finished', open: async page => { await lead(page); await button(page, 'Prepare a pull request…').click(); await visible(page.getByText('Try a setting')); } },
  'fleet lead, published': { route: 'fleet', scene: 'lead-published', open: async page => { await lead(page); await visible(button(page, 'Open pull request #7')); } },
  'fleet lead, goal for two projects': { route: 'fleet', scene: 'lead-start', open: async page => {
    await lead(page);
    await button(page, 'Choose folder').click();
    await page.getByText('More projects for this goal').click();
    await button(page, 'Add a project…').click();
    await visible(page.getByLabel('What kiosk does for this goal (optional)'));
  } },
  'fleet lead, projects of a goal': { route: 'fleet', scene: 'lead-projects', open: async page => {
    await lead(page);
    await visible(page.getByLabel('Spending cap for all projects (US$)').last());
  } },
  'fleet lead, plan in a second project': { route: 'fleet', scene: 'lead-projects-plan', open: lead },
  'fleet lead, applied': { route: 'fleet', scene: 'lead-applied', open: lead },
  'fleet lead, undoing applied work': { route: 'fleet', scene: 'lead-applied', open: async page => { await lead(page); await button(page, 'Undo').click(); await visible(page.getByText('docs/notes.md')); } },
  'fleet lead, clearing a run': { route: 'fleet', scene: 'lead-finished', open: async page => { await lead(page); await button(page, 'Clear and plan another').click(); await visible(page.locator('.fleet-lead [role="group"]')); } },

  'saved chats not read': { route: 'empty', scene: 'history-notice', open: page => visible(page.locator('.history-notice')) },
  'could not start': { route: 'empty', scene: 'load-error', open: page => visible(button(page, 'Try again')) },
};
