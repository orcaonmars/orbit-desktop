import { WaitingLine, WaitingMark } from '../src/ui/waiting';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { renderReady } from './render-ready';
import { describe, expect, it } from 'vitest';
import { CopyMessage } from '../src/ui/message-actions';
import { imageName, RenderMessage, ThoughtLine } from '../src/ui/visuals';

const source = (name: string) => readFileSync(resolve('src/ui', name), 'utf8').replace(/\r\n/g, '\n');

describe('chat transcript structure', () => {
  const app = source('index.tsx');

  it('marks the message list as a named log that is busy while a reply streams', () => {
    expect(app).toMatch(/className="messages" role="log" aria-label=\{uiText\(en\.messages\)\} aria-relevant="additions"\s+aria-busy=\{Boolean\(visiblePending\)\}/);
  });

  it('names each message after who sent it', () => {
    expect(app.match(/className="user-row" role="article" aria-label=\{uiText\(en\.you\)\}/g)?.length).toBe(2);
    expect(app).toContain('aria-label={[message.model ?? thread?.model ?? connection?.model ?? \'Orbit\', message.provider].filter(Boolean).join(\', \')}');
    expect(app).toMatch(/className="assistant-row" role="article" aria-busy="true"\s+aria-label=\{thread\?\.model \?\? connection\?\.model \?\? uiText\(en\.orbit\)\}/);
  });

  it('names message copy buttons with what they copy', () => {
    expect(app).toContain('<CopyMessage text={message.text} label={uiText(en.copy_message)}/>');
    expect(app).toContain('<CopyMessage text={message.text} label={uiText(en.copy_reply)}/>');
    expect(app).not.toMatch(/<CopyMessage text=\{message\.text\}\/>/);
  });

  it('keeps jump to latest a named button and moves focus to the newest message', () => {
    expect(app).toMatch(/<button type="button" className="jump-latest" aria-label=\{uiText\(en\.jump_to_latest_message\)\}/);
    const jump = app.slice(app.indexOf('function jumpToLatest()'), app.indexOf('function showOlder()'));
    expect(jump).toContain("querySelectorAll<HTMLElement>('[data-message-id]')");
    expect(jump).toContain('focus({ preventScroll: true })');
  });
});

describe('copy buttons', () => {
  it('names the message copy button and holds an empty polite status for "Copied"', () => {
    const html = renderToStaticMarkup(<CopyMessage text="hello" label="Copy reply"/>);
    expect(html).toContain('aria-label="Copy reply"');
    expect(html).toMatch(/<span class="visually-hidden" role="status" aria-live="polite"><\/span>/);
    expect(html).not.toContain('hello');
  });

  it('names code block copy buttons after the language and announces through a hidden status', async () => {
    const html = await renderReady(<RenderMessage text={'```python\nprint(1)\n```'}/>);
    expect(html).toContain('aria-label="Copy python code"');
    expect(html).toMatch(/<span class="visually-hidden" role="status" aria-live="polite"><\/span>/);
    const plain = await renderReady(<RenderMessage text={'```\nplain\n```'}/>);
    expect(plain).toContain('aria-label="Copy code"');
  });

  it('keeps the table copy name matching its visible text', async () => {
    const html = await renderReady(<RenderMessage text={'| a | b |\n| - | - |\n| 1 | 2 |'}/>);
    expect(html).toContain('aria-label="Copy as CSV"');
    expect(html).toContain('role="status"');
  });

  it('has a visually hidden utility class in the theme', () => {
    expect(source('theme.css')).toMatch(/\.visually-hidden \{[^}]*clip-path:inset\(50%\)/);
  });
});

describe('reasoning disclosure', () => {
  it('uses a collapsed button with aria-expanded that controls the reasoning text', () => {
    const html = renderToStaticMarkup(<ThoughtLine text="step one" milliseconds={4000}/>);
    expect(html).not.toContain('<details');
    expect(html).not.toContain('<summary');
    const button = html.match(/<button[^>]*>/)?.[0] ?? '';
    expect(button).toContain('type="button"');
    expect(button).toContain('aria-expanded="false"');
    const controls = button.match(/aria-controls="([^"]+)"/)?.[1];
    expect(controls).toBeTruthy();
    expect(html).toContain('id="' + controls + '"');
    expect(html).toMatch(/class="thought-text scroll" hidden=""/);
    expect(html).toContain('Thought for 4 seconds');
  });

  it('shows no toggle and one live region while still thinking', () => {
    const html = renderToStaticMarkup(<><WaitingMark run={{}} writing/><WaitingLine run={{}} shown/></>);
    expect(html).not.toContain('<button');
    expect(html.match(/role="status"/g)).toHaveLength(1);
  });
});

describe('Markdown links and images', () => {
  it('links only https addresses, which open after a confirm that shows the real address', async () => {
    const html = await renderReady(<RenderMessage text="[docs](https://example.com/docs)"/>);
    expect(html).toContain('<a class="text-link" href="https://example.com/docs" title="https://example.com/docs" draggable="false">docs</a>');
    for (const unsafe of ['http://example.com', 'javascript:alert(1)', 'file:///C:/secret.txt']) {
      const plain = await renderReady(<RenderMessage text={'[x](' + unsafe + ')'}/>);
      expect(plain).not.toContain('<a ');
      expect(plain).not.toContain('href=');
    }
  });

  it('describes images by alt text, then by file name', async () => {
    expect(await renderReady(<RenderMessage text="![chart of sales](https://example.com/a.png)"/>)).toContain('chart of sales');
    expect(await renderReady(<RenderMessage text="![](https://example.com/img/sales%20chart.png?size=2)"/>)).toContain('sales chart.png');
    expect(imageName('')).toBe('');
    expect(imageName(undefined)).toBe('');
    expect(imageName('photo.jpg#top')).toBe('photo.jpg');
    expect(imageName('https://example.com/bad%E0%A4%A.png')).toBe('bad%E0%A4%A.png');
  });
});
