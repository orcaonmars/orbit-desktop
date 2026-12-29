import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DriveDraftsPanel } from '../src/ui/drive-drafts';

function render(enabled: boolean, draft = '', saved = false) {
  return renderToStaticMarkup(<DriveDraftsPanel enabled={enabled} draft={draft} busy={false} onLoad={() => {}}
    values={saved ? [{ name: 'Export', goal: 'Find the export menu' }] : []}/>);
}

it('explains how to save the first request from each step', () => {
  expect(render(false)).toContain('Enable Drive above to enter your first request.');
  expect(render(true, '  ')).toContain('Enter a request above and give it a name here.');
  expect(render(true, 'Find the export menu')).toContain('Name this request to save it for later.');
  expect(render(false)).not.toContain('Loading a saved request');
  expect(render(true)).not.toContain('Enable Drive');
});

it('keeps the dry run reminder and the controls for saved requests', () => {
  const html = render(false, '', true);
  expect(html).toContain('Loading a saved request only fills in a dry run.');
  expect(html).toContain('Load Export as a dry run');
  expect(html).toContain('Remove saved draft Export');
  expect(html).not.toContain('first request');
});
