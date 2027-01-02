import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { projectColors, type Attachment, type Project, type Thread } from '../src/shared';
import { ProjectColors, ProjectPage, projectHint } from '../src/ui/projects';
import { AttachmentList, DropOverlay, imageUrl, SentAttachments } from '../src/ui/uploads';

const noop = () => {};
const count = (html: string, needle: string) => html.split(needle).length - 1;

const file = (id: string, extra: Partial<Attachment> = {}): Attachment =>
  ({ id, kind: 'text', name: id + '.txt', size: 2048, mime: 'text/plain', ...extra });
const project = (extra: Partial<Project> = {}): Project =>
  ({ id: 'p1', name: 'Thesis', color: 'tide', instructions: 'Cite sources.', files: [], created: 1, updated: 1, ...extra });
const chat = (id: string, title: string): Thread => ({ id, title, mode: 'chat', updated: 1, messages: [] });

function page(value: Project, chats: Thread[] = []) {
  return renderToStaticMarkup(<ProjectPage project={value} chats={chats} update={noop} openChat={noop} openFile={noop} deleteProject={noop}/>);
}

describe('ProjectColors', () => {
  it('offers every project color and presses only the chosen one', () => {
    const html = renderToStaticMarkup(<ProjectColors value="ember" change={noop}/>);
    expect(count(html, 'data-swatch=')).toBe(projectColors.length);
    expect(count(html, 'aria-pressed="true"')).toBe(1);
    expect(html).toContain('data-swatch="ember" aria-pressed="true"><i aria-hidden="true"></i>Ember</button>');
    expect(html).toContain('<i aria-hidden="true"></i>Stone</button>');
  });
});

describe('ProjectPage', () => {
  it('fills the form from the project and enables saving', () => {
    const html = page(project());
    expect(html).toContain('<h1>Thesis</h1>');
    expect(html).toMatch(/<input aria-required="true" maxLength="100" value="Thesis"\/>/);
    expect(html).toContain('>Cite sources.</textarea>');
    expect(html).toContain('placeholder="' + projectHint.replace(/"/g, '&quot;').replace(/'/g, '&#x27;') + '"');
    expect(html).toContain('<button class="primary">Save</button>');
    expect(html).toContain('data-swatch="tide" aria-pressed="true"');
  });

  it('keeps Save available when the name is blank so submitting can point at the name field', () => {
    expect(page(project({ name: '   ' }))).toContain('<button class="primary">Save</button>');
  });

  it('lists the project files and chats', () => {
    const html = page(project({ files: [file('outline'), file('sources', { kind: 'pdf', name: 'sources.pdf', mime: 'application/pdf', pages: 3 })] }),
      [chat('c1', 'Chapter one'), chat('c2', 'Chapter two')]);
    expect(count(html, 'class="upload-item"')).toBe(2);
    expect(html).toContain('aria-label="Remove outline.txt"');
    expect(html).toContain('<small>PDF · 3 pages</small>');
    expect(html).toContain('>Chapter one</button>');
    expect(count(html, 'class="sidebar-row"')).toBe(2);
    expect(html).not.toContain('No files yet.');
    expect(html).not.toContain('No chats in this project yet.');
  });

  it('stops adding files at twenty', () => {
    const full = page(project({ files: Array.from({ length: 20 }, (_, index) => file('f' + index)) }));
    expect(full).toMatch(/<button type="button" class="secondary" disabled="">.*?Add files<\/button>/);
    const room = page(project({ files: Array.from({ length: 19 }, (_, index) => file('f' + index)) }));
    expect(room).not.toContain('disabled=""');
    expect(room).toMatch(/<button type="button" class="secondary"><svg[^]*?Add files<\/button>/);
  });
});

describe('AttachmentList', () => {
  it('renders nothing for no rows', () => {
    expect(renderToStaticMarkup(<AttachmentList rows={[]} open={noop}/>)).toBe('');
  });

  it('describes each finished file by type and size', () => {
    const html = renderToStaticMarkup(<AttachmentList open={noop} rows={[
      { key: 'a', name: 'data.csv', file: file('a', { name: 'data.csv', size: 500 }) },
      { key: 'b', name: 'letter.docx', file: file('b', { kind: 'docx', name: 'letter.docx', size: 3 * 1024 * 1024 }) },
      { key: 'c', name: 'one.pdf', file: file('c', { kind: 'pdf', name: 'one.pdf', pages: 1 }) },
    ]}/>);
    expect(html).toContain('<span class="upload-tile" data-type="Sheet">Sheet</span>');
    expect(html).toContain('<small>Sheet · 1 KB</small>');
    expect(html).toContain('<small>Word · 3.0 MB</small>');
    expect(html).toContain('<small>PDF · 1 page</small>');
    expect(html).not.toContain('remove-upload');
  });

  it('says when only the first pages of a long PDF were added', () => {
    const html = renderToStaticMarkup(<AttachmentList open={noop} rows={[
      { key: 'a', name: 'book.pdf', file: file('a', { kind: 'pdf', name: 'book.pdf', pages: 50, truncated: true }) },
    ]}/>);
    expect(html).toContain('Only the first 50 pages of book.pdf were added.');
  });

  it('shows reading and extracting files as disabled with a spinner', () => {
    const html = renderToStaticMarkup(<AttachmentList open={noop} rows={[
      { key: 'a', name: 'notes.md', stage: 'reading' },
      { key: 'b', name: 'report.pdf', stage: 'processing' },
    ]}/>);
    expect(html).toContain('<small>Preparing file</small>');
    expect(html).toContain('<small>Extracting file</small>');
    expect(count(html, 'disabled=""')).toBe(2);
    expect(count(html, 'class="orbit-indicator"')).toBe(2);
  });

  it('shows an error with a retry button only when the source file is kept', () => {
    const source = new File(['x'], 'broken.txt');
    const html = renderToStaticMarkup(<AttachmentList open={noop} retry={noop} remove={noop} rows={[
      { key: 'a', name: 'broken.txt', error: 'Pagoda could not read broken.txt.', source },
      { key: 'b', name: 'eleventh.txt', error: 'You can add up to 10 files to one message.' },
    ]}/>);
    expect(html).toContain('class="upload-chip upload-error" title="Pagoda could not read broken.txt." disabled=""');
    expect(count(html, '>Retry</button>')).toBe(1);
    expect(html).toContain('aria-label="Retry broken.txt"');
    expect(count(html, 'class="remove-upload"')).toBe(2);
  });

  it('shortens long names on screen but keeps the full name for screen readers', () => {
    const name = 'a-very-long-file-name-for-the-report.txt';
    const html = renderToStaticMarkup(<AttachmentList open={noop} rows={[{ key: 'a', name, file: file('a', { name }) }]}/>);
    expect(html).toContain('<span aria-hidden="true">a-very-long-file...ort.txt</span><span class="visually-hidden">' + name + '</span>');
  });

  it('shows an image as a thumbnail, full size when it is the only sent file', () => {
    const image = file('img', { kind: 'image', name: 'photo.png', mime: 'image/png', width: 40, height: 30 });
    expect(imageUrl(image)).toBe('orbit-file://attachments/img.png');
    expect(imageUrl(image, true)).toBe('orbit-file://attachments/img.thumb.jpg');
    const single = renderToStaticMarkup(<SentAttachments files={[image]} open={noop}/>);
    expect(single).toContain('class="upload-list sent-uploads"');
    expect(single).toContain('class="upload-item upload-image single-upload"');
    expect(single).toContain('src="orbit-file://attachments/img.png"');
    const pair = renderToStaticMarkup(<SentAttachments files={[image, file('t')]} open={noop}/>);
    expect(pair).toContain('src="orbit-file://attachments/img.thumb.jpg"');
    expect(pair).not.toContain('single-upload');
  });
});

describe('DropOverlay', () => {
  it('tells the user what can be dropped', () => {
    const html = renderToStaticMarkup(<DropOverlay/>);
    expect(html).toContain('<strong>Drop files here</strong>');
    expect(html).toContain('Up to 500 photos, or 10 files and 12 MB at once. Some models read larger sets in batches.');
  });
});

it('gives the length of pasted text in characters', () => {
  const show = (name: string) => renderToStaticMarkup(<AttachmentList rows={[{ key: 'a', name, file: file('a', { name, chars: 1003 }) }]} open={noop}/>);
  expect(show('Pasted text')).toContain('<small>1,003 chars</small>');
  expect(show('notes.txt')).toContain('<small>Text · 2 KB</small>');
});
