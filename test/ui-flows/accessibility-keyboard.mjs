// What axe can't see: reaching every control with the keyboard, a visible focus, focus after a dialog, and announcements.
// Everything here uses keys only, never a click.
import assert from 'node:assert/strict';
import { button, visible } from './launch.mjs';

const small = { name: '200%', width: 800, height: 600, zoom: 2 };
const focused = page => page.evaluate(() => {
  const item = document.activeElement;
  return item.getAttribute('aria-label') || item.textContent.trim().slice(0, 60) || item.id || item.tagName;
});
const holds = locator => locator.evaluate(element => element === document.activeElement).catch(() => false);
/** Presses Tab until this control has focus, as a person would. */
async function tabTo(page, target, key = 'Tab') {
  await visible(target);
  for (let step = 0; step < 150; step++) {
    if (await holds(target)) return;
    await page.keyboard.press(key);
  }
  assert.fail('Tab never reached ' + target);
}
async function press(page, target, key = 'Enter') { await tabTo(page, target); await page.keyboard.press(key); }
async function until(check, message) {
  for (let attempt = 0; attempt < 200; attempt++) { if (await check()) return; await new Promise(done => setTimeout(done, 25)); }
  assert.fail(typeof message === 'function' ? await message() : message);
}

/** Goes once around the page with Tab. Every control must get focus, show it and not sit under something else. */
async function walk(page, where) {
  await page.evaluate(() => {
    document.activeElement?.blur();
    getSelection().removeAllRanges();
    const reach = [...document.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex]')].filter(item => item.tabIndex >= 0 && !item.disabled
      && !item.closest('[inert]') && item.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && item.getClientRects().length);
    window.walk = { left: new Set(reach), seen: new Set(), problems: [] };
  });
  for (let step = 0; step < 400; step++) {
    await page.keyboard.press('Tab');
    const done = await page.evaluate(() => {
      const { left, seen, problems } = window.walk, item = document.activeElement;
      // Between the last control and the first, focus is on the page itself for one press.
      if (item === document.body) return false;
      if (seen.has(item)) return true;
      seen.add(item); left.delete(item);
      const name = item.outerHTML.slice(0, 160);
      // The message box and a few fields draw the ring on the frame around them.
      const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().match(/\w\w/g).map(part => parseInt(part, 16)).join(', ');
      const ring = element => { const style = getComputedStyle(element); return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2 || style.boxShadow.includes(accent); };
      if (!ring(item) && !(item.parentElement && ring(item.parentElement)) && !ring(item.closest('.composer') ?? item)) problems.push('No visible focus on ' + name);
      const box = item.getBoundingClientRect(), inside = [box.top + 2, (box.top + box.bottom) / 2, box.bottom - 2].flatMap(y => [box.left + 2, (box.left + box.right) / 2, box.right - 2].map(x => [x, y]));
      const shown = inside.some(([x, y]) => { const top = document.elementFromPoint(x, y); return top && (item.contains(top) || top.contains(item) && top.tagName === 'LABEL'); });
      if (!shown) problems.push('Focus is out of sight or covered on ' + name);
      return false;
    });
    if (done) break;
  }
  const { missed, problems } = await page.evaluate(() => ({ missed: [...window.walk.left].filter(item => item.isConnected).map(item => 'Tab never reaches ' + item.outerHTML.slice(0, 160)), problems: window.walk.problems }));
  return [...missed, ...problems].map(text => where + ': ' + text);
}
async function everyControlIsReachable(client, page, show) {
  const problems = [];
  for (const name of ['first setup', 'first setup, service', 'empty chat', 'chat with code and a table', 'approval of a command', 'usage', 'settings, general', 'library, prompts', 'phone, paired',
    'fleet tasks', 'plan a goal', 'fleet lead, models', 'fleet lead, plan review', 'fleet lead, finished']) {
    for (const view of [undefined, small]) {
      await show(name, view);
      problems.push(...await walk(page, name + (view ? ' (200%)' : '')));
    }
  }
  assert.deepEqual(problems, []);
}

/**
 * Opens each dialog from its own button, stays inside it, closes it with Escape and lands on that button again.
 * What’s new is the one that ends in the message box: closing it leaves Settings for the chat.
 */
async function dialogsKeepAndReturnFocus(client, page, show) {
  const dialog = page.locator('[aria-modal="true"]');
  const more = page.locator('.last-reply summary[aria-label="More reply actions"]');
  const actions = page.locator('[aria-label="Chat actions"]').first();
  const item = name => page.locator('details[open] .flyout').getByRole('button', { name, exact: true });
  const problems = [];
  for (const [name, screen, opener, choice] of [
    ['search', 'sidebar', page.locator('.sidebar-top button').nth(2)],
    ['new project', 'sidebar', button(page, 'New project')],
    ['rename', 'sidebar', actions, 'Rename'],
    ['remember this', 'chat with code and a table', more, 'Remember this'],
    ['save a file', 'chat with code and a table', page.locator('.code-block').getByRole('button', { name: /^Save/ }).first()],
    ['task controls', 'chat with code and a table', button(page, 'Task controls')],
    ['what’s new', 'settings, about', page.locator('.whats-new-reopen')],
    ['Full autonomy', 'settings, general', page.locator('[aria-labelledby="settings-autonomy"] input')],
  ]) {
    await show(screen);
    await press(page, opener, name === 'Full autonomy' ? 'Space' : 'Enter');
    if (choice) await press(page, item(choice));
    await visible(dialog);
    const inside = () => dialog.evaluate(element => element.contains(document.activeElement));
    try {
      await until(inside, async () => 'focus stayed outside, on ' + await focused(page));
      for (const key of [...Array(12).fill('Tab'), ...Array(12).fill('Shift+Tab')]) { await page.keyboard.press(key); assert.ok(await inside(), key + ' left the dialog for ' + await focused(page)); }
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      await until(() => holds(name === 'what’s new' ? page.locator('#message-box') : opener), async () => 'focus did not go back, but to ' + await focused(page));
    } catch (error) { problems.push(name + ': ' + error.message.split('\n')[0]); }
  }
  assert.deepEqual(problems, []);
}

async function setUpAndChatWithKeysOnly(client, page, show) {
  await show('first setup');
  await press(page, page.locator('[data-route="pc"]'));
  await tabTo(page, page.locator('[data-provider]'));
  await page.keyboard.type('LM');
  await visible(page.locator('select').nth(1));
  await press(page, page.locator('[data-test]:enabled'));
  await visible(button(page, 'Start chatting'));

  await show('chat with code and a table');
  const box = page.locator('#message-box');
  await tabTo(page, box);
  await page.keyboard.type('What should I bring?');
  await page.keyboard.press('Enter');
  await visible(page.locator('.assistant-row[aria-busy="true"] .markdown strong'));
  await press(page, button(page, 'Stop'));
  await visible(page.getByText('Bring a notebook and a tide table.'));
  await until(async () => await focused(page) !== 'BODY', 'Focus was lost when the reply ended');

  // The model picker and the menus beside the message box.
  await press(page, page.locator('.model-chip'));
  await page.keyboard.press('ArrowDown');
  await until(() => page.evaluate(() => Boolean(document.activeElement.closest('.model-groups'))), 'ArrowDown did not enter the model list');
  await page.keyboard.press('Escape');
  assert.ok(await holds(page.locator('.model-chip')), 'Escape did not go back to the model button');
  for (const [opener, menu] of [[button(page, 'Add to message'), '.add-menu'], [page.locator('.mode-chip'), '.mode-menu']]) {
    await press(page, opener);
    await page.keyboard.press('ArrowDown');
    await until(() => page.evaluate(menu => Boolean(document.activeElement.closest(menu + ' .flyout')), menu), 'ArrowDown did not enter ' + menu);
    await page.keyboard.press('Escape');
    assert.ok(await holds(opener), 'Escape did not go back to the button of ' + menu);
  }
  await show('approval of a command');
  // A key that comes with the card itself doesn't answer it.
  await page.waitForTimeout(550);
  await press(page, page.locator('.approval-actions button.primary'));
  await visible(page.locator('.risk-confirm'));
}

async function fleetWithKeysOnly(client, page, show) {
  await show('fleet tasks');
  const nav = page.locator('.fleet-nav');
  await tabTo(page, nav.locator('[data-fleet="tasks"]'));
  for (const section of ['lead', 'plan']) {
    await page.keyboard.press('ArrowRight');
    assert.ok(await holds(nav.locator('[data-fleet="' + section + '"]')), 'ArrowRight did not reach ' + section);
  }
  await page.keyboard.press('Enter');
  await tabTo(page, page.locator('#plan-goal'));
  await page.keyboard.type('Organize the museum guide');
  for (const name of ['Choose folder', 'Draft plan', 'Preview plan']) await press(page, button(page, name));
  await visible(page.getByRole('heading', { name: 'Plan preview' }));

  await show('fleet lead, finished');
  await press(page, button(page, 'Review changes'));
  await press(page, page.getByRole('button', { name: /^Comment: / }).first());
  await until(() => holds(page.locator('.fleet-lead-comment textarea')), 'The comment box did not get focus');
}

/** The task list on its own keys: move, look, approve, review, stop and remove. */
async function taskListKeys(client, page, show) {
  await show('fleet tasks');
  await page.evaluate(() => { localStorage.removeItem('orbit-fleet-opened'); document.activeElement?.blur(); });
  await show('fleet tasks');
  const title = name => page.locator('.fleet-open', { hasText: name }), key = name => page.keyboard.press(name);
  const at = name => until(() => holds(title(name)), 'The keys did not reach ' + name);
  const answers = () => client.evaluate(({ app }) => app.flowProbe.taskAnswers());
  await page.evaluate(() => document.activeElement?.blur());
  await key('j'); await at('Rename the export');
  await key('k'); await at('Rename the export');
  await key('j'); await at('Update the field guide');
  await page.waitForTimeout(600);
  await key('a');
  await until(async () => (await answers()).includes('fleetDecide fx-approve approval-1 true'), 'A did not approve');
  await key('j'); await at('Correct the ferry times');
  await key('Space'); await visible(page.getByText('src/ferries.ts'));
  await key('Space'); await page.getByText('src/ferries.ts').waitFor({ state: 'detached' });
  assert.ok(await page.locator('.fleet-group.ready', { hasText: 'Correct the ferry times' }).count(), 'A look with Space counted as a review');
  await key('r'); await visible(page.getByText('src/ferries.ts'));
  await key('j'); await at('Audit billing retries');
  await key('Control+x');
  await visible(page.getByText('Audit billing retries was stopped. Press Ctrl+X again to remove it.'));
  await key('Control+x');
  await until(async () => (await answers()).includes('fleetControl fx-task-1 remove'), 'A second Ctrl+X did not remove');
  assert.equal((await answers()).filter(item => item.startsWith('fleetControl')).join(), 'fleetControl fx-task-1 stop,fleetControl fx-task-1 remove');
  // Letters typed into an answer stay letters.
  await page.locator('#fleet-question-fx-ask').focus();
  await page.keyboard.type('jar');
  assert.equal(await page.locator('#fleet-question-fx-ask').inputValue(), 'jar');
}

/** Listens the way a screen reader does: the nearest live region decides, and a hidden one says nothing. */
const listen = page => page.evaluate(() => {
  const live = '[role="status"], [role="alert"], [role="log"], [aria-live="polite"], [aria-live="assertive"]';
  window.heard = [];
  const say = (region, text) => { if (region && text.trim() && !region.closest('[aria-hidden="true"], [inert]')) window.heard.push(text.replace(/\s+/g, ' ').trim()); };
  new MutationObserver(records => {
    const regions = new Set();
    for (const { target, addedNodes, type } of records) {
      const region = (target.nodeType === 1 ? target : target.parentElement)?.closest(live);
      if (region && !region.matches('[role="log"]')) regions.add(region);
      if (type === 'childList') for (const node of addedNodes) if (node.nodeType === 1) for (const alert of [node, ...node.querySelectorAll('*')]) if (alert.matches('[role="alert"], [role="status"]')) regions.add(alert);
    }
    for (const region of regions) if (region.isConnected) say(region, region.getAttribute('aria-label') ?? region.textContent);
  }).observe(document.body, { subtree: true, childList: true, characterData: true });
});
async function changesAreAnnouncedOnce(client, page, show) {
  const problems = [];
  for (const [name, screen, act, expected] of [
    ['copying a reply', 'chat with code and a table', () => press(page, page.locator('.last-reply').getByRole('button', { name: 'Copy reply' })), 'Copied'],
    ['copying code', 'chat with code and a table', () => press(page, page.locator('.code-block').getByRole('button', { name: /^Copy/ }).first()), 'Copied'],
    ['a message that was not sent', 'failed send', async () => { await tabTo(page, page.locator('#message-box')); await page.keyboard.press('Control+a'); await page.keyboard.type('Again?'); await page.keyboard.press('Enter'); }, 'could not save the reply'],
    ['saving something to remember', 'memory dialog', () => press(page, page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true })), 'Saved to memory'],
    ['a search without results', 'search', async () => { await page.keyboard.type('zzzz'); }, 'zzz'],
    ['a failed setup test', 'first setup, failed test', () => press(page, page.locator('[data-test]:enabled')), 'Could not reach LM Studio'],
    ['a finished reply', 'streaming reply', () => client.evaluate(({ app }) => app.flowProbe.finishReply())],
    ['a failed reply', 'streaming reply', () => client.evaluate(({ app }) => app.flowProbe.failReply()), 'turned down the API key. Check it in Settings'],
    ['a finished Fleet task', 'fleet tasks', () => client.evaluate(({ app }) => app.flowProbe.finishTask()), 'Audit billing retries'],
  ]) {
    await show(screen);
    await listen(page);
    await act();
    await until(() => page.evaluate(expected => !expected || window.heard.some(text => text.includes(expected)), expected), () => name + ' was not announced');
    await page.waitForTimeout(500);
    const heard = await page.evaluate(() => window.heard);
    if (expected && !heard.some(text => text.includes(expected))) problems.push(name + ' was not announced. Heard: ' + JSON.stringify(heard));
    const twice = heard.filter((text, index) => heard.indexOf(text) !== index);
    if (twice.length) problems.push(name + ' was announced more than once: ' + JSON.stringify(twice));
  }
  assert.deepEqual(problems, []);
}

/** Opening a step at the end of the chat leaves it in place, and the way back to the newest message appears. */
async function openingAStepKeepsItsPlace(_client, page, show) {
  await show('steps of a task');
  const step = page.locator('.explored.edited > summary'), pane = page.locator('.thread');
  const top = () => step.evaluate(item => item.getBoundingClientRect().top);
  await tabTo(page, step);
  // Close to the end, where the chat still follows new replies.
  await pane.evaluate(item => { item.scrollTop = item.scrollHeight; });
  await page.waitForTimeout(300);
  const before = await top();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(700);
  assert.ok(await step.evaluate(item => item.parentElement.open), 'The step opened');
  assert.ok(Math.abs(await top() - before) < 2, 'The step stayed where it was: ' + before + ' and ' + await top());
}

/** The cost line opens its details on focus and closes them with Escape. The details stay inside the window. */
async function replyCostOpensOnFocus(_client, page, show) {
  for (const view of [undefined, small]) {
    await show('usage', view);
    const cost = page.locator('.last-reply .reply-cost button'), details = page.locator('.last-reply .reply-cost-details');
    assert.equal(await details.isVisible(), false, 'The details are closed at first');
    await tabTo(page, cost);
    await visible(details);
    assert.equal(await cost.getAttribute('aria-describedby'), await details.getAttribute('id'));
    assert.match(await details.innerText(), /2,570 tokens/);
    const box = await details.evaluate(item => { const { left, right } = item.getBoundingClientRect(); return { left, right, width: innerWidth }; });
    assert.ok(box.left >= 0 && box.right <= box.width, 'The details fit the window: ' + JSON.stringify(box));
    assert.equal(await cost.evaluate(item => { const range = document.createRange(); range.selectNodeContents(item); return range.getClientRects().length; }), 1, 'The cost is one line');
    await page.keyboard.press('Escape');
    assert.equal(await details.isVisible(), false, 'Escape closes the details');
    assert.ok(await holds(cost), 'Escape keeps focus on the cost');
  }
}

/** Refresh models sits beside its field, or right under it, and never on top of it. */
async function refreshStaysWithItsModelField(_client, page, show) {
  for (const view of [undefined, { name: '100%', width: 1920, height: 1000, zoom: 1 }, { name: '100%', width: 720, height: 700, zoom: 1 }, { name: '200%', width: 1280, height: 800, zoom: 2 }, small]) {
    await show('settings, connection', view);
    await page.locator('[aria-labelledby="settings-connection"] select').first().selectOption('ollama');
    const group = page.locator('.model-field'), refresh = group.getByRole('button', { name: 'Refresh models', exact: true });
    await until(() => refresh.isEnabled(), 'Refresh models never became available');
    const { field, control, around } = await group.evaluate(item => {
      const box = element => { const { left, right, top, bottom } = element.getBoundingClientRect(); return { left, right, top, bottom }; };
      return { field: box(item.querySelector('select')), control: box(item.querySelector('button')), around: box(item) };
    });
    const where = (view?.name ?? '100%') + ' ' + (view?.width ?? 1280) + ' ' + JSON.stringify({ field, control, around });
    assert.ok(control.left >= around.left - 1 && control.right <= around.right + 1 && control.top >= around.top - 1 && control.bottom <= around.bottom + 1, 'Refresh models left its group: ' + where);
    const beside = control.left - field.right, below = control.top - field.bottom;
    assert.ok(beside >= 0 && beside <= 16 || below >= 0 && below <= 16, 'Refresh models is not next to its field: ' + where);
  }
}

/**
 * Jump to latest floats over the end of the chat. Tab must never leave focus underneath it, wherever the reader has scrolled.
 * Each control starts at the very bottom of the chat, which is the spot the button covers.
 */
async function focusStaysClearOfJumpToLatest(_client, page, show) {
  await show('chat with code and a table', small);
  const frames = () => page.evaluate(async () => { for (let frame = 0; frame < 3; frame++) await new Promise(done => requestAnimationFrame(done)); });
  const count = await page.evaluate(() => {
    const items = [...document.querySelectorAll('.messages button, .messages summary, .messages [tabindex="0"]')].filter(item => item.checkVisibility({ visibilityProperty: true }) && !item.disabled);
    window.items = items;
    return items.length;
  });
  const problems = [];
  let covered = 0;
  for (let index = 1; index < count; index++) {
    const underneath = await page.evaluate(async index => {
      const pane = document.querySelector('.thread'), item = window.items[index];
      window.items[index - 1].focus({ preventScroll: true });
      pane.scrollTop += item.getBoundingClientRect().bottom - pane.getBoundingClientRect().bottom + 2;
      for (let frame = 0; frame < 3; frame++) await new Promise(done => requestAnimationFrame(done));
      const jump = document.querySelector('.jump-latest')?.getBoundingClientRect(), box = item.getBoundingClientRect();
      return Boolean(jump && box.left >= jump.left && box.right <= jump.right && box.bottom > jump.top && box.top < jump.bottom);
    }, index);
    if (!underneath) continue;
    covered++;
    await page.keyboard.press('Tab');
    await frames();
    problems.push(...await page.evaluate(index => {
      const item = window.items[index], box = item.getBoundingClientRect(), jump = document.querySelector('.jump-latest')?.getBoundingClientRect();
      if (document.activeElement !== item) return ['Tab went past ' + item.outerHTML.slice(0, 120)];
      return jump && box.right > jump.left && box.left < jump.right && box.bottom > jump.top && box.top < jump.bottom ? ['Jump to latest covers ' + item.outerHTML.slice(0, 120)] : [];
    }, index));
  }
  assert.ok(covered, 'No control started under Jump to latest, so this check proved nothing');
  assert.deepEqual(problems, []);
}

/** Announce the new screen, reach its first action, and return to the same navigation control. */
async function libraryReturnsToItsOpener(_client, page, show) {
  await show('sidebar');
  const opener = page.locator('.sidebar').getByRole('button', { name: 'Library', exact: true });
  await press(page, opener);
  const title = page.getByRole('heading', { name: 'Library', exact: true });
  await until(() => holds(title), 'Opening Library did not focus its heading');
  await page.keyboard.press('Tab');
  const close = button(page, 'Close library');
  await until(() => holds(close), 'Tab from the Library heading did not reach Close');
  await page.keyboard.press('Enter');
  await until(() => holds(opener), 'Closing Library did not return focus to its opener');
}

export const keyboardChecks = [libraryReturnsToItsOpener, focusStaysClearOfJumpToLatest, openingAStepKeepsItsPlace, replyCostOpensOnFocus, refreshStaysWithItsModelField, everyControlIsReachable, dialogsKeepAndReturnFocus, setUpAndChatWithKeysOnly, fleetWithKeysOnly, taskListKeys, changesAreAnnouncedOnce];
