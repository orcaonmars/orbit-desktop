import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { BrowserWindow, session } from 'electron';
import { BrowserPreview, frameLimit } from './browser-vision';
import { actionProblem, allowsTabImage, browseLimits, controlKey, checkBrowseUrl, dateFieldFormats, isPrivateAddress, matchOption, type BrowserAction, type PageControl, type PageRead } from './browse';

/**
 * For the browser's end-to-end test only: answer name lookups and serve a made-up public site from memory, so the test
 * never reaches the network. Nothing in the app sets these, and every guard still runs on the addresses they return.
 */
export const browseTestHooks: { lookup?: (host: string) => Promise<{ address: string }[]>; prepare?: (session: Electron.Session) => void } = {};

/** Fails when a site name resolves to this computer or the local network, so a public name can't point inward. */
async function checkHost(url: string) {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  const addresses = await (browseTestHooks.lookup ? browseTestHooks.lookup(host) : lookup(host, { all: true, verbatim: true })).catch(() => { throw new Error('Orbit could not find that site.'); });
  if (!addresses.length || addresses.some(entry => isPrivateAddress(entry.address))) {
    throw new Error('Orbit does not open pages on this computer or your local network.');
  }
}

/** How long an answer about a site name counts. A page asks for the same few hosts many times. */
const hostMs = 30_000;

// Runs inside the page. It reads what a person would see and numbers the controls they could use.
const extractor = `(() => {
  const hidden = element => { for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' || node.getAttribute('aria-hidden') === 'true' || node.hidden) return true;
  } return false; };
  // A menu's choices are listed with its control, so they are left out of the text.
  const skip = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'IFRAME', 'OBJECT', 'CANVAS', 'SELECT', 'DATALIST']);
  const block = /^(P|DIV|SECTION|ARTICLE|LI|UL|OL|H[1-6]|TR|TABLE|BR|HEADER|FOOTER|MAIN|NAV|ASIDE|PRE|BLOCKQUOTE|DT|DD|FIGCAPTION|FORM)$/;
  const parts = [];
  let size = 0;
  const walk = node => {
    if (size > ${browseLimits.text * 2}) return;
    if (node.nodeType === 3) {
      // In an open page, start from what is on screen: skip text the reader has scrolled past.
      if (${'${interactive}'} && node.parentElement && node.parentElement.getBoundingClientRect().bottom < -200) return;
      parts.push(node.nodeValue); size += node.nodeValue.length; return;
    }
    if (node.nodeType !== 1 || skip.has(node.tagName) || hidden(node)) return;
    if (block.test(node.tagName)) parts.push('\\n');
    if (/^H[1-6]$/.test(node.tagName)) parts.push('#'.repeat(Number(node.tagName[1])) + ' ');
    for (const child of node.childNodes) walk(child);
    if (block.test(node.tagName)) parts.push('\\n');
  };
  const main = [...document.querySelectorAll('main, [role="main"], article')].find(node => !hidden(node) && node.innerText.trim().length > 200);
  if (${'${interactive}'} ? document.body : (main || document.body)) walk(${'${interactive}'} ? document.body : (main || document.body));
  const links = [];
  const seen = new Set();
  for (const anchor of document.querySelectorAll('a[href]')) {
    if (links.length >= ${browseLimits.links} || hidden(anchor)) continue;
    const href = anchor.href;
    if (!/^https?:/i.test(href) || seen.has(href)) continue;
    seen.add(href);
    links.push({ text: (anchor.innerText || anchor.getAttribute('aria-label') || '').slice(0, 300), url: href.slice(0, 2048) });
  }
  const roles = { checkbox: 'checkbox', radio: 'radio button', switch: 'switch', tab: 'tab', menuitem: 'menu item', menuitemradio: 'menu item',
    menuitemcheckbox: 'menu item', option: 'option', combobox: 'dropdown', link: 'link', gridcell: 'calendar day', treeitem: 'item' };
  const kindOf = element => {
    const tag = element.tagName, type = (element.getAttribute('type') || '').toLowerCase(), role = element.getAttribute('role');
    const field = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
    // A role the site gave a link, button or box says what it really is, such as a day in a calendar or a choice in a list.
    if (!field && roles[role]) return roles[role];
    if (!field && (element.hasAttribute('data-date') || element.hasAttribute('data-day'))) return 'calendar day';
    if (tag === 'A') return 'link';
    const popup = element.getAttribute('aria-haspopup');
    if (tag === 'BUTTON' || role === 'button' || (tag === 'INPUT' && ['button', 'submit', 'reset', 'image'].includes(type))) return popup && popup !== 'false' ? 'dropdown' : 'button';
    if (tag === 'SELECT') return 'menu';
    if (tag === 'TEXTAREA') return 'text area';
    if (tag === 'INPUT') {
      const dates = { date: 'date field', time: 'time field', 'datetime-local': 'date and time field', month: 'month field', week: 'week field' };
      if (dates[type]) return dates[type];
      if (type === 'password') return 'password field';
      if (type === 'file') return 'file picker';
      if (type === 'checkbox') return role === 'switch' ? 'switch' : 'checkbox';
      if (type === 'radio') return 'radio button';
      // A field that suggests choices while you type: an address search, a city or an airport.
      if (role === 'combobox' || element.hasAttribute('list') || element.hasAttribute('aria-autocomplete')) return 'combo box';
      return type === 'search' ? 'search field' : type === 'email' ? 'email field' : type === 'number' ? 'number field' : type === 'tel' ? 'phone field' : 'text field';
    }
    if (element.isContentEditable) return 'editable area';
    return popup && popup !== 'false' ? 'dropdown' : 'button';
  };
  document.querySelectorAll('[data-orbit-ref]').forEach(element => element.removeAttribute('data-orbit-ref'));
  // Keep the controls nearest to what is on screen, so scrolling brings new ones into reach. Number them top to bottom.
  const found = [];
  const candidates = document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [contenteditable=""], [contenteditable=true], '
    + '[role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], '
    + '[role=option], [role=combobox], [role=gridcell][tabindex], [role=gridcell][aria-label], [role=treeitem], [aria-haspopup]:not([aria-haspopup=false]), '
    + '[data-date][tabindex], [data-day][tabindex], td[data-date], td[data-day]');
  for (const element of candidates) {
    const box = element.getBoundingClientRect();
    if (box.width < 1 || box.height < 1 || element.disabled || hidden(element)) continue;
    const distance = box.bottom < 0 ? -box.bottom : box.top > innerHeight ? box.top - innerHeight : 0;
    found.push({ element, distance, order: found.length });
  }
  const chosen = found.sort((a, b) => a.distance - b.distance || a.order - b.order).slice(0, ${browseLimits.controls}).sort((a, b) => a.order - b.order);
  const controls = [];
  for (const { element } of chosen) {
    const kind = kindOf(element);
    const labelledBy = (element.getAttribute('aria-labelledby') || '').split(/\\s+/).map(id => id && document.getElementById(id)).filter(Boolean)
      .map(node => node.innerText || node.textContent || '').join(' ');
    const fieldLabel = /^(INPUT|SELECT|TEXTAREA)$/.test(element.tagName) && element.labels && element.labels[0] ? element.labels[0].innerText : '';
    const label = (element.getAttribute('aria-label') || labelledBy || fieldLabel || element.innerText || element.getAttribute('placeholder') || element.getAttribute('title')
      || element.getAttribute('name') || (kind === 'button' ? element.value : '') || '').trim().slice(0, 200);
    const state = element.getAttribute('aria-checked') ?? element.getAttribute('aria-selected') ?? element.getAttribute('aria-pressed');
    const value = element.tagName === 'INPUT' && (element.type === 'checkbox' || element.type === 'radio') ? (element.checked ? 'checked' : 'not checked')
      : /^(checkbox|radio button|switch|option|calendar day|menu item|tab)$/.test(kind) && state ? (state === 'true' ? (kind === 'option' || kind === 'calendar day' || kind === 'tab' ? 'selected' : 'checked') : state === 'false' ? '' : state)
      : /field|text area|combo box/.test(kind) && kind !== 'password field' ? (element.value || '').slice(0, 120)
      : kind === 'menu' ? (element.selectedOptions[0]?.innerText || '')
      : kind === 'dropdown' && element.getAttribute('aria-expanded') === 'true' ? 'open' : '';
    const options = kind === 'menu' ? [...element.options].filter(option => !option.disabled && !option.hidden).map(option => (option.label || option.innerText || option.value).trim().slice(0, 120)) : undefined;
    const ref = controls.length + 1;
    element.setAttribute('data-orbit-ref', String(ref));
    controls.push({ ref, kind, label, ...(value ? { value } : {}), ...(options && options.length ? { options } : {}) });
  }
  return { url: location.href, title: document.title.slice(0, 500), text: parts.join(''), links, controls };
})()`;
const readScript = (interactive: boolean) => extractor.replaceAll('${interactive}', String(interactive));

// Finds a numbered control, brings it into view and reports where its centre is.
const locate = (ref: number) => `(() => {
  const element = document.querySelector('[data-orbit-ref="${ref}"]');
  if (!element) return undefined;
  element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const box = element.getBoundingClientRect();
  const x = Math.round(box.left + box.width / 2), y = Math.round(box.top + box.height / 2);
  const top = document.elementFromPoint(x, y);
  return { x, y, reachable: !!top && (top === element || element.contains(top) || top.contains(element)) };
})()`;

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * The private browser of one task: one empty session shared by its tabs, so a site sees one visitor. It is cleared
 * when the task closes its last tab or the browser sits idle.
 */
class TaskBrowser {
  readonly partition = 'orbit-browse-' + randomUUID();
  // Not named "session": the test runner would mistake a field of that name for the import.
  readonly profile: Electron.Session;
  readonly tabs: PageSession[] = [];
  current = 0;
  closed = false;
  // Requests in flight for each tab, so a click that loads results in the background is waited for like a page load.
  readonly #pending = new Map<number, Set<number>>();
  #idle?: NodeJS.Timeout;
  readonly #hosts = new Map<string, { until: number; safe: Promise<boolean> }>();

  constructor(private readonly onClose: () => void) {
    this.profile = session.fromPartition(this.partition, { cache: false });
    this.profile.setPermissionRequestHandler((_contents, _permission, decide) => decide(false));
    this.profile.setPermissionCheckHandler(() => false);
    this.profile.setDevicePermissionHandler(() => false);
    this.profile.on('will-download', event => event.preventDefault());
    this.profile.webRequest.onBeforeRequest((details, decide) => {
      const inline = details.url.startsWith('data:') || details.url.startsWith('blob:');
      const allowed = inline || (details.resourceType === 'image'
        ? allowsTabImage(details, this.tabs.some(tab => tab.owns(details.webContents)))
        : !('error' in checkBrowseUrl(details.url)));
      if (allowed && !inline && details.webContentsId !== undefined) {
        const pending = this.#pending.get(details.webContentsId) ?? new Set();
        pending.add(details.id);
        this.#pending.set(details.webContentsId, pending);
      }
      if (!allowed || inline) { decide({ cancel: !allowed }); return; }
      // Every request and every redirect, so a public name that points at the local network loads nothing.
      void this.#safeHost(details.url).then(safe => decide({ cancel: !safe }));
    });
    const done = (details: { id: number; webContentsId?: number }) => { if (details.webContentsId !== undefined) this.#pending.get(details.webContentsId)?.delete(details.id); };
    this.profile.webRequest.onCompleted(done);
    this.profile.webRequest.onErrorOccurred(done);
    browseTestHooks.prepare?.(this.profile);
    this.touch();
  }

  /** Whether the site name of this address stays off this PC and the local network. */
  #safeHost(url: string) {
    const host = new URL(url).host, now = Date.now(), known = this.#hosts.get(host);
    if (known && known.until > now) return known.safe;
    const safe = checkHost(url).then(() => true, () => { this.#hosts.delete(host); return false; });
    this.#hosts.set(host, { until: now + hostMs, safe });
    return safe;
  }

  pending(contentsId: number) { return this.#pending.get(contentsId)?.size ?? 0; }

  touch() {
    clearTimeout(this.#idle);
    this.#idle = setTimeout(() => this.close(), browseLimits.idleMs);
  }

  tab() { return this.tabs[this.current]; }

  /** Opens a new tab. The task switches to it unless a page opened it on its own. */
  newTab(show = true) {
    if (this.tabs.length >= browseLimits.tabs) throw new Error('This task already has ' + browseLimits.tabs + ' tabs open. Close one with browser_action close first.');
    const tab = new PageSession(this);
    this.tabs.push(tab);
    if (show) this.current = this.tabs.length - 1;
    return tab;
  }

  /** Closes the current tab and moves to the one before it. Closing the last tab closes the browser. */
  closeTab() {
    const [tab] = this.tabs.splice(this.current, 1);
    tab?.destroy();
    if (!this.tabs.length) { this.close(); return; }
    this.current = Math.max(0, this.current - 1);
  }

  switchTo(number: number) {
    if (!Number.isSafeInteger(number) || number < 1 || number > this.tabs.length) throw new Error('There is no tab ' + number + '. This task has ' + this.tabs.length + ' open.');
    this.current = number - 1;
  }

  /** The open tabs, for a reading of the current one. Only listed when there is more than one. */
  list() {
    return this.tabs.length < 2 ? undefined : this.tabs.map((tab, index) => ({ number: index + 1, title: tab.title(), url: tab.url(), current: index === this.current }));
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.#idle);
    for (const tab of this.tabs.splice(0)) tab.destroy();
    void this.profile.clearStorageData().catch(() => undefined);
    this.onClose();
  }
}

/** One tab of a task's browser: a hidden window that reads the page and acts on its numbered controls. */
class PageSession {
  readonly #window: BrowserWindow;
  #controls: PageControl[] = [];
  #readUrl = '';
  #revision = '';
  readonly preview = new BrowserPreview();

  owns(contents: Electron.WebContents | undefined) {
    return !this.#window.isDestroyed() && this.#window.webContents === contents;
  }

  revision() {
    return this.browser.tab() === this && this.url() === this.#readUrl ? this.#revision : '';
  }

  /** Only this sandboxed tab's viewport. Never the desktop or another tab. */
  async capture(revision: string) {
    const contents = this.#window.webContents;
    const check = async () => {
      if (!revision || revision !== this.revision() || !this.url().startsWith('https:') || contents.isLoading())
        throw new Error('The page changed. Read it again.');
      // Inspect in an isolated world, not with site-defined page functions.
      const safe = await contents.executeJavaScriptInIsolatedWorld(107, [{ code: `(() => {
        if (document.querySelector('iframe, frame, embed, object, input[type=password], input[type=file], [contenteditable], [autocomplete^="cc-"], [autocomplete="one-time-code"]')) return false;
        return ![...document.querySelectorAll('textarea, input:not([type=hidden],[type=submit],[type=button],[type=checkbox],[type=radio])')].some(field => field.value);
      })()` }]);
      if (safe !== true) throw new Error('This tab has a private field, entered text or embedded content. Use the text reading instead.');
      if (revision !== this.revision()) throw new Error('The page changed. Read it again.');
    };
    await check();
    const frame = await contents.capturePage(undefined, { stayHidden: true });
    await check();
    if (frame.isEmpty()) throw new Error('This page has no visible preview.');
    const size = frame.getSize();
    if (size.width < 320 || size.height < 180) throw new Error('The tab is still drawing. Try the preview again.');
    const bounded = size.width > 1600 ? frame.resize({ width: 1600, quality: 'best' }) : frame;
    const png = bounded.toPNG();
    if (!png.length || png.length > frameLimit) throw new Error('This page is too large to share. Use the text reading instead.');
    return png;
  }

  constructor(private readonly browser: TaskBrowser) {
    this.#window = new BrowserWindow({
      show: false, width: 1280, height: 900, paintWhenInitiallyHidden: true, frame: false, focusable: false,
      webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true,
        partition: browser.partition, webviewTag: false, spellcheck: false, images: true, autoplayPolicy: 'user-gesture-required' },
    });
    const contents = this.#window.webContents;
    // A hidden offscreen window can otherwise start with a 1-by-1 compositor surface.
    this.#window.setContentSize(1280, 900);
    contents.setAudioMuted(true);
    contents.on('did-start-navigation', event => {
      if (event.isMainFrame) { this.#revision = ''; this.preview.clear(); }
    });
    contents.setWindowOpenHandler(({ url }) => {
      // A link that opens a new window gets the same address and site checks as browse_page. It opens in a new
      // tab only while one tab stays free for the task itself, so a page can't use up the task's tabs.
      const checked = checkBrowseUrl(url);
      if (!('error' in checked)) void checkHost(checked.url).then(() => {
        if (this.browser.closed || !this.browser.tabs.includes(this)) return;
        const target = this.browser.tabs.length < browseLimits.tabs - 1 ? this.browser.newTab(false) : this;
        return target.navigate(checked.url);
      }).catch(() => undefined);
      return { action: 'deny' };
    });
    contents.on('will-attach-webview', event => event.preventDefault());
    const guard = (event: Electron.Event, url: string) => { if ('error' in checkBrowseUrl(url)) event.preventDefault(); };
    contents.on('will-navigate', guard);
    contents.on('will-redirect', guard);
    contents.on('will-frame-navigate', event => { if ('error' in checkBrowseUrl(event.url)) event.preventDefault(); });
  }

  async navigate(url: string) {
    const contents = this.#window.webContents;
    const userAgent = contents.getUserAgent().replace(/\s*(Electron|orbit[-\w]*)\/\S+/gi, '');
    await contents.loadURL(url, { userAgent });
  }

  /** Waits for a load to finish, if one started, then a moment more for scripts to settle. */
  async #settle(signal?: AbortSignal) {
    const contents = this.#window.webContents;
    const deadline = Date.now() + browseLimits.timeoutMs;
    await wait(150);
    while (contents.isLoading() && Date.now() < deadline) {
      signal?.throwIfAborted();
      await wait(100);
    }
    // Then wait for background requests to finish, for a short while. A page that keeps a connection open won't hold Orbit up.
    const quiet = Math.min(deadline, Date.now() + browseLimits.networkMs);
    const pending = () => this.browser.pending(contents.id);
    let idleSince = pending() ? 0 : Date.now();
    while (Date.now() < quiet && (!idleSince || Date.now() - idleSince < 300)) {
      signal?.throwIfAborted();
      await wait(100);
      if (pending()) idleSince = 0;
      else if (!idleSince) idleSince = Date.now();
    }
    await wait(browseLimits.settleMs);
    signal?.throwIfAborted();
  }

  async open(url: string, signal?: AbortSignal): Promise<PageRead> {
    this.browser.touch();
    const contents = this.#window.webContents;
    let timer: NodeJS.Timeout | undefined;
    const abort = () => { if (!contents.isDestroyed()) contents.stop(); };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      await Promise.race([
        this.navigate(url),
        new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('The page took too long to load.')), browseLimits.timeoutMs); }),
      ]).catch(error => {
        // A page that started rendering is still worth reading. A page that never arrived is not.
        if (signal?.aborted || !contents.getURL() || contents.getURL() === 'about:blank') {
          throw error instanceof Error && /ERR_/.test(error.message) ? new Error('Orbit could not open that page.') : error;
        }
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
    await this.#settle(signal);
    return this.read();
  }

  async read(): Promise<PageRead> {
    this.browser.touch();
    const url = this.url();
    const page = await this.#window.webContents.executeJavaScript(readScript(true), false) as PageRead;
    if (!url || url !== this.url()) throw new Error('The page changed. Read it again.');
    this.preview.clear();
    this.#revision = randomUUID();
    this.#readUrl = url;
    this.#controls = Array.isArray(page.controls) ? page.controls.slice(0, browseLimits.controls) : [];
    const tabs = this.browser.list();
    return { url: String(page.url).slice(0, 2048), title: String(page.title ?? ''), text: String(page.text ?? ''),
      links: [], controls: this.#controls, ...(tabs ? { tabs } : {}) };
  }

  /** The control a number names in the last reading, as the approval card shows it. */
  control(ref: number) {
    if (!Number.isSafeInteger(ref) || ref < 1 || ref > browseLimits.controls || this.url() !== this.#readUrl) return undefined;
    return this.#controls.find(control => control.ref === ref);
  }
  url() { return this.#window.isDestroyed() ? '' : this.#window.webContents.getURL(); }
  title() { return this.#window.isDestroyed() ? '' : this.#window.webContents.getTitle(); }

  async act(action: BrowserAction, ref: number | undefined, text: string, submit: boolean, expected: string | undefined, signal?: AbortSignal): Promise<PageRead> {
    this.browser.touch();
    const contents = this.#window.webContents;
    signal?.throwIfAborted();
    if (action === 'wait') {
      // Wait for some words to appear, or a few seconds when none are given, without touching the page.
      const deadline = Date.now() + (text ? browseLimits.waitMs : 3000);
      const wanted = JSON.stringify(text.trim().toLowerCase().slice(0, 200));
      while (Date.now() < deadline) {
        signal?.throwIfAborted();
        if (text && await contents.executeJavaScript(`(document.body?.innerText || '').toLowerCase().includes(${wanted})`, false)) break;
        await wait(250);
      }
    } else if (action === 'scroll_down' || action === 'scroll_up') {
      await contents.executeJavaScript(`window.scrollBy(0, ${action === 'scroll_down' ? '' : '-'}Math.round(innerHeight * 0.8))`, false);
    } else if (action === 'back') {
      if (!contents.navigationHistory.canGoBack()) throw new Error('There is no earlier page in this task.');
      contents.navigationHistory.goBack();
    } else {
      const control = ref === undefined ? undefined : this.control(ref);
      // The owner approved this exact control. If the page moved on since, nothing happens.
      const changed = () => new Error('The page changed since it was read. Read it again before acting.');
      if (!control || controlKey(control, this.url(), action, text, submit) !== expected) throw changed();
      const check = () => {
        signal?.throwIfAborted();
        if (this.control(control.ref) !== control) throw changed();
      };
      const problem = actionProblem(action, control);
      if (problem) throw new Error(problem);
      const place = await contents.executeJavaScript(locate(control.ref), false) as { x: number; y: number; reachable: boolean } | undefined;
      check();
      if (!place) throw changed();
      const target = `document.querySelector('[data-orbit-ref="${control.ref}"]')`;
      if (action === 'select') {
        const options = await contents.executeJavaScript(`[...${target}.options].map(option => ({ label: (option.label || option.innerText || '').trim(), value: option.value, off: option.disabled || option.hidden }))`, false) as { label: string; value: string; off: boolean }[];
        check();
        const index = matchOption(options.map(option => option.off ? { label: '', value: '' } : option), text);
        if (index === undefined) throw new Error('That menu has no single choice matching "' + text.slice(0, 80) + '". Its choices: ' + options.filter(option => !option.off).map(option => option.label).slice(0, 25).join(', '));
        // Set it the way a person's choice would, so the page's own scripts see the change.
        await contents.executeJavaScript(`(() => { const element = ${target}; element.focus(); element.selectedIndex = ${index};
          element.dispatchEvent(new Event('input', { bubbles: true })); element.dispatchEvent(new Event('change', { bubbles: true })); })()`, false);
      } else if (action === 'type' && dateFieldFormats[control.kind]) {
        // Date pickers drawn by the system can't be typed into reliably. Set the value directly, as the field's own picker would.
        const accepted = await contents.executeJavaScript(`(() => { const element = ${target}; element.focus();
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, ${JSON.stringify(text.trim())});
          element.dispatchEvent(new Event('input', { bubbles: true })); element.dispatchEvent(new Event('change', { bubbles: true }));
          element.blur(); return element.value; })()`, false) as string;
        if (accepted !== text.trim()) throw new Error('That field takes a ' + control.kind.replace(' field', '') + ' written as ' + dateFieldFormats[control.kind] + '.');
      } else if (action === 'click') {
        if (place.reachable) {
          for (const type of ['mouseMove', 'mouseDown', 'mouseUp'] as const) {
            contents.sendInputEvent({ type, x: place.x, y: place.y, button: 'left', clickCount: 1 });
          }
        } else {
          // Something covers the control, such as a banner. Click the control itself.
          await contents.executeJavaScript(`document.querySelector('[data-orbit-ref="${control.ref}"]')?.click()`, false);
        }
      } else {
        await contents.executeJavaScript(`(() => { const element = document.querySelector('[data-orbit-ref="${control.ref}"]');
          element.focus(); if ('value' in element) { element.select?.(); } else { document.execCommand('selectAll'); } })()`, false);
        check();
        await contents.insertText(text);
        if (submit) {
          check();
          contents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
          contents.sendInputEvent({ type: 'char', keyCode: '\r' });
          contents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
        }
      }
    }
    await this.#settle(signal);
    return this.read();
  }

  destroy() {
    this.preview.clear();
    if (!this.#window.isDestroyed()) this.#window.destroy();
  }
}

export { controlKey } from './browse';

const browsers = new Map<string, TaskBrowser>();
const opening = new Map<string, AbortController>();

/** Stop or revocation can arrive while a host is still resolving, before there is any tab to close. */
async function resolvePage(owner: string, url: string, operation?: AbortSignal) {
  operation?.throwIfAborted();
  opening.get(owner)?.abort();
  const pending = new AbortController();
  opening.set(owner, pending);
  const timer = AbortSignal.timeout(browseLimits.networkMs);
  const signal = AbortSignal.any([pending.signal, timer, ...(operation ? [operation] : [])]);
  let cancel!: () => void;
  const stopped = new Promise<never>((_, reject) => {
    cancel = () => reject(new Error(timer.aborted ? 'Finding that site took too long.' : 'Opening the page stopped.'));
    signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    await Promise.race([checkHost(url), stopped]);
    signal.throwIfAborted();
    return pending;
  } catch (error) {
    if (opening.get(owner) === pending) opening.delete(owner);
    throw error;
  } finally { signal.removeEventListener('abort', cancel); }
}

/** Opens a page in this task's private browser, in its current tab or a new one, making the browser if needed. */
export async function openPage(owner: string, address: string, signal?: AbortSignal, newTab = false): Promise<PageRead> {
  const checked = checkBrowseUrl(address);
  if ('error' in checked) throw new Error(checked.error);
  const pending = await resolvePage(owner, checked.url, signal);
  if (opening.get(owner) !== pending || pending.signal.aborted) throw new Error('Opening the page stopped.');
  opening.delete(owner);
  signal?.throwIfAborted();
  let browser = browsers.get(owner);
  if (!browser || browser.closed) {
    // Only a few tasks keep a browser open at once. The oldest closes first.
    while (browsers.size >= browseLimits.sessions) browsers.values().next().value?.close();
    const made: TaskBrowser = new TaskBrowser(() => { if (browsers.get(owner) === made) browsers.delete(owner); });
    browsers.set(owner, made);
    browser = made;
  }
  const tab = newTab || !browser.tabs.length ? browser.newTab() : browser.tab();
  return tab.open(checked.url, signal);
}

/** The tab a task is looking at, if it has a page open. */
export function openedPage(owner: string) {
  const browser = browsers.get(owner);
  return browser && !browser.closed ? browser.tab() : undefined;
}

/** Acts on the task's current tab and reads it again. Closing the last tab returns undefined. */
export async function actOnPage(owner: string, action: BrowserAction, ref: number | undefined, text: string, submit: boolean,
  expected: string | undefined, signal?: AbortSignal, tab?: number): Promise<PageRead | undefined> {
  signal?.throwIfAborted();
  const browser = browsers.get(owner);
  if (!browser || browser.closed || !browser.tab()) throw new Error('No page is open in this task. Open one with browse_page first.');
  browser.touch();
  if (action === 'screenshot') throw new Error('Preview and share a screenshot on the PC.');
  if (action === 'switch_tab') { browser.switchTo(tab ?? 0); return browser.tab().read(); }
  if (action === 'close') {
    browser.closeTab();
    return browser.closed ? undefined : browser.tab().read();
  }
  return browser.tab().act(action, ref, text, submit, expected, signal);
}

/** Closes a task's browser and all its tabs. */
export function closePages(owner: string) {
  opening.get(owner)?.abort();
  opening.delete(owner);
  browsers.get(owner)?.close();
}

export function closeAllPages() {
  for (const pending of opening.values()) pending.abort();
  opening.clear();
  for (const browser of [...browsers.values()]) browser.close();
}
