import { expect, it } from 'vitest';
import { CanvasPreviews, previewCsp } from '../src/main/canvas-preview';
import { canvasVersions, codeCanvases, latestCanvas } from '../src/ui/canvas-content';
import type { Message } from '../src/shared';

it('serves the exact known preview ID with its exact offline CSP and no cache', async () => {
  const previews = new CanvasPreviews();
  const body = '<h1>Local preview</h1>';
  const id = previews.add(body);
  expect(id).toMatch(/^[a-f0-9]{32}$/);
  const valid = 'orbit-preview://' + id + '/';
  const response = previews.handle(valid);
  expect(response.status).toBe(200);
  expect(await response.text()).toBe(body);
  expect(response.headers.get('content-security-policy')).toBe(previewCsp);
  expect(previewCsp).toBe("default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'");
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('x-dns-prefetch-control')).toBe('off');
  for (const suffix of ['?t=1', 'unknown', '%2e%2e', '/', '#section']) {
    expect(previews.handle(valid + suffix).status).toBe(404);
  }
  expect(previews.handle('orbit-preview://' + '0'.repeat(32) + '/').status).toBe(404);
  expect(previews.handle(valid, 'POST').status).toBe(404);
  expect(previews.has(valid)).toBe(true);
  previews.delete(id);
  expect(previews.handle(valid).status).toBe(404);
});

const fence = String.fromCharCode(96).repeat(3);
const code = (tag: string, source: string) => fence + tag + '\n' + source + '\n' + fence;
const response = (id: string, text: string): Message => ({ id, text, role: 'assistant' });

it('detects filename metadata and tracks later code versions, not unrelated blocks', () => {
  const old = response('a', code('html file="page.html"', '<h1>One</h1>'));
  const latest = response('b', code('html page.html', '<h1>Two</h1>'));
  const other = response('c', code('html other.html', '<h1>Other</h1>'));
  const item = codeCanvases(old.text)[0];
  expect(item).toMatchObject({ fileName: 'page.html', kind: 'page' });
  expect(canvasVersions([old, latest, other], item).map(version => version.source)).toEqual(['<h1>One</h1>', '<h1>Two</h1>']);
  expect(latestCanvas([old, latest, other])?.fileName).toBe('other.html');
});

it('matches anonymous blocks by language and first line', () => {
  const old = response('a', code('js', 'function demo() {\n  return 1;\n}'));
  const next = response('b', code('js', 'function demo() {\n  return 2;\n}'));
  const different = response('c', code('ts', 'function demo() {\n  return 3;\n}'));
  expect(canvasVersions([old, next, different], codeCanvases(old.text)[0])).toHaveLength(2);
});
