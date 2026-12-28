import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { attachRejectionMessage } from '../src/friendly-error';
import { PreviewProblem } from '../src/ui/drawing';
import { CopyNote } from '../src/ui/copy-status';
import { AttachmentList } from '../src/ui/uploads';

const banned = /—|!/;
const noop = () => {};

describe('canvas preview that fails', () => {
  it('offers Retry when the preview can load again', () => {
    const html = renderToStaticMarkup(<PreviewProblem detail="Preview failed" retry={noop}/>);
    expect(html).toContain('role="alert"');
    expect(html).toContain("The preview couldn’t load. Choose Retry, or check the code for mistakes.");
    expect(html).toContain('title="Preview failed"');
    expect(html).toContain('>Retry</button>');
    expect(html).not.toMatch(banned);
  });

  it('leaves Retry out when there is nothing to reload', () => {
    const html = renderToStaticMarkup(<PreviewProblem/>);
    expect(html).not.toContain('<button');
    expect(html).toContain('open it again');
  });
});

describe('copy status', () => {
  it('stays quiet unless the copy failed', () => {
    expect(renderToStaticMarkup(<CopyNote state=""/>)).toBe('');
    expect(renderToStaticMarkup(<CopyNote state="done"/>)).toBe('');
    const failed = renderToStaticMarkup(<CopyNote state="failed"/>);
    expect(failed).toContain('role="status"');
    expect(failed).toContain('Couldn’t copy.');
  });
});

describe('attachments that cannot be added', () => {
  it('shows a calm line for each rejected file next to the ones that worked', () => {
    const html = renderToStaticMarkup(<AttachmentList open={noop} remove={noop} rows={[
      { key: 'a', name: 'photos', error: attachRejectionMessage('photos', 'folder') },
      { key: 'b', name: 'blank.txt', error: attachRejectionMessage('blank.txt', 'empty') },
      { key: 'c', name: 'eleventh.txt', error: attachRejectionMessage('eleventh.txt', 'too-many', 10) },
      { key: 'd', name: 'twelfth.txt', error: attachRejectionMessage('twelfth.txt', 'too-many', 10) },
    ]}/>);
    expect(html).toContain('photos is a folder. Add the files inside it instead.');
    expect(html).toContain('blank.txt is empty');
    expect(html).toContain('eleventh.txt wasn’t added');
    expect(html).toContain('twelfth.txt wasn’t added');
    expect(html.match(/upload-error/g)).toHaveLength(4);
    expect(html).not.toMatch(banned);
  });
});
