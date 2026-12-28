// Motion in the real, built app: it plays where it should, never holds up a click, and stops for the Settings switch.
import assert from 'node:assert/strict';
import { button, launchedHost, visible } from './launch.mjs';

const nav = (page, name) => page.locator('.sidebar').getByRole('button', { name, exact: true });
const open = async (client, page, scene, route) => {
  await client.evaluate(({ app }, [scene, route]) => app.flowProbe.scene(scene, route, 'dark'), [scene, route]);
  await page.goto('orbit://app/index.html?fixture=' + route);
  await visible(page.locator('#message-box').or(page.locator('.settings')).first());
};
/** Notes every animation as it starts, by the element or name it belongs to. */
const record = page => page.evaluate(() => {
  window.played = [];
  if (window.recording) return;
  window.recording = true;
  const animate = Element.prototype.animate, start = document.startViewTransition;
  Element.prototype.animate = function (...args) { window.played.push(this.getAttribute('class') ?? this.tagName); return animate.apply(this, args); };
  document.startViewTransition = function (...args) { window.played.push('view'); return start.apply(this, args); };
  document.addEventListener('animationstart', event => window.played.push(event.animationName), true);
});
const played = page => page.evaluate(() => window.played.splice(0));
const wait = (page, ms) => page.evaluate(ms => new Promise(done => setTimeout(done, ms)), ms);

async function reply(client, page) {
  await visible(page.locator('.last-reply'));
  await page.locator('#message-box').fill('What should I bring?');
  await played(page);
  await button(page, 'Send message').click();
  await visible(page.locator('.assistant-row[aria-busy="true"] .markdown strong'));
  assert.ok(await page.locator('.assistant-row[aria-busy="true"] .word').count() > 3, 'Each new word has its own fade');
  await visible(page.locator('.working-line'));
  await client.evaluate(({ app }) => app.flowProbe.finishReply());
  await page.locator('.working-line').waitFor({ state: 'detached' });
  await visible(page.locator('.last-reply').getByText('tide table'));
  assert.equal(await page.locator('.word').count(), 0, 'A finished reply is plain text again');
  await wait(page, 900);
  assert.equal(await page.locator('.sent-words, .settling, [data-landed]').count(), 0, 'Decoration must leave the page when it ends');
  assert.equal(await page.locator('.last-reply .assistant-marker svg').count(), 1);
  return played(page);
}

/** A line that goes away moves the end of the chat up. Growing again right after must not look like a reader stepping up. */
async function keepsFollowing(page) {
  const below = await page.evaluate(async () => {
    const pane = document.querySelector('.thread'), messages = pane.querySelector('.messages');
    const frames = async count => { while (count--) await new Promise(done => requestAnimationFrame(done)); };
    const line = height => Object.assign(document.createElement('div'), { style: 'flex:none;height:' + height + 'px' });
    const waiting = line(1200), answer = line(1500);
    pane.scrollTop = pane.scrollHeight;
    messages.append(waiting);
    await frames(40);
    const grown = new Promise(done => {
      // Runs after the chat's own observer, in the same frame and before the scroll event.
      const watch = new ResizeObserver(() => { if (waiting.isConnected) return; watch.disconnect(); messages.append(answer); done(); });
      watch.observe(messages);
    });
    await frames(2);
    waiting.remove();
    await grown;
    await frames(40);
    const left = pane.scrollHeight - pane.clientHeight - pane.scrollTop;
    answer.remove();
    await frames(2);
    return left;
  });
  assert.ok(below < 2, 'The chat stopped following ' + below + ' px from its end');
}

export async function motion(client, page) {
  await launchedHost(client);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(client, page, 'chat', 'chat');
  await record(page);
  const sent = await reply(client, page);
  for (const name of ['sent-words', 'message-in', 'orbit-across', 'fade-in']) assert.ok(sent.includes(name), name + ' did not play. Played: ' + sent);
  await keepsFollowing(page);

  // A click crosses over, and the next clicks land while the picture is still moving, beside the view and in it.
  await nav(page, 'Library').click();
  await nav(page, 'Task fleet').click();
  await visible(page.getByRole('heading', { name: 'Task fleet', exact: true }));
  assert.equal((await played(page)).filter(name => name === 'view').length, 2);
  const middle = async target => { const box = await target.boundingBox(); return [box.x + box.width / 2, box.y + box.height / 2]; };
  const close = await middle(button(page, 'Close fleet')), library = await middle(nav(page, 'Library')), fleet = await middle(nav(page, 'Task fleet'));
  await page.mouse.click(...library);
  await page.waitForFunction(() => document.getAnimations().some(item => item.effect.pseudoElement?.startsWith('::view-transition')));
  await page.mouse.click(...fleet);
  await visible(page.getByRole('heading', { name: 'Task fleet', exact: true }));
  await page.waitForFunction(() => document.getAnimations().some(item => item.effect.pseudoElement?.startsWith('::view-transition')));
  await page.mouse.click(...close);
  await visible(page.locator('#message-box'));
  await nav(page, 'Library').click();
  await visible(page.getByRole('heading', { name: 'Library', exact: true }));
  await wait(page, 300);
  await played(page);
  await button(page, 'Assistants').click();
  assert.deepEqual((await played(page)).filter(name => name === 'DIV' || name === 'view'), ['DIV'], 'A tab fades its own content only');

  // Shortcuts are instant.
  await page.keyboard.press('Control+,');
  await visible(page.getByRole('heading', { name: 'Settings', exact: true }));
  assert.ok(!(await played(page)).includes('view'), 'A shortcut must not animate the page');

  // The switch in Settings stops all of it at once.
  await page.getByLabel('Reduce motion').click();
  await page.locator('html[data-motion=reduced]').waitFor();
  await nav(page, 'Task fleet').click();
  await visible(page.getByRole('heading', { name: 'Task fleet', exact: true }));
  assert.deepEqual(await played(page), []);
  await nav(page, 'Observation totals').click();
  assert.deepEqual(await reply(client, page), []);

  // The computer's own setting counts too, and the switch says so.
  await nav(page, 'Settings').click();
  await page.getByLabel('Reduce motion').click();
  await page.locator('html[data-motion=""]').waitFor();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => [...document.querySelectorAll('input[type=checkbox]')].some(item => item.getAttribute('aria-describedby') === 'reduce-motion-note' && item.checked && item.disabled));
  await played(page);
  await nav(page, 'Library').click();
  await visible(page.getByRole('heading', { name: 'Library', exact: true }));
  assert.deepEqual(await played(page), []);

  // A task that finishes on screen closes its ring and pulses once.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(client, page, 'fleet', 'fleet');
  await record(page);
  await nav(page, 'Task fleet').click();
  await visible(page.locator('.fleet-task.live').first());
  assert.equal(await page.locator('.fleet-arc-pulse').count(), 0);
  await client.evaluate(({ app }) => app.flowProbe.finishTask());
  await page.locator('.fleet-arc-pulse').first().waitFor({ state: 'attached', timeout: 15_000 });
  await wait(page, 300);
  assert.ok((await played(page)).includes('ring-pulse'));
}
