import type { WebContents } from 'electron';
import { waitFor } from './polish-fixture';

/** Test the actual renderer after mounting a synthetic large conversation. */
export async function verifyJumpToLatest(contents: WebContents): Promise<{ scrollRange: number; accessible: boolean; reducedMotion: boolean }> {
  const button = '[aria-label="Jump to latest message"]';
  // The renderer deep-links to benchmark by fixture ID. Check real mounted messages;
  // don't search/click sidebar titles, which obscures scroll failures with nav failures.
  try {
    await waitFor(contents, "Boolean(document.querySelector('[data-message-id=bench-999]'))");
  } catch (cause) {
    const diagnostic = await contents.executeJavaScript(`(() => ({
      opening: document.querySelector('.startup-state')?.textContent?.slice(0, 200),
      selected: document.querySelector('.chat-history-row.active .chat-history-title')?.textContent,
      visibleMessages: document.querySelectorAll('[data-message-id]').length,
      latestMessage: [...document.querySelectorAll('[data-message-id]')].at(-1)?.getAttribute('data-message-id'),
      sidebarTitles: [...document.querySelectorAll('.chat-history-title')].map(node => node.textContent).slice(0, 10),
    }))()`);
    throw new Error('Synthetic 1,000-turn conversation was not mounted: ' + JSON.stringify(diagnostic), { cause });
  }
  await waitFor(contents, "(() => { const log = document.querySelector('.thread'); return log && log.scrollHeight > log.clientHeight + 200 && (log.scrollHeight - log.clientHeight - log.scrollTop) <= 120; })()");
  if (await contents.executeJavaScript("Boolean(document.querySelector(" + JSON.stringify(button) + "))")) {
    throw new Error('Jump control appeared while already at the bottom.');
  }

  await contents.executeJavaScript("document.querySelector('.thread').scrollTop = 0");
  await waitFor(contents, "Boolean(document.querySelector(" + JSON.stringify(button) + "))").catch(async cause => {
    const state = await contents.executeJavaScript(`(() => { const log = document.querySelector('.thread');
      return { top: log?.scrollTop, height: log?.scrollHeight, client: log?.clientHeight, messages: document.querySelectorAll('[data-message-id]').length,
        theme: document.documentElement.dataset.theme }; })()`);
    throw new Error('Jump control did not appear after scrolling up: ' + JSON.stringify(state), { cause });
  });
  const measured = await contents.executeJavaScript(`(() => {
    const button = document.querySelector('[aria-label="Jump to latest message"]');
    const log = document.querySelector('.thread');
    const composer = document.querySelector('.composer');
    if (!button || !log || !composer) return null;
    button.focus();
    const rect = button.getBoundingClientRect();
    const composerRect = composer.getBoundingClientRect();
    return {
      scrollRange: log.scrollHeight - log.clientHeight,
      accessible: document.activeElement === button && button.tagName === 'BUTTON'
        && rect.width >= 24 && rect.height >= 24 && rect.top >= 0
        && rect.bottom < composerRect.top && rect.left >= 0 && rect.right <= innerWidth,
    };
  })()`);
  if (!measured?.accessible || measured.scrollRange < 200) {
    throw new Error('Jump control is not focusable, visible or clear of the composer: ' + JSON.stringify(measured));
  }
  await contents.executeJavaScript("document.querySelector(" + JSON.stringify(button) + ").click()");
  await waitFor(contents, "(() => { const log = document.querySelector('.thread'); return log && log.scrollHeight - log.clientHeight - log.scrollTop <= 120 && !document.querySelector(" + JSON.stringify(button) + "); })()")
    .catch(async cause => {
      const state = await contents.executeJavaScript(`(() => { const log = document.querySelector('.thread');
        return { gap: log && log.scrollHeight - log.clientHeight - log.scrollTop, top: log?.scrollTop, height: log?.scrollHeight,
          messages: document.querySelectorAll('[data-message-id]').length, button: Boolean(document.querySelector('[aria-label="Jump to latest message"]')) }; })()`);
      throw new Error('Jump to latest did not settle at the bottom: ' + JSON.stringify(state), { cause });
    });

  let reducedMotion = false;
  contents.debugger.attach();
  try {
    await contents.debugger.sendCommand('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    reducedMotion = await contents.executeJavaScript("matchMedia('(prefers-reduced-motion: reduce)').matches");
    if (!reducedMotion) throw new Error('Reduced-motion media emulation did not apply.');
    await contents.executeJavaScript("document.querySelector('.thread').scrollTop = 0");
    await waitFor(contents, "Boolean(document.querySelector(" + JSON.stringify(button) + "))");
    await contents.executeJavaScript("document.querySelector(" + JSON.stringify(button) + ").click()");
    await waitFor(contents, "(() => { const log = document.querySelector('.thread'); return log && log.scrollHeight - log.clientHeight - log.scrollTop <= 120 && !document.querySelector(" + JSON.stringify(button) + "); })()");
  } finally {
    await contents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] }).catch(() => undefined);
    contents.debugger.detach();
  }
  return { ...measured, reducedMotion };
}
