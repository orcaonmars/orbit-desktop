import { strict as assert } from 'node:assert';
import { createHash, createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { appendFile, link, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { publicUpdateKey } from '../src/main/update-manifest.mts';
import { signingKey } from './update-feed.mjs';
import { finalize, windowsPackage } from './windows-artifacts.mjs';

const version = '1.2.3';
const { directory, setup, zip } = windowsPackage(version);
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'orbit-package-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = join(root, directory);
  await mkdir(folder);
  const path = name => join(folder, name);
  await writeFile(path(setup), 'test installer');
  await writeFile(path(zip), 'test runtime');
  return { root, path };
}

test('receipts match the final installer bytes and only the requested download files', async t => {
  const { root, path } = await fixture(t);
  await writeFile(path('unrelated.exe'), 'excluded');
  await finalize(root, version);
  const original = await readFile(path('latest.yml'), 'utf8');
  await appendFile(path(setup), ' changed after build');
  assert.deepEqual(await finalize(root, version), { directory, setup, zip, version });
  const feed = await readFile(path('latest.yml'), 'utf8');
  const installer = await readFile(path(setup));
  const digest = createHash('sha512').update(installer).digest('base64');
  assert.notEqual(feed, original);
  assert.equal(feed.split(digest).length, 3);
  assert.ok(feed.includes('    size: ' + installer.length + '\n'));
  assert.ok(feed.includes('  - url: ' + setup + '\n'));
  assert.ok(!feed.includes(zip));
  const sums = [];
  for (const name of [setup, zip, 'latest.yml']) {
    sums.push(createHash('sha256').update(await readFile(path(name))).digest('hex') + '  ' + name);
  }
  assert.equal(await readFile(path('SHA256SUMS.txt'), 'utf8'), sums.join('\n') + '\n');
});

test('sign the final bytes before computing receipts and check the public pin', async t => {
  const { root, path } = await fixture(t);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const encoded = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
  const testPin = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const actualPin = createPublicKey({ key: Buffer.from(publicUpdateKey, 'base64'), type: 'spki', format: 'der' });
  assert.equal(actualPin.asymmetricKeyType, 'ed25519');
  assert.throws(() => signingKey(encoded), /does not match/);
  const key = signingKey(encoded, testPin);
  await finalize(root, version);
  const unsigned = await readFile(path('latest.yml'), 'utf8');
  assert.ok(!unsigned.includes('orbitSignature'));
  await appendFile(path(setup), ' final bytes');
  await finalize(root, version, key);
  const feed = await readFile(path('latest.yml'), 'utf8');
  const [manifest, signature] = feed.split('orbitSignature: ');
  const sig = Buffer.from(signature.trim(), 'base64');
  assert.ok(verify(null, Buffer.from(manifest), publicKey, sig));
  assert.ok(!verify(null, Buffer.from(unsigned), publicKey, sig));
  assert.ok(manifest.includes(createHash('sha512').update(await readFile(path(setup))).digest('base64')));
  const checksum = createHash('sha256').update(feed).digest('hex');
  assert.ok((await readFile(path('SHA256SUMS.txt'), 'utf8')).includes(checksum + '  latest.yml\n'));
});

test('the signing command stops before changing receipts on a missing, broken or wrong key', async t => {
  const { root, path } = await fixture(t);
  await writeFile(join(root, 'package.json'), JSON.stringify({ version }));
  await writeFile(path('latest.yml'), 'original');
  const script = fileURLToPath(new URL('windows-artifacts.mjs', import.meta.url));
  const other = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
  for (const [key, reason] of [['', /Set ORBIT_UPDATE_PRIVATE_KEY/], ['invalid-key', /PKCS#8/], [other, /does not match/]]) {
    const result = spawnSync(process.execPath, [script, '--sign-update'], {
      cwd: root, encoding: 'utf8', windowsHide: true, env: { ORBIT_UPDATE_PRIVATE_KEY: key },
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, reason);
    if (key) assert.ok(!(result.stderr + result.stdout).includes(key));
    assert.equal(await readFile(path('latest.yml'), 'utf8'), 'original');
    await assert.rejects(readFile(path('SHA256SUMS.txt')), { code: 'ENOENT' });
  }
});

test('a missing or empty download fails before writing any receipts', async t => {
  const { root, path } = await fixture(t);
  await rm(path(zip));
  await assert.rejects(finalize(root, version), /Missing Windows package/);
  await writeFile(path(zip), '');
  await assert.rejects(finalize(root, version), /Missing Windows package/);
  await assert.rejects(readFile(path('latest.yml')), { code: 'ENOENT' });
});

test('reject a linked receipt and malformed version before changing anything', async t => {
  const { root, path } = await fixture(t);
  await link(path(setup), path('latest.yml'));
  await assert.rejects(finalize(root, version), /ordinary package/);
  assert.equal(await readFile(path(setup), 'utf8'), 'test installer');
  for (const value of ['../1.2.3', '1.2.3-beta', '1.2.3\nkey=test']) {
    assert.throws(() => windowsPackage(value), /stable desktop version/);
  }
});
