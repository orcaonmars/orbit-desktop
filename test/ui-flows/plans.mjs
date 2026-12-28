import assert from 'node:assert/strict';
import { stats, visible } from './launch.mjs';

/** A finished plan: nothing starts by itself, a comment goes back as a message, and an edited plan runs as edited. */
export async function plans(client, page) {
  const ran = async () => (await stats(client)).plans;
  const card = page.locator('.plan-card'), note = card.locator('.approval-note'), box = page.locator('#message-box');
  const open = async name => { await page.locator('.chat-history-title').filter({ hasText: name }).click(); await visible(card); };

  await open('First visit');
  // The reply keeps what is around the steps, and the card has the steps.
  const reply = page.locator('[data-message-id="reply-0"] .markdown');
  await visible(reply.getByText('Nothing else changes.'));
  assert.equal(await reply.getByText('Add the tides.').count(), 0);
  await visible(card.getByText('after 1'));

  // Keys outside the card start nothing.
  await page.waitForTimeout(550);
  await box.focus();
  await page.keyboard.press('Escape');
  await page.locator('.chat-history-title').first().focus();
  await page.keyboard.press('1');
  assert.deepEqual(await ran(), []);

  // A comment starts the note, which stays with its plan while another chat is open.
  await card.getByRole('button', { name: 'Comment on step 2' }).click();
  await page.waitForFunction(() => document.activeElement?.matches('.plan-card .approval-note'));
  await page.keyboard.type('Only for spring');
  assert.equal(await note.inputValue(), 'Step 2: Only for spring');
  await open('Second visit');
  // Both chats show a card, so wait for this one's own note.
  await page.waitForFunction(() => document.querySelector('.plan-card .approval-note')?.value === '');

  // An edited plan must still have a step. It runs as edited, asking before edits.
  await card.getByRole('button', { name: 'Edit plan' }).click();
  const editor = card.getByRole('textbox', { name: 'Edit plan' });
  await editor.fill('No steps');
  await visible(card.getByText('Keep at least one numbered step.'));
  assert.equal(await card.getByRole('button', { name: 'Done' }).isDisabled(), true);
  await editor.fill('1. Only read the guide.');
  await editor.press('Escape');
  await visible(card.getByText('Plan edited by you'));
  await page.waitForFunction(() => document.activeElement?.matches('.plan-edit'));
  await page.waitForTimeout(550);
  await page.keyboard.press('2');
  await visible(page.getByText('Plan accepted with your changes'));
  assert.deepEqual(await ran(), [['plan-1', 'reply-1', { access: 'ask', text: '1. Only read the guide.' }]]);

  // The note goes back as a message and leaves the message box alone.
  await open('First visit');
  await box.fill('For later');
  await note.press('Enter');
  await visible(page.locator('.user-bubble').filter({ hasText: 'Step 2: Only for spring' }));
  assert.equal(await box.inputValue(), 'For later');
  await card.waitFor({ state: 'detached' });
}
