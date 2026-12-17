import type { WebContents } from 'electron';
import { waitFor } from './polish-fixture';

/** Actual isolated Electron renderer interactions; synthetic local data only. */
export async function verifyD2Canvas(contents: WebContents) {
  await waitFor(contents, "Boolean(document.querySelector('[aria-label=\"Canvas\"]:not(:disabled)'))");
  await contents.executeJavaScript("document.querySelector('[aria-label=\"Canvas\"]').click()");
  await waitFor(contents, "Boolean(document.querySelector('.canvas-source code'))");
  await contents.executeJavaScript("Array.from(document.querySelectorAll('.canvas-actions button')).find(b => b.textContent === 'Edit').click()");
  await waitFor(contents, "Boolean(document.querySelector('textarea[aria-label=\"Edit artifact source\"]'))");
  const editor = 'textarea[aria-label="Edit artifact source"]';
  await contents.executeJavaScript("(() => {const input=document.querySelector(" + JSON.stringify(editor) + "); input.focus(); input.select(); })()");
  await contents.insertText('<h1>Updated field notebook</h1>\n<p>Verified in Electron.</p>');
  await waitFor(contents, "document.querySelector(" + JSON.stringify(editor) + ")?.value.includes('Verified in Electron.')");
  // Unsaved draft must survive a normal chat switch without silently committing.
  await contents.executeJavaScript("Array.from(document.querySelectorAll('.chat-history-title')).find(b => b.textContent.includes('Observation totals')).click()");
  await waitFor(contents, "!document.querySelector('.canvas-panel')");
  await contents.executeJavaScript("Array.from(document.querySelectorAll('.chat-history-title')).find(b => b.textContent.includes('Make a field notebook')).click()");
  await waitFor(contents, "Boolean(document.querySelector('[aria-label=Canvas]:not(:disabled)'))");
  await contents.executeJavaScript("document.querySelector('[aria-label=Canvas]').click()");
  await waitFor(contents, "document.querySelector(" + JSON.stringify(editor) + ")?.value.includes('Verified in Electron.')");
  const beforeSave = await contents.executeJavaScript("window.orbit.initial().then(r=>r.ok && r.value.threads.find(t=>t.id==='fixture-canvas')?.artifactEdits === undefined)");
  if (!beforeSave) throw new Error('Unsaved draft was persisted before owner chose Save.');
  await contents.executeJavaScript("Array.from(document.querySelectorAll('.canvas-actions button')).find(b => b.textContent === 'Save changes').click()");
  await waitFor(contents, "document.querySelector('.canvas-meta')?.textContent.includes('Saved local copy')");
  await waitFor(contents, "document.querySelector('.canvas-source')?.textContent.includes('Verified in Electron.')");
  const saved = await contents.executeJavaScript("window.orbit.initial().then(x => x.ok && x.value.threads.some(t => Object.values(t.artifactEdits || {}).some(v => v.includes('Verified in Electron.'))))");
  if (!saved) throw new Error('Artifact editor did not persist the source copy in the fixture state.');
  await contents.executeJavaScript("Array.from(document.querySelectorAll('.canvas-mode button')).find(b=>b.textContent==='Preview').click()");
  await waitFor(contents, "Boolean(document.querySelector('.canvas-preview iframe'))");
  const sandbox = await contents.executeJavaScript("document.querySelector('.canvas-preview iframe').sandbox.value");
  if (sandbox !== 'allow-scripts') throw new Error('Artifact preview escaped its script-only sandbox.');
  await contents.executeJavaScript("Array.from(document.querySelectorAll('.canvas-actions button')).find(b=>b.textContent==='Refresh').click()");
  await waitFor(contents, "Boolean(document.querySelector('.canvas-preview iframe'))");
  return { saved: true, sandbox, previewRefresh: true };
}

export async function verifyD2Sidebar(contents: WebContents) {
  await waitFor(contents, "Boolean(document.querySelector('.sidebar-resizer'))");
  const first: number = await contents.executeJavaScript("document.querySelector('.sidebar').getBoundingClientRect().width");
  await contents.executeJavaScript("document.querySelector('.sidebar-resizer').focus()");
  await contents.executeJavaScript("document.querySelector('.sidebar-resizer').dispatchEvent(new KeyboardEvent('keydown', { key:'ArrowRight', bubbles:true, cancelable:true }))");
  await waitFor(contents, "document.querySelector('.sidebar').getBoundingClientRect().width > " + (first + 12));
  await waitFor(contents, "window.orbit.initial().then(r => r.ok && r.value.sidebarWidth > " + (first + 12) + ")");
  const result = await contents.executeJavaScript("(() => ({ width: document.querySelector('.sidebar').getBoundingClientRect().width, focusable: document.activeElement?.getAttribute('aria-label') === 'Resize navigation' }))()");
  if (!result?.focusable) throw new Error('Navigation resize handle was not keyboard focusable.');
  return result;
}

export async function verifyD2Work(contents: WebContents) {
  await waitFor(contents, "Boolean(document.querySelector('.work-activity'))");
  // The decision buttons load lazily, a moment after the timeline.
  await waitFor(contents, "Boolean(document.querySelector('[aria-label=\"Review decision\"]'))").catch(() => undefined);
  const result = await contents.executeJavaScript("(() => ({ activity: document.querySelector('.work-activity')?.textContent, approval: !!document.querySelector('[aria-label=\"Review decision\"]') }))()");
  if (!result?.approval || !result?.activity?.includes('awaiting approval')) {
    throw new Error('The owner-visible Work timeline or approval review was missing: ' + JSON.stringify(result));
  }
  return { pendingWithoutExecution: true };
}

export async function verifyD2Search(contents: WebContents) {
  await waitFor(contents, "Boolean(document.querySelector('.sidebar'))");
  await contents.executeJavaScript("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }))");
  await waitFor(contents, "Boolean(document.querySelector('input[role=\"combobox\"][aria-controls=\"palette-list\"]'))");
  await contents.executeJavaScript("document.querySelector('input[role=\"combobox\"][aria-controls=\"palette-list\"]').focus()");
  await contents.insertText('Turn 481');
  await waitFor(contents, "Boolean([...document.querySelectorAll('.palette-list button')].find(b => b.textContent.includes('Large fixture chat')))");
  await contents.executeJavaScript("[...document.querySelectorAll('.palette-list button')].find(b => b.textContent.includes('Large fixture chat')).click()");
  try {
    await waitFor(contents, "document.activeElement?.getAttribute('data-message-id') === 'bench-480'");
  } catch (cause) {
    const diagnostic = await contents.executeJavaScript(`(() => ({
      currentChat: document.querySelector('.chat-history-row.active .chat-history-title')?.textContent,
      activeTag: document.activeElement?.tagName,
      activeClass: document.activeElement?.className,
      activeMessage: document.activeElement?.getAttribute('data-message-id'),
      bodyTitle: document.querySelector('.chat-header')?.textContent?.slice(0,120),
      paletteVisible: !!document.querySelector('.palette-list'),
      paintedCount: document.querySelectorAll('[data-message-id]').length,
      matched: !!document.querySelector('[data-message-id="bench-480"]'),
      firstPainted: document.querySelector('[data-message-id]')?.getAttribute('data-message-id'),
      lastPainted: [...document.querySelectorAll('[data-message-id]')].at(-1)?.getAttribute('data-message-id'),
      scrollTop: document.querySelector('.thread')?.scrollTop
    }))()`);
    throw new Error('Deep-search focus failed: ' + JSON.stringify(diagnostic), { cause });
  }
  const result = await contents.executeJavaScript("(() => { const item = document.querySelector('[data-message-id=\"bench-480\"]'); const box = item.getBoundingClientRect(); const pane = document.querySelector('.thread').getBoundingClientRect(); return { visible: box.top >= pane.top && box.top <= pane.bottom, focused: document.activeElement === item } })()");
  if (!result?.focused || !result?.visible) throw new Error('Deep chat search failed to reveal and focus its older message.');
  return result;
}
