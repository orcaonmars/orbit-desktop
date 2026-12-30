import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { changes, releaseNotes } from '../scripts/release-notes.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const workflow = read('.github/workflows/publish-release.yml');
const template = read('.github/release-notes-template.md');
const job = name => new RegExp(`^  ${name}:\\n(?:(?:    .*|)\\n)+`, 'm').exec(workflow)[0];
const names = ['Orbit-Setup-1.2.3-x64.exe', 'Orbit-Portable-1.2.3-x64.zip', 'latest.yml', 'orbit-desktop_1.2.3_amd64.deb'];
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
    expect(secrets).toHaveLength(4);
    // Every job that reads one waits for the release environment, where a person can be asked first.
    for (const name of ['build', 'linux', 'attest', 'publish']) {
      expect(/secrets\.\w/.test(job(name)), name).toBe(name === 'build');
    }
    expect(job('build')).toContain('\n    environment: release\n');
    for (const line of secrets) expect(line).toMatch(/\$\{\{ secrets\.\w+ != '' \}\}$|\$\{\{ !inputs\.dry_run && secrets\.\w+ \|\| '' \}\}$/);
  });
});

describe('the release notes', () => {
  it('say how to check the download', () => {
    const notes = releaseNotes(template, { version: '1.2.3', signing: 'unsigned', checksums, log });
    expect(notes).toContain('## Verify this download');
    expect(notes).toContain('gh attestation verify <file> -R orcaonmars/orbit-desktop');
    expect(notes).toContain("isn't signed");
    expect(notes).toContain(checksums.trim());
    for (const name of names) expect(notes).toContain(name);
    expect(notes).not.toMatch(/\{\{|\}\}/);
    expect(releaseNotes(template, { version: '1.2.3', signing: 'signed', checksums, log })).toContain('signed by Orcaonmars');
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
