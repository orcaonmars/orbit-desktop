import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { changes, releaseNotes } from '../scripts/release-notes.mjs';
import { required, unfinished } from '../scripts/require-ci.mjs';
import { scan } from '../scripts/virustotal.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const workflow = read('.github/workflows/publish-release.yml');
const template = read('.github/release-notes-template.md');
const job = name => new RegExp(`^  ${name}:\\n(?:(?:    .*|)\\n)+`, 'm').exec(workflow)[0];
const names = ['Pagoda-Setup-1.2.3-x64.exe', 'Pagoda-Portable-1.2.3-x64.zip', 'latest.yml', 'pagoda-desktop_1.2.3_amd64.deb'];
const checksums = names.map((name, index) => String(index).repeat(64) + '  ' + name).join('\n') + '\n';
const log = '# Release notes\n\n## 1.2.3\n\n### Added\n\n- One.\n- Two.\n\n### Fixed\n\n- Three.\n\n## 1.2.3 简体中文\n\n### 新增\n\n- 一。\n- 二。\n\n### 修复\n\n- 三。\n';

describe('the release workflow', () => {
  it('attests every file before anything can be published', () => {
    expect(job('attest')).toMatch(/needs: \[build, linux\]/);
    expect(job('attest')).toMatch(/uses: actions\/attest@[a-f0-9]{40} # v4\./);
    expect(job('attest')).toContain('subject-path: release-files/*');
    expect(job('publish')).toMatch(/needs: \[build, attest\]/);
    expect(job('publish')).toContain('name: attested-release');
  });

  it('gives signing statements and release access to one job each', () => {
    expect(workflow.match(/id-token: write/g)).toHaveLength(1);
    expect(workflow.match(/attestations: write/g)).toHaveLength(1);
    expect(workflow.match(/contents: write/g)).toHaveLength(1);
    expect(job('attest')).toMatch(/id-token: write\n      attestations: write\n      contents: read/);
    expect(job('attest')).not.toMatch(/actions\/checkout|npm|node /);
    expect(job('publish')).toMatch(/permissions:\n      contents: write\n/);
  });

  it('runs only by hand, and a dry run publishes nothing and gets no signing secret', () => {
    expect(/^on:\n([\s\S]*?)^permissions:/m.exec(workflow)[1]).toMatch(/^  workflow_dispatch:\n(?:    .*\n|\n)+$/);
    expect(job('publish')).toMatch(/^    if: \$\{\{ !inputs\.dry_run \}\}$/m);
    expect(workflow.match(/gh release create/g)).toHaveLength(1);
    const secrets = workflow.split('\n').filter(line => /secrets\.\w/.test(line));
    expect(secrets).toHaveLength(7);
    // Every job that reads one waits for the release environment, where a person can be asked first.
    for (const name of ['build', 'linux', 'attest', 'publish']) {
      expect(/secrets\.\w/.test(job(name)), name).toBe(name === 'build');
    }
    expect(job('build')).toContain('\n    environment: release\n');
    for (const line of secrets) expect(line).toMatch(/\$\{\{ secrets\.\w+ != '' \}\}$|\$\{\{ !inputs\.dry_run && secrets\.\w+ \|\| '' \}\}$/);
  });
});

describe('the CI check before a release', () => {
  const passed = (name, id = 1, more = {}) => ({ id, name, status: 'completed', conclusion: 'success', app: { slug: 'github-actions' }, ...more });
  const all = required.map(name => passed(name));

  it('comes before anything is installed or built, and names jobs that exist', () => {
    const build = job('build');
    expect(build).toContain('run: node scripts/require-ci.mjs');
    for (const later of ['npm ci', 'npm run dist', '${{ secrets.']) expect(build.indexOf('require-ci.mjs')).toBeLessThan(build.indexOf(later));
    expect(build).toMatch(/permissions:\n      contents: read\n      checks: read\n/);
    const ci = read('.github/workflows/ci.yml');
    expect(ci).toMatch(/^  check:\n/m);
    expect(ci).toMatch(/^  tests:\n[\s\S]*half: \[1, 2\]/m);
    expect(read('.github/workflows/windows-package.yml')).toMatch(/^  package:\n/m);
    expect(read('.github/workflows/windows-package.yml')).toMatch(/push:\n    branches: \[main\]/);
  });

  it('accepts a commit only when the newest run of each check passed', () => {
    expect(unfinished(all)).toEqual([]);
    expect(unfinished([...all, passed('check', 0, { conclusion: 'failure' })])).toEqual([]);
    expect(unfinished([...all, passed('check', 2, { conclusion: 'failure' })])).toEqual(['check: failure']);
    expect(unfinished([...all, passed('package', 2, { status: 'in_progress', conclusion: null })])).toEqual(['package: still running']);
    expect(unfinished(all.slice(1))).toEqual([required[0] + ': not run']);
    expect(unfinished(all.map(run => ({ ...run, app: { slug: 'someone-else' } })))).toHaveLength(required.length);
    expect(unfinished([])).toHaveLength(required.length);
  });
});

describe('the update key', () => {
  it('signs every real release, stops one without it, and stays out of a dry run', () => {
    const build = job('build');
    expect(build).toContain("HAS_UPDATE_KEY: ${{ secrets.ORBIT_UPDATE_PRIVATE_KEY != '' }}");
    expect(build).toContain("ORBIT_UPDATE_PRIVATE_KEY: ${{ !inputs.dry_run && secrets.ORBIT_UPDATE_PRIVATE_KEY || '' }}");
    expect(build).toContain('else { node scripts/windows-artifacts.mjs --sign-update }');
    expect(build).toMatch(/HAS_UPDATE_KEY -ne 'true'\) \{\n\s+"::error title=Update key missing::/);
    // The final bytes get signed, so this comes after the installer itself is signed.
    expect(build.indexOf('sign-windows.ps1')).toBeLessThan(build.indexOf('--sign-update'));
  });
});

describe('the optional VirusTotal scan', () => {
  it('does nothing without a key and cannot stop a release', async () => {
    const fetcher = vi.fn();
    expect(await scan([], '', fetcher)).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
    expect(job('build')).toMatch(/Ask VirusTotal[^\n]*\n        if: \$\{\{ !inputs\.dry_run \}\}\n        continue-on-error: true\n/);
  });

  it('sends each file to the address VirusTotal gives, and the key only to VirusTotal', async () => {
    const reply = value => ({ ok: true, json: async () => ({ data: value }) });
    const fetcher = vi.fn().mockResolvedValueOnce(reply('https://www.virustotal.com/_ah/upload/x')).mockResolvedValueOnce(reply({ id: 'a' }));
    const [link] = await scan([fileURLToPath(new URL('../package.json', import.meta.url))], 'key', fetcher);
    expect(link).toMatch(/^package\.json: https:\/\/www\.virustotal\.com\/gui\/file\/[a-f0-9]{64}$/);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['https://www.virustotal.com/api/v3/files/upload_url', 'https://www.virustotal.com/_ah/upload/x']);
    await expect(scan(['package.json'], 'key', vi.fn().mockResolvedValue(reply('https://example.com/upload')))).rejects.toThrow('address');
    await expect(scan(['package.json'], 'key', vi.fn().mockResolvedValue({ ok: false, status: 401 }))).rejects.toThrow('401');
  });
});

describe('every workflow', () => {
  const folder = fileURLToPath(new URL('../.github/workflows/', import.meta.url));
  it.each(readdirSync(folder))('%s pins its actions and leaves no token behind in the checkout', name => {
    const text = read('.github/workflows/' + name);
    for (const [, action] of text.matchAll(/uses: (\S+)/g)) expect(action).toMatch(/@[a-f0-9]{40}$/);
    expect(text.match(/persist-credentials: false/g)?.length ?? 0).toBe(text.match(/uses: actions\/checkout@/g)?.length ?? 0);
  });
});

describe('the release notes', () => {
  it('say how to check the download', () => {
    const notes = releaseNotes(template, { version: '1.2.3', signing: 'unsigned', checksums, log });
    expect(notes).toContain('## Verify this download');
    expect(notes).toContain('gh attestation verify <file> -R orcaonmars/orbit-desktop');
    expect(notes).toContain("isn't signed");
    for (const words of ['**Keep**', '**Show more**', '**Keep anyway**', '**More info**', '**Run anyway**', 'Smart App Control', 'portable ZIP',
      '**保留**', '**更多信息**', '**仍要运行**']) expect(notes).toContain(words);
    expect(notes).not.toMatch(/(?:turn|switch) off|disable|关闭 ?(?:Defender|智能应用控制)/i);
    expect(notes).toContain(checksums.trim());
    for (const name of names) expect(notes).toContain(name);
    expect(notes).not.toMatch(/\{\{|\}\}/);
    const signed = releaseNotes(template, { version: '1.2.3', signing: 'signed', checksums, log });
    expect(signed).toContain('signed by Orcaonmars');
    expect(signed).not.toContain('Run anyway');
  });

  it.each([
    ['a bad version', { version: '1.2.3-beta' }], ['an unknown signing state', { signing: '' }], ['an empty list', { checksums: '' }],
    ['a broken row', { checksums: checksums + 'oops\n' }], ['a missing package', { checksums: checksums.split('\n').slice(0, 3).join('\n') }],
  ])('refuse %s', (_, change) => {
    expect(() => releaseNotes(template, { version: '1.2.3', signing: 'signed', checksums, log, ...change })).toThrow();
  });

  it('refuse a field nobody fills in', () => {
    expect(() => releaseNotes('{{DATE}}', { version: '1.2.3', signing: 'signed', checksums, log })).toThrow('DATE');
  });

  it('list the changes in English first, then in Chinese, and the checksums last', () => {
    const notes = releaseNotes(template, { version: '1.2.3', signing: 'unsigned', checksums, log });
    const places = ['- One.', '- Three.', '# 简体中文', '- 一。', '- 三。', checksums.trim()].map(text => notes.indexOf(text));
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(places[0]).toBeGreaterThan(0);
  });

  it.each([
    ['another version', ['## 1.2.3\n', '## 1.2.2\n']], ['a missing language', ['简体中文', '中文']], ['languages that differ', ['- 三。', '- 三。\n- 四。']],
    ['too few', ['- Two.\n', ''], ['- 二。\n', '']], ['too many', ['- Two.\n', '- Two.\n'.repeat(7)], ['- 二。\n', '- 二。\n'.repeat(7)]],
    ['loose text', ['- Two.', 'Two.']], ['another heading', ['### Fixed', '### Known gaps']],
  ])('refuse changes with %s', (_, ...edits) => {
    expect(changes(log, '1.2.3')).toHaveLength(2);
    expect(() => changes(edits.reduce((text, [from, to]) => text.replace(from, to), log), '1.2.3')).toThrow();
  });

  it('are ready for the version in package.json, and the workflow looks before it builds', () => {
    expect(changes(read('docs/RELEASE-NOTES.md'), JSON.parse(read('package.json')).version)).toHaveLength(2);
    expect(job('build').indexOf('release-notes.mjs --check')).toBeLessThan(job('build').indexOf('npm ci'));
    expect(job('build')).toContain('release-notes.mjs --check');
  });

  it('match the commands in SECURITY.md', () => {
    const command = 'gh attestation verify <file> -R orcaonmars/orbit-desktop';
    expect(read('SECURITY.md')).toContain(command);
    expect(template).toContain(command);
  });
});
