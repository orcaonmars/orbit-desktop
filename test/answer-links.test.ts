import { expect, it } from 'vitest';
import { answerLink } from '../src/answer-links';

it('opens only plain https links and shows the real address', () => {
  expect(answerLink('https://example.com/a b')).toBe('https://example.com/a%20b');
  expect(answerLink('https://bücher.example/')).toBe('https://xn--bcher-kva.example/');
  for (const bad of ['http://example.com', 'javascript:alert(1)', 'file:///C:/x', 'mailto:a@b.c', 'https://user:pw@example.com',
    'orbit://x', '/relative', '', undefined, 3, 'https://' + 'a'.repeat(2050)]) expect(answerLink(bad), String(bad)).toBeUndefined();
});
