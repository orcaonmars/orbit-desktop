import assert from 'node:assert/strict';
import { button, stats, visible } from './launch.mjs';

/** The keys that move, find, rename, delete and close, pressed as a person would. */
export async function shortcuts(client, page) {
  const calls = async name => (await stats(client)).calls.filter(call => call === name).length;
  const title = name => page.locator('.chat-history-title').filter({ hasText: name });
  const active = page.locator('.chat-history-row.active');
  const focused = selector => page.waitForFunction(wanted => document.activeElement?.matches(wanted), selector);
  const box = page.locator('#message-box');
  const press = key => page.keyboard.press(key);

  // Find in chat: newest first, marked in place, and Escape closes it without touching the draft.
  await title('Garden plan').click();
  await visible(page.locator('[data-message-id=answered]').getByText('ferns', { exact: true }));
  await box.fill('Half a thought');
  await press('Control+f');
  await focused('#find-words');
  await page.keyboard.type('R');
  await visible(page.locator('.find-count').filter({ hasText: '1 of 2' }));
  assert.equal(await page.evaluate(() => CSS.highlights.get('find-current').size), 3);
  assert.equal(await page.evaluate(() => CSS.highlights.get('find').size), 4);
  await press('Enter');
  await visible(page.locator('.find-count').filter({ hasText: '2 of 2' }));
  await page.keyboard.type('x');
  await visible(page.locator('.find-count').filter({ hasText: 'Not found' }));
  await press('Escape');
  await page.locator('.find-bar').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => CSS.highlights.size), 0);
  await focused('#message-box');
  await press('Escape');
  assert.equal(await box.inputValue(), 'Half a thought', 'Escape never clears typed text');

  // F6 walks the sidebar, the chat and the message box, and Shift goes back.
  await press('F6');
  await page.waitForFunction(() => document.activeElement?.closest('.sidebar'));
  await press('F6');
  await page.waitForFunction(() => document.activeElement?.closest('#orbit-main') && !document.activeElement.closest('.composer-zone'));
  await press('F6');
  await focused('#message-box');
  await press('Shift+F6');
  await page.waitForFunction(() => !document.activeElement?.closest('.composer-zone'));

  // Ctrl+Tab goes back to the chat before this one, then further back while Ctrl is held.
  await title('Museum notes').click();
  await visible(active.filter({ hasText: 'Museum notes' }));
  await title('Boat trip').click();
  await visible(active.filter({ hasText: 'Boat trip' }));
  await press('Control+Tab');
  await visible(active.filter({ hasText: 'Museum notes' }));
  await page.keyboard.down('Control');
  await press('Tab');
  await visible(active.filter({ hasText: 'Boat trip' }));
  await press('Tab');
  await page.keyboard.up('Control');
  await visible(active.filter({ hasText: 'Garden plan' }));

  // The search opens and closes with the same keys, finds an action by another word and offers a second one.
  await press('Control+Shift+P');
  await focused('.palette input');
  await page.keyboard.type('incognito');
  await visible(page.locator('.palette [role=option]').first().filter({ hasText: 'Temporary chat' }));
  await press('Control+Shift+P');
  await page.locator('.palette').waitFor({ state: 'detached' });

  // Ctrl+W closes what is in front.
  await press('Control+,');
  await visible(page.getByRole('heading', { name: 'Settings', exact: true }));
  await press('Control+w');
  await visible(box);

  // F2 and Del act on the chat that has focus in the list.
  await title('Boat trip').focus();
  await press('F2');
  const name = page.getByRole('dialog').getByRole('textbox');
  await visible(name);
  await name.fill('Boat trip in May');
  await press('Enter');
  await visible(title('Boat trip in May'));
  assert.equal(await calls('rename'), 1);
  await title('Boat trip in May').focus();
  await press('Delete');
  await title('Boat trip in May').waitFor({ state: 'detached' });
  await button(page, 'Undo').click();
  await visible(title('Boat trip in May'));
  assert.equal(await calls('remove'), 0, 'Nothing is deleted while Undo is offered');
  // In the message box the key deletes text, never a chat.
  await box.focus();
  await press('Delete');
  assert.equal(await page.locator('.chat-history-title').count(), 3);
  await title('Boat trip in May').focus();
  await press('Delete');
  await button(page, 'Undo').waitFor({ state: 'detached', timeout: 12000 });
  await page.waitForTimeout(100);
  assert.equal(await calls('remove'), 1);
  assert.equal(await page.locator('.chat-history-title').count(), 2);
}
