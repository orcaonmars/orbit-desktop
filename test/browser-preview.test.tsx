import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import BrowserPreviewCard from '../src/ui/browser-preview';

it('starts with no image or enabled share button, and allows an immediate rejection', () => {
  const html = renderToStaticMarkup(<BrowserPreviewCard thread="task"
    step={{ id: 'view', name: 'browser_action', params: { action: 'screenshot', site: 'charts.example' }, status: 'pending' }}
    setFeedback={() => {}} decide={() => {}}/>);
  expect(html).toContain('charts.example');
  expect(html).toContain('Preview on this PC');
  expect(html).toMatch(/<button[^>]*class="secondary" aria-keyshortcuts="3"><span>Don’t allow</);
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*><span>Share once</);
  expect(html).not.toContain('<img');
});
