import { BrowserWindow, session } from 'electron';
import type { DocumentJob, DocumentResult } from '../docgen/types';
import { CanvasPreviews } from './canvas-preview';
import { documentPage, documentScripts } from './document-page';

export const documentLimit = 2_000_000;
const pages = new CanvasPreviews();
let prepared = false;

/** A session of its own, kept in memory. It can load the one page it was made for and nothing else. */
function documentSession() {
  const own = session.fromPartition('orbit-document');
  if (prepared) return own;
  prepared = true;
  own.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  own.setPermissionCheckHandler(() => false);
  own.on('will-download', event => event.preventDefault());
  own.webRequest.onBeforeRequest((details, done) => done({ cancel: !pages.has(details.url) && !details.url.startsWith('data:') }));
  own.protocol.handle('orbit-preview', request => pages.handle(request.url, request.method));
  return own;
}

let last: Promise<unknown> = Promise.resolve();
/** Makes a PDF or a Word file from Markdown, or a deck or a workbook from its JSON, one at a time, in a hidden window that is always closed again. */
export function makeDocument(job: DocumentJob, options: { dist?: string; timeout?: number } = {}): Promise<{ data: Buffer; missing: number }> {
  if (job.markdown.length > documentLimit) return Promise.reject(new Error('This is too long for one file. Save a shorter part.'));
  const next = last.then(() => make(job, options));
  last = next.catch(() => undefined);
  return next;
}

async function make(job: DocumentJob, { dist, timeout = 90_000 }: { dist?: string; timeout?: number }) {
  const { body, csp } = documentPage(job, await documentScripts(job, dist));
  const id = pages.add(body, csp);
  const window = new BrowserWindow({ show: false, width: 794, height: 1123, skipTaskbar: true, webPreferences: {
    session: documentSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, devTools: false,
    spellcheck: false, backgroundThrottling: false,
  } });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { webContents } = window;
    webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    webContents.on('will-navigate', event => event.preventDefault());
    const stopped = new Promise<never>((_resolve, reject) => {
      const fail = () => reject(new Error('Pagoda couldn’t make this file. Try again, or save a shorter part.'));
      timer = setTimeout(fail, timeout);
      webContents.once('render-process-gone', fail);
      window.once('closed', fail);
    });
    stopped.catch(() => undefined);
    const work = async () => {
      await window.loadURL('orbit-preview://' + id + '/');
      const result = await webContents.executeJavaScript('window.orbitDocument') as DocumentResult;
      if (job.format !== 'pdf') return { data: Buffer.from(result.data ?? '', 'base64'), missing: result.missing };
      const data = await webContents.printToPDF({
        pageSize: 'A4', printBackground: true, generateTaggedPDF: true, generateDocumentOutline: true,
        margins: { top: .8, bottom: .8, left: .85, right: .85 },
        displayHeaderFooter: true, headerTemplate: '<span></span>',
        footerTemplate: '<div style="width:100%;text-align:center;color:#5F666E;font:8pt \'Segoe UI\',system-ui,sans-serif"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
      });
      return { data, missing: result.missing };
    };
    const running = work();
    running.catch(() => undefined);
    const made = await Promise.race([running, stopped]);
    if (!made.data.length) throw new Error('Pagoda couldn’t make this file. Try again, or save a shorter part.');
    return made;
  } finally {
    clearTimeout(timer);
    pages.delete(id);
    if (!window.isDestroyed()) window.destroy();
  }
}
