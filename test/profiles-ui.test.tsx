import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ProfileMenu } from '../src/ui/profiles';

it('shows the name before the list has loaded, so the sidebar never jumps', async () => {
  let html = '';
  await act(async () => { html = renderToStaticMarkup(<ProfileMenu name="Pagoda" manage={() => undefined}/>); });
  expect(html).toContain('title="Profile: Pagoda"');
  expect(html).toContain('Manage profiles');
});
