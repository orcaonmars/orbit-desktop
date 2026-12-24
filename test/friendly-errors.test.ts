import { expect, it } from 'vitest';
import { connectionSettings, friendlyError, networkErrorMessage, statusMessage } from '../src/friendly-error';

const banned = /\u2014|!/;

it.each([
  [401, 'OpenAI turned down the API key. Check it in Settings > Model connection.'],
  [403, 'OpenAI turned down the API key. Check it in Settings > Model connection.'],
  [404, "Couldn’t find the model server at that address. Check the address and model in Settings > Model connection."],
  [408, 'OpenAI took too long to respond. Try again in a moment.'],
  [429, "OpenAI says you’ve hit a limit. Wait a minute, then try again."],
  [500, 'OpenAI is unavailable right now. Try again later.'],
  [503, 'OpenAI is unavailable right now. Try again later.'],
  [504, 'OpenAI took too long to respond. Try again in a moment.'],
  [400, 'OpenAI rejected the request. Check the model in Settings > Model connection.'],
])('explains HTTP %i calmly', (status, message) => {
  expect(statusMessage(status, 'OpenAI')).toBe(message);
  expect(message).not.toMatch(banned);
});

it('names the real Settings section', () => {
  expect(connectionSettings).toBe('Settings > Model connection');
});

it('explains a local server that is not running and keeps the raw text as detail', () => {
  const raw = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1234'), { code: 'ECONNREFUSED' }) });
  const result = friendlyError(raw, 'LM Studio');
  expect(result.message).toBe('Nothing answered at LM Studio. If it runs on this PC, start it, then try again.');
  expect(result.detail).toBe('fetch failed');
  expect(friendlyError('connect ECONNREFUSED 127.0.0.1:11434', 'Ollama').message).toContain('Nothing answered at Ollama.');
});

it('explains timeouts, lost networks and bare fetch failures', () => {
  expect(friendlyError(Object.assign(new Error('read ETIMEDOUT'), { code: 'ETIMEDOUT' }), 'OpenAI').message)
    .toBe('OpenAI took too long to respond. Try again in a moment.');
  expect(friendlyError(new DOMException('The operation was aborted due to timeout', 'TimeoutError')).message)
    .toBe('The model server took too long to respond. Try again in a moment.');
  expect(friendlyError('getaddrinfo ENOTFOUND api.example.com', 'OpenAI').message)
    .toBe("Orbit couldn’t find OpenAI. Check your connection and the address in Settings > Model connection.");
  expect(friendlyError('Failed to fetch', 'OpenAI').message).toBe("Orbit couldn’t reach OpenAI. Check your connection and try again.");
});

it('maps status codes carried on an error or in raw text', () => {
  expect(friendlyError(Object.assign(new Error('Request failed with status 429'), { status: 429 }), 'Gemini').message)
    .toBe("Gemini says you’ve hit a limit. Wait a minute, then try again.");
  expect(friendlyError('HTTP 401 Unauthorized').message)
    .toBe('The model server turned down the API key. Check it in Settings > Model connection.');
  expect(friendlyError(403).message).toContain('turned down the API key');
});

it('keeps messages Orbit already wrote for people', () => {
  for (const message of ['No enabled key for google.', 'Mock says you’ve hit a limit. Wait a minute, then try again.',
    'OpenAI took too long to respond. Try again in a moment.', 'Choose a model before running the test.']) {
    expect(friendlyError(message)).toEqual({ message });
  }
  const written = Object.assign(new Error("Mock turned down the API key. Check it in Settings > Model connection."), { status: 401 });
  expect(friendlyError(written).message).toBe(written.message);
});

it('does not lead with a stack trace or an empty message', () => {
  const stack = 'TypeError: Cannot read properties of undefined\n    at run (file.js:1:2)';
  const result = friendlyError(stack);
  expect(result.message).toBe('Something went wrong. Try again, and if it keeps happening, check the details.');
  expect(result.detail).toBe(stack);
  expect(friendlyError('').message).toMatch(/^Something went wrong/);
  expect(friendlyError(undefined).message).toMatch(/^Something went wrong/);
});

it('only names known network failures', () => {
  expect(networkErrorMessage(Object.assign(new Error('x'), { code: 'ECONNRESET' }))).toBe('The connection to the model server dropped. Try again.');
  expect(networkErrorMessage(Object.assign(new Error('open C:/private/file'), { code: 'ENOENT' }))).toBeUndefined();
  expect(networkErrorMessage(new Error('plain'))).toBeUndefined();
});
