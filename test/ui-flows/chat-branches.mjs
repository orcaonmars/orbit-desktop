import assert from 'node:assert/strict';
import { button, stats, visible } from './launch.mjs';

export async function chatBranches(client, page) {
  const snapshot = () => client.evaluate(({ app }) => app.flowProbe.threadSnapshot());
  const show = name => visible(page.getByText(name, { exact: true }));
  const active = page.locator('.chat-history-row.active');
  const branchMenu = page.locator('.chat-branches summary');
  const tree = page.locator('.chat-branch-panel');
  const action = id => page.locator('[data-message-id="' + id + '"]').getByRole('button', { name: 'Fork from this message', exact: true });

  await button(page, 'Museum notebook').click();
  await show('The tour starts at noon.');
  const original = (await snapshot()).find(chat => chat.id === 'branch-notebook');

  // Keyboard: fork a user message, then return to its source via the branch tree.
  await action('branch-q1').focus(); await action('branch-q1').press('Enter');
  await visible(active.getByText('Branch of Museum notebook', { exact: true }));
  let chats = await snapshot(), child = chats.find(chat => chat.id === 'fork-1');
  assert.deepEqual(child.messages.map(message => message.id), ['branch-q1']);
  assert.deepEqual(child.forkOrigin, { parentChatId: 'branch-notebook', parentMessageId: 'branch-q1' });
  assert.equal(await page.getByText('The map is by the entrance.', { exact: true }).count(), 0);
  await branchMenu.focus(); await branchMenu.press('Enter'); await visible(tree);
  assert.equal(await tree.getByRole('list', { name: 'Chat branches' }).count(), 1);
  assert.equal(await tree.locator('[aria-current=page]').count(), 1);
  await tree.getByRole('button', { name: 'Open source message', exact: true }).focus();
  await tree.getByRole('button', { name: 'Open source message', exact: true }).press('Enter');
  await visible(active.getByText('Museum notebook', { exact: true }));
  await show('The map is by the entrance.');

  // Right-click the assistant message, rather than triggering the full-chat copy.
  await client.evaluate(({ app }) => app.flowProbe.choose('Fork from this message'));
  await page.locator('[data-message-id="branch-a1"] p').click({ button: 'right' });
  await visible(active.getByText('Branch of Museum notebook', { exact: true }));
  chats = await snapshot(); child = chats.find(chat => chat.id === 'fork-2');
  assert.deepEqual(child.messages.map(message => message.id), ['branch-q1', 'branch-a1']);
  assert.deepEqual(child.forkOrigin, { parentChatId: 'branch-notebook', parentMessageId: 'branch-a1' });
  assert.deepEqual(chats.find(chat => chat.id === 'branch-notebook'), original);
  assert.equal(await page.getByText('The tour starts at noon.', { exact: true }).count(), 0);
  await action('branch-a1').focus(); await action('branch-a1').press('Enter');
  await visible(active.getByText('Branch of Branch of Museum notebook', { exact: true }));
  chats = await snapshot();
  assert.deepEqual(chats.find(chat => chat.id === 'fork-3').forkOrigin, { parentChatId: 'fork-2', parentMessageId: 'branch-a1' });
  await branchMenu.focus(); await branchMenu.press('Enter'); await visible(tree);
  assert.equal(await tree.getByRole('listitem').count(), 4);
  await page.keyboard.press('Escape');
  assert.equal(await tree.isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Chat branches');
  // Only local creation and navigation calls; no new reply or transfer was requested.
  const log = await stats(client);
  assert.equal(log.calls.filter(name => name === 'forkAtMessage').length, 3);
  assert.ok(!log.calls.some(name => ['send', 'create', 'retryMessage', 'makePicture'].includes(name)));
}
