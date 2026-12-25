import { createRoot } from 'react-dom/client';
import BrowserPreviewCard from '../../src/ui/browser-preview';

type Picture = { receipt: string; image: string; host: string; model: string; expiresAt: number };
const button = (title: string) => Array.from(document.querySelectorAll('button')).find(item => item.textContent === title);
async function until(ready: () => boolean) {
  const start = performance.now();
  while (!ready()) {
    if (performance.now() - start > 5000) throw new Error('The tab review did not reach its expected state.');
    await new Promise(done => setTimeout(done, 20));
  }
}

/** The isolated review renderer has no desktop bridge. Both PNGs come from the in-memory chart. */
async function review(expired: Picture, current: Picture) {
  const pictures = [expired, current];
  Object.defineProperty(window, 'orbit', { value: {
    async previewBrowser(thread: string, step: string) {
      if (thread !== 'fixture' || step !== 'review' || !pictures.length) throw new Error('Unexpected preview.');
      return { ok: true, value: pictures.shift() };
    },
  } });
  const decisions: { approved: boolean; receipt?: string }[] = [];
  const root = createRoot(document.getElementById('root')!);
  root.render(<BrowserPreviewCard thread="fixture"
    step={{ id: 'review', name: 'browser_action', params: { action: 'screenshot', site: 'rentals.sunline.example' }, status: 'pending' }}
    setFeedback={() => {}} decide={(approved, receipt) => decisions.push({ approved, receipt })}/>);
  await until(() => Boolean(button('Preview on this PC')));
  const share = () => document.querySelector<HTMLButtonElement>('.approval-actions .primary')!;
  if (!share().disabled || document.images.length) throw new Error('The review needs an explicit preview.');
  button('Preview on this PC')!.click();
  await until(() => Boolean(document.querySelector('[role="alert"]')?.textContent?.includes('expired')));
  if (!share().disabled || document.images.length || decisions.length) throw new Error('Expired picture remained available.');
  button('Preview on this PC')!.click();
  await until(() => !share().disabled && document.images[0]?.naturalWidth >= 1000);
  if (!document.body.innerText.includes(current.host) || !document.body.innerText.includes(current.model)) {
    throw new Error('The review omitted the recipient.');
  }
  if (share().querySelector('span')?.textContent !== 'Share once') throw new Error('The answer changed its name.');
  // The card ignores a press without a pointer in its first half second.
  await new Promise(done => setTimeout(done, 600));
  share().click();
  root.unmount();
  return decisions;
}
Object.assign(window, { review });
