import assert from 'node:assert/strict';
import { stats, visible } from './launch.mjs';

/** Looking through what a task changed: K keeps, U undoes, notes go back as a message, and nothing has to be answered. */
export async function changes(client, page) {
  const undone = async () => (await stats(client)).undone;
  const pill = page.getByRole('button', { name: 'Review changes · 2 files' }), panel = page.locator('.diff-panel'), box = page.locator('#message-box');
  await page.locator('.chat-history-title').filter({ hasText: 'Tide pages' }).click();
  await pill.click();
  await visible(panel.getByText('Undo all'));
  const answers = panel.locator('.work-answers');
  assert.equal(await answers.count(), 3);

  // Keys work from the panel at once, and the next open change takes the focus.
  await page.keyboard.press('k');
  await visible(answers.first().getByText('Kept'));
  await page.waitForFunction(() => document.activeElement?.closest('[data-unit]')?.getAttribute('data-unit') === '1');
  await visible(panel.getByText('Undo the rest'));
  await page.keyboard.press('u');
  await visible(panel.getByText('Undid the changes in guide.md.'));
  assert.deepEqual((await undone()).map(([, choice]) => choice.files), [[{ path: 'guide.md', hunks: [1] }]]);
  assert.equal(await answers.count(), 2);

  // A note keeps its text when Esc closes the panel, and typing in it answers nothing.
  await answers.last().getByRole('button', { name: 'Comment' }).click();
  await page.keyboard.type('Ask kuku');
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  await box.fill('For later');
  await pill.click();
  const note = panel.locator('.work-comment textarea');
  assert.equal(await note.inputValue(), 'Ask kuku');
  await panel.getByRole('button', { name: 'Add comment' }).click();
  await panel.getByRole('button', { name: 'Send 1 comment' }).click();
  await visible(page.locator('.user-bubble').filter({ hasText: 'new.md, line 1: Ask kuku' }));
  assert.equal(await box.inputValue(), 'For later');
  assert.equal((await undone()).length, 1);
}
