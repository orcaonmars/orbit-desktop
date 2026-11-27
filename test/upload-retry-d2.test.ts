import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AttachmentList } from '../src/ui/uploads';

describe('D2 upload review states', () => {
  it('offers an explicit retry for a failed user-selected file and preserves its error', () => {
    const chosen = new File(['sample'], 'data.txt', { type: 'text/plain' });
    const html = renderToStaticMarkup(createElement(AttachmentList, {
      rows: [{ key: 'one', name: chosen.name, source: chosen, error: 'Cannot read file' }],
      retry: () => {}, remove: () => {}, open: () => {},
    }));
    expect(html).toContain('Cannot read file');
    expect(html).toContain('aria-label="Retry data.txt"');
    expect(html).toContain('aria-label="Remove data.txt"');
  });
  it('distinguishes preparing from extraction and does not expose a retry for successful files', () => {
    const selected = new File(['sample'], 'data.txt');
    const html = renderToStaticMarkup(createElement(AttachmentList, {
      rows: [
        { key: 'reading', name: 'image.png', source: selected, stage: 'reading' as const },
        { key: 'processing', name: 'report.pdf', source: selected, stage: 'processing' as const },
        { key: 'ready', name: 'done.txt', file: {
          id: 'one', kind: 'text' as const, name: 'done.txt', size: 5, mime: 'text/plain',
        } },
      ],
      retry: () => {}, open: () => {},
    }));
    expect(html).toContain('Preparing file');
    expect(html).toContain('Extracting file');
    expect(html).not.toContain('aria-label="Retry done.txt"');
  });
});
