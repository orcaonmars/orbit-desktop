import katexCss from 'katex/dist/katex.min.css?inline';
import type { Drawers } from '../diagram/page';
import type { DrawingKind } from '../shared';
import { documentHtml, formulaHtml } from './html';
import type { Picture } from './read';
import type { DocumentJob, DocumentResult } from './types';
import { documentWord } from './word';

declare global { interface Window { orbitDocument?: Promise<DocumentResult> } }

// Runs on a page of its own with no network, no Pagoda access and nothing on screen (src/main/document-maker.ts).
// The scripts that draw, if the document needs them, come after this one and add themselves here.
const drawers: Drawers = window.orbitDrawers = {};
const job = JSON.parse(document.getElementById('job')!.textContent!) as DocumentJob;
let missing = 0;
const style = document.createElement('style');
style.textContent = katexCss;
document.head.append(style);

/** A drawing as a picture. It is made on its own, so its names and styles can't meet those of another one. */
async function drawn(kind: DrawingKind, source: string): Promise<{ address: string; width: number; height: number } | undefined> {
  try {
    const { svg } = await drawers[kind]!(source, false);
    const box = svg.viewBox.baseVal;
    const width = Math.ceil(box?.width || svg.width.baseVal.value), height = Math.ceil(box?.height || svg.height.baseVal.value);
    if (!(width > 0 && height > 0)) throw new Error('The drawing is empty.');
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    svg.style.maxWidth = '';
    return { address: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg)), width, height };
  } catch {
    missing++;
    return undefined;
  }
}

async function png(address: string, width: number, height: number): Promise<Picture> {
  const image = new Image(width, height);
  image.src = address;
  await image.decode();
  // Three times the size on paper, unless that is more than a canvas can hold.
  const scale = Math.min(3, 8000 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/png'));
  if (!blob) throw new Error('The picture could not be made.');
  return { png: new Uint8Array(await blob.arrayBuffer()), width, height };
}

/** For a formula Word has no equation for: KaTeX draws it, and Word gets the picture. */
async function formulaPicture(source: string, display: boolean): Promise<Picture | undefined> {
  const box = document.createElement('div');
  box.style.cssText = 'position:absolute;left:0;top:0;padding:2px;width:max-content;font-size:14px;color:#15181B';
  try {
    box.innerHTML = formulaHtml(source, display);
    document.body.append(box);
    // A font only starts to load once something is laid out with it.
    void box.offsetHeight;
    await document.fonts.ready;
    const width = Math.ceil(box.offsetWidth), height = Math.ceil(box.offsetHeight);
    const body = new XMLSerializer().serializeToString(box);
    return await png('data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height
      + '"><style>' + katexCss.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</style><foreignObject width="100%" height="100%">' + body + '</foreignObject></svg>'), width, height);
  } catch {
    return undefined;
  } finally { box.remove(); }
}

async function print(): Promise<DocumentResult> {
  const page = document.getElementById('page')!;
  // documentHtml leaves no HTML from the document in here, and the page's policy allows no other script.
  page.innerHTML = await documentHtml(job.heading, job.markdown);
  for (const figure of page.querySelectorAll<HTMLElement>('figure[data-drawing]')) {
    const kind = figure.dataset.drawing as DrawingKind, source = figure.textContent!.trim();
    const result = await drawn(kind, source);
    if (!result) continue;
    const image = new Image(result.width, result.height);
    image.alt = job.words[kind] + ': ' + source;
    image.src = result.address;
    await image.decode();
    figure.replaceChildren(image);
  }
  void page.offsetHeight;
  await document.fonts.ready;
  return { missing };
}

async function write(): Promise<DocumentResult> {
  const bytes = await documentWord(job, {
    drawing: async (kind, source) => {
      const result = await drawn(kind, source);
      return result && png(result.address, result.width, result.height);
    },
    formula: formulaPicture,
  });
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return { missing, data: btoa(text) };
}

addEventListener('load', () => { window.orbitDocument = job.format === 'pdf' ? print() : write(); });
