import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Attachment, Connection } from '../src/shared';
import { ChangePreview } from '../src/ui/diff';
import { BranchArrows } from '../src/ui/message-actions';
import { ModelMenu } from '../src/ui/model-menu';
import { Onboarding } from '../src/ui/onboarding';
import { Palette } from '../src/ui/palette';
import { ImageViewer } from '../src/ui/image-viewer';
import { AttachmentList } from '../src/ui/uploads';
import { WhatsNew } from '../src/ui/whats-new';

const noop = () => {};
const image: Attachment = { id: 'a1', kind: 'image', name: 'photo.png', size: 2048, mime: 'image/png', width: 10, height: 10 };
const connection = { id: 'c1', name: 'Local', kind: 'ollama', model: 'small' } as unknown as Connection;

function buttons(markup: string) {
  return [...markup.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map(([, attrs, body]) => ({ attrs, body }));
}

function unlabeled(markup: string) {
  return buttons(markup).filter(({ attrs, body }) =>
    !/\saria-label(?:ledby)?="[^"]+"/.test(attrs) && !body.replace(/<[^>]*>/g, '').trim());
}

const screens: [string, ReactElement][] = [
  ['onboarding', <Onboarding connections={[]} onFinish={noop} onSkip={noop}/>],
  ['model menu', <ModelMenu connections={[connection]} selected={connection} open toggle={noop} choose={noop} settings={noop}/>],
  ['branch arrows', <BranchArrows siblings={['a', 'b']} id="a" onMove={noop} disabled={false}/>],
  ['attachments', <AttachmentList rows={[{ key: 'k', name: 'photo.png', file: image }]} remove={noop} open={noop}/>],
  ['image viewer', <ImageViewer file={image} close={noop} save={noop}/>],
  ['palette', <Palette actions={[{ label: 'New chat', icon: 'plus', run: noop }]} chats={[]} openChat={noop} close={noop}/>],
  ['whats new', <WhatsNew carriedSettings close={noop}/>],
];

describe('screen reader names', () => {
  it.each(screens)('gives every button in %s a name', (_, element) => {
    const markup = renderToStaticMarkup(element);
    expect(buttons(markup).length).toBeGreaterThan(0);
    expect(unlabeled(markup)).toEqual([]);
  });

  it('marks dialogs as modal and names them', () => {
    for (const element of [<ImageViewer file={image} close={noop} save={noop}/>, <WhatsNew carriedSettings close={noop}/>,
      <Palette actions={[]} chats={[]} openChat={noop} close={noop}/>]) {
      const markup = renderToStaticMarkup(element);
      expect(markup).toMatch(/role="dialog"[^>]*aria-modal="true"|aria-modal="true"[^>]*role="dialog"/);
      expect(markup).toMatch(/role="dialog"[^>]*aria-label(?:ledby)?="[^"]+"/);
    }
  });

  it('reports whether the model menu is open', () => {
    const closed = renderToStaticMarkup(<ModelMenu connections={[]} open={false} toggle={noop} choose={noop} settings={noop}/>);
    expect(closed).toContain('aria-expanded="false"');
    const open = renderToStaticMarkup(<ModelMenu connections={[connection]} open toggle={noop} choose={noop} settings={noop}/>);
    expect(open).toContain('aria-expanded="true"');
    expect(open).toMatch(/role="group" aria-label="Models"/);
  });

  it('reads the full name of a shortened upload', () => {
    const name = 'quarterly-planning-notes-final-version.pdf';
    const file: Attachment = { id: 'p1', kind: 'pdf', name, size: 4096, mime: 'application/pdf', pages: 2 };
    const markup = renderToStaticMarkup(<AttachmentList rows={[{ key: 'k', name, file }]} open={noop}/>);
    expect(markup).toContain('<span class="visually-hidden">' + name + '</span>');
    expect(markup).toMatch(/<span aria-hidden="true">[^<]*\.\.\.[^<]*<\/span>/);
  });

  it('names scrollable diff panes as regions', () => {
    const markup = renderToStaticMarkup(<ChangePreview changes={[{ path: 'a.txt', before: 'one', after: 'two' }]}/>);
    expect(markup).toMatch(/<pre[^>]*tabindex="0"[^>]*role="region"[^>]*aria-label="[^"]+"/);
    expect(markup).toContain('aria-label="added line"');
  });
});

const sources = readdirSync(resolve('src/ui'), { recursive: true, encoding: 'utf8' })
  .filter(name => name.endsWith('.tsx'))
  .map(name => [name, readFileSync(resolve('src/ui', name), 'utf8')] as const);

describe('keyboard access', () => {
  it('never uses a positive tab order', () => {
    const positive = sources.flatMap(([name, text]) =>
      [...text.matchAll(/tabIndex=\{\s*(\d+)\s*\}/g)].filter(match => Number(match[1]) > 0).map(match => name + ': ' + match[0]));
    expect(positive).toEqual([]);
  });

  it('only puts aria-label on generic containers that also have a role', () => {
    const bare = sources.flatMap(([name, text]) =>
      [...text.matchAll(/<(?:div|span|strong|small|em|b|i|code)\b[^<>]*?>/g)].map(match => match[0])
        .filter(tag => /\saria-label=/.test(tag) && !/\srole=/.test(tag))
        .map(tag => name + ': ' + tag.slice(0, 80)));
    expect(bare).toEqual([]);
  });

  it('tells screen readers which row or toggle is active', () => {
    const missing = sources.flatMap(([name, text]) =>
      [...text.matchAll(/<button\b[^<>]*?' active'[^<>]*?>/g)].map(match => match[0])
        .filter(tag => !/\saria-(?:current|pressed)=/.test(tag))
        .map(tag => name + ': ' + tag.slice(0, 80)));
    expect(missing).toEqual([]);
  });

  it('keeps focusable text panes named', () => {
    const unnamed = sources.flatMap(([name, text]) =>
      [...text.matchAll(/<(?:div|pre|section|ul)\b[^<>]*?tabIndex=\{0\}[^<>]*?>/g)].map(match => match[0])
        .filter(tag => !/\saria-label(?:ledby)?=/.test(tag))
        .map(tag => name + ': ' + tag.slice(0, 80)));
    expect(unnamed).toEqual([]);
  });
});

describe('focus rings', () => {
  const css = readFileSync(resolve('src/ui/theme.css'), 'utf8');

  it('draws the same visible ring on everything that takes focus', () => {
    const ring = 'box-shadow:0 0 0 1px var(--bg), 0 0 0 3px var(--accent);';
    expect(css).toContain('\n:root :focus-visible { outline:none; ' + ring + ' }');
    // One rule draws the ring. The other one keeps it on a decision that was focused without the keyboard.
    expect(css.split(ring)).toHaveLength(3);
    expect(css).toContain('\n.approval-actions button:focus { ' + ring);
    // A surface that clips its own edge draws the ring inside. The other line marks a setting a button led to, without focus.
    expect(css.match(/^.*outline:2px solid var\(--accent\).*$/gm)).toEqual([expect.stringContaining('outline-offset:-2px'), expect.stringMatching(/^\[data-flash\]/)]);
  });

  it('removes the outline only where the ring replaces it', () => {
    expect(css.match(/^.*outline:\s*(?:none|0)\s*[;}].*$/gm)).toEqual([expect.stringMatching(/^:root :focus-visible \{ outline:none; box-shadow:/)]);
  });

  it('keeps a focus outline in high contrast mode', () => {
    expect(css).toMatch(/@media ?\(forced-colors: ?active\) \{(?:(?!@media)[\s\S])*\n  :root :focus-visible[^{]*\{[^}]*outline:3px solid Highlight/);
  });
});
