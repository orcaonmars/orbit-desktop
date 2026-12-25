import type { WebContents } from 'electron';
import type { Message, Thread } from '../shared';
import { fromLinear } from '../tree';

export function reviewSteps(screen: string): NonNullable<Thread['steps']> {
  if (screen === 'external') return [{ id: 'external', name: 'mcp__guide__lookup', status: 'pending',
    params: { server: 'Field guide', tool: 'lookup', arguments: JSON.stringify({ location: 'North cove', topic: 'Tide windows' }, null, 2) } }];
  if (screen === 'checkpoint') return [{ id: 'saved', name: 'edit_file', status: 'approved', checkpoint: true,
    output: 'Updated field-guide.md', params: { path: 'field-guide.md' } }];
  if (screen === 'delegate') return [{ id: 'review', name: 'delegate', status: 'approved',
    params: { agent: 'Reviewer', task: 'Check the equipment list for omissions.' }, output: 'Add waterproof labels and a spare pencil.' }];
  return [];
}

const fence = String.fromCharCode(96).repeat(3);

export function largeChat(): Thread {
  const code = (lines: number) => '\n\n' + fence + 'python\n' + 'x = 1\n'.repeat(lines) + fence;
  const messages: Message[] = Array.from({ length: 1000 }, (_, index) => ({
    id: 'bench-' + index,
    role: index % 2 ? 'assistant' : 'user',
    text: (index % 2 ? 'Here is the next field note. ' : 'Continue the field notes. ') + 'Turn ' + (index + 1)
      + (index % 20 === 19 ? code(index === 999 ? 5000 : 12) : ''),
    status: 'done',
  }));
  return { id: 'benchmark', title: 'Large fixture chat', updated: Date.now(), mode: 'chat', ...fromLinear(messages), messages };
}

export async function waitFor(contents: WebContents, expression: string) {
  for (let attempt = 0; attempt < 320; attempt++) {
    if (await contents.executeJavaScript(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('The fixture did not reach: ' + expression);
}

async function clickLargeChat() {
  const trigger = [...document.querySelectorAll<HTMLButtonElement>('.chat-history-title')]
    .find(button => button.textContent?.includes('Large fixture chat'));
  if (!trigger) throw new Error('Missing test chat');
  const started = performance.now();
  trigger.click();
  const last = () => document.querySelector('[data-message-id="bench-999"] .code-block code');
  let code: Element | null = null;
  for (let count = 0; count < 210 && !code; count++) {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    code = last();
  }
  if (!code || code.textContent?.split('\n').length !== 5000) throw new Error('The 5,000-line block did not open');
  const rendered = document.querySelectorAll('[data-message-id]').length;
  return { open: Math.round(performance.now() - started), rendered };
}

export async function measureLargeChat(contents: WebContents) {
  await waitFor(contents, "Array.from(document.querySelectorAll('.chat-history-title')).some(button => button.textContent.includes('Large fixture chat'))");
  const timings: { open: number; rendered: number } = await contents.executeJavaScript('(' + clickLargeChat.toString() + ')()');
  await contents.executeJavaScript("document.querySelector('.composer textarea').focus()");
  const perKey: number[] = [];
  for (let index = 0; index < 24; index++) {
    const before = performance.now();
    await contents.insertText('a');
    await contents.executeJavaScript('new Promise(resolve => requestAnimationFrame(resolve))');
    perKey.push(performance.now() - before);
  }
  await waitFor(contents, "document.querySelector('.composer textarea')?.value === 'a'.repeat(24)");
  await contents.executeJavaScript(String.raw`(() => {
    const clipboard = new DataTransfer();
    clipboard.setData('text/plain', 'x'.repeat(200 * 1024));
    document.querySelector('.composer textarea').dispatchEvent(new ClipboardEvent('paste', {
      clipboardData: clipboard, bubbles: true, cancelable: true,
    }));
  })()`);
  await waitFor(contents, "Array.from(document.querySelectorAll('.upload-chip:not(:disabled)')).some(button => button.textContent.includes('Pasted text'))");
  if (timings.rendered < 1000) {
    await contents.executeJavaScript("document.querySelector('.thread').scrollTop = 0");
    await waitFor(contents, "!!document.querySelector('[data-message-id=bench-939]')");
  }
  perKey.sort((a, b) => a - b);
  return { ...timings, typingP95: Math.round(perKey[Math.floor((perKey.length - 1) * .95)]), pasteKiB: 200, codeLines: 5000 };
}


export async function namedButtons(contents: WebContents, screen: string) {
  const attached = contents.debugger.isAttached();
  if (!attached) contents.debugger.attach();
  try {
    const tree: { nodes: { ignored?: boolean; role?: { value?: string }; name?: { value?: string }; backendDOMNodeId?: number }[] } =
      await contents.debugger.sendCommand('Accessibility.getFullAXTree');
    const buttons = tree.nodes.filter(node => !node.ignored && node.role?.value === 'button');
    const missing = buttons.filter(node => !node.name?.value?.trim());
    if (missing.length) {
      const nodes = await Promise.all(missing.map(node => contents.debugger.sendCommand('DOM.describeNode', { backendNodeId: node.backendDOMNodeId })));
      throw new Error(screen + ' has unnamed buttons: ' + JSON.stringify(nodes.map(item => item.node.attributes)));
    }
    if (!buttons.length) throw new Error('No accessible buttons were found in ' + screen);
    return buttons.length;
  } finally { if (!attached) contents.debugger.detach(); }
}

export async function checkConversation(contents: WebContents) {
  const run = (script: string) => contents.executeJavaScript(script);
  async function enter(text: string, key = 'Enter') {
    await run("document.querySelector('.composer textarea').focus()");
    await contents.insertText(text);
    await waitFor(contents, "document.querySelector('.composer textarea').value === " + JSON.stringify(text));
    await run("document.querySelector('.composer textarea').dispatchEvent(new KeyboardEvent('keydown', { key: " +
      JSON.stringify(key) + ", bubbles:true, cancelable:true }))");
  }
  await enter('Review the outline.');
  await waitFor(contents, "!!document.querySelector('.composer [aria-label=Stop]')");
  await enter('Check the references.', 'Tab');
  await waitFor(contents, "!!document.querySelector('.queued-note')");
  await waitFor(contents, "document.querySelector('.last-reply .markdown')?.textContent.includes('References checked.')");
  await enter('/side Which chapter?');
  await waitFor(contents, "document.querySelector('.side-panel')?.textContent.includes('The first chapter.')");
  const transcript = "document.querySelector('.thread.scroll').textContent";
  if (await run(transcript + ".includes('Which chapter?')")) throw new Error('A side question entered the transcript.');
  await run("document.querySelector('.side-panel button').click()");
  await enter('/recap');
  await waitFor(contents, "document.querySelector('.side-panel')?.textContent.includes('Outline reviewed.')");
  if (await run(transcript + ".includes('Outline reviewed.')")) throw new Error('A recap entered the transcript.');
  await run("document.querySelector('.side-panel button').click()");
  await run("window.dispatchEvent(new KeyboardEvent('keydown', { key:'B', ctrlKey:true, shiftKey:true, cancelable:true }))");
  await waitFor(contents, "document.querySelector('.sidebar')?.textContent.includes('Fork of')");
  await waitFor(contents, transcript + ".includes('References checked.')");
}

export async function checkKeyboard(contents: WebContents) {
  contents.debugger.attach();
  try {
    await contents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    async function key(value: string, ctrl = false) {
      await contents.executeJavaScript('window.dispatchEvent(new KeyboardEvent("keydown", { key:' + JSON.stringify(value)
        + ',ctrlKey:' + ctrl + ',bubbles:true,cancelable:true }))');
    }
    await waitFor(contents, "!!document.querySelector('.composer textarea')");
    const hidden = await contents.executeJavaScript("window.orbit.dictationProbe().then(result => result.ok && result.value.count === 0 && !document.querySelector('[aria-label=\"Voice typing\"]'))");
    if (!hidden) throw new Error('The microphone should be hidden with no recognizers.');
    for (const [value, selector] of [['k', '[aria-label="Search chats and actions"]'], ['/', '.shortcuts-sheet'], [',', '.general-settings']]) {
      await key(value, true);
      const visible = selector.includes('Search') ? '.palette-list' : selector;
      await waitFor(contents, '!!document.querySelector(' + JSON.stringify(visible) + ')');
      await namedButtons(contents, 'keyboard ' + value);
      await key('Escape');
      await waitFor(contents, 'document.activeElement === document.querySelector(".composer textarea")');
    }
  } finally { contents.debugger.detach(); }
}

export async function checkNarrowApproval(contents: WebContents) {
  contents.debugger.attach();
  await contents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await contents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
  await waitFor(contents, "innerWidth === 400 && innerHeight === 300 && !!document.querySelector('[aria-label=\"Review decision\"]')");
  const checks: unknown = await contents.executeJavaScript(String.raw`(async () => {
    const review = document.querySelector('[aria-label="Review decision"]');
    const composer = document.querySelector('.composer');
    const controls = [...review.querySelectorAll('button')];
    review.scrollIntoView({ block: 'end' });
    controls[0].focus({ preventScroll: true });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const top = review.closest('.thread').getBoundingClientRect().top;
    const bottom = composer.getBoundingClientRect().top;
    const fits = element => {
      const bounds = element.getBoundingClientRect();
      return bounds.left >= 0 && bounds.right <= innerWidth + 1 && bounds.bottom <= bottom && bounds.top >= top;
    };
    return {
      forced: matchMedia('(forced-colors: active)').matches,
      noOverflow: document.documentElement.scrollWidth <= innerWidth && controls.length === 2 && controls.every(fits),
      focus: document.activeElement === controls[0] && getComputedStyle(controls[0]).outlineStyle === 'solid',
      border: getComputedStyle(review.closest('.approval')).borderTopStyle !== 'none',
    };
  })()`);
  if (JSON.stringify(checks) !== JSON.stringify({ forced: true, noOverflow: true, focus: true, border: true })) {
    throw new Error('Narrow approval check: ' + JSON.stringify(checks));
  }
  await namedButtons(contents, 'high contrast approval');
}
