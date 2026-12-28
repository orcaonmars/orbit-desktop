import { expect, it } from 'vitest';
import { shareText } from '../src/private-text';

it('hides sign-ins inside addresses, headers and command flags', () => {
  expect(shareText('Cloned https://ada:hunter22@git.example.com/repo.git')).toBe('Cloned https://[hidden]@git.example.com/repo.git');
  // It would rather hide too much: the rest of such an address may go too.
  const address = shareText('GET https://api.example.com/v1?page=2&api_key=abc123def&sort=asc');
  expect(address).toContain('?page=2&api_key=[hidden]');
  expect(address).not.toContain('abc123def');
  expect(shareText('GET https://api.example.com/v1?page=2&sig=abc123def&sort=asc')).toBe('GET https://api.example.com/v1?page=2&sig=[hidden]&sort=asc');
  expect(shareText('Cookie: session=abc; theme=dark')).toBe('Cookie: [hidden]');
  expect(shareText('npm login --password hunter22 --registry x')).toBe('npm login --password [hidden] --registry x');
  expect(shareText('deploy --api-key "a b c" now')).toBe('deploy --api-key [hidden] now');
});

it('hides a key only when its value looks like one, and a password said in words', () => {
  expect(shareText('key: a1b2c3d4e5f6g7')).toBe('key: [hidden]');
  expect(shareText('key: primary')).toBe('key: primary');
  expect(shareText('The password is Harbor2026!')).toBe('The password is [hidden]');
  expect(shareText('密码是Harbor2026')).toBe('密码是[hidden]');
  expect(shareText('The password is short')).toBe('The password is short');
});

it('hides email addresses but keeps the words around them', () => {
  expect(shareText('Ask ada.lovelace+orbit@example.co.uk about it.')).toBe('Ask [email] about it.');
  expect(shareText('Version 1.2@beta stays')).toBe('Version 1.2@beta stays');
});
