import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { releaseNotes } from '../scripts/release-notes.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const workflow = read('.github/workflows/publish-release.yml');
const template = read('.github/release-notes-template.md');
const job = name => new RegExp(`^  ${name}:\\n(?:(?:    .*|)\\n)+`, 'm').exec(workflow)[0];
const names = ['Orbit-Setup-1.2.3-x64.exe', 'Orbit-Portable-1.2.3-x64.zip', 'latest.yml', 'orbit-desktop_1.2.3_amd64.deb'];
const checksums = names.map((name, index) => String(index).repeat(64) + '  ' + name).join('\n') + '\n';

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
    for (const line of secrets) expect(line).toMatch(/\$\{\{ secrets\.\w+ != '' \}\}$|\$\{\{ !inputs\.dry_run && secrets\.\w+ \|\| '' \}\}$/);
  });
});

describe('the release notes', () => {
  it('say how to check the download', () => {
    const notes = releaseNotes(template, { version: '1.2.3', signing: 'unsigned', checksums });
    expect(notes).toContain('## Verify this download');
    expect(notes).toContain('gh attestation verify <file> -R orcaonmars/orbit-desktop');
    expect(notes).toContain("isn't signed");
    expect(notes).toContain(checksums.trim());
    for (const name of names) expect(notes).toContain(name);
    expect(notes).not.toMatch(/\{\{|\}\}/);
    expect(releaseNotes(template, { version: '1.2.3', signing: 'signed', checksums })).toContain('signed by Orcaonmars');
  });

  it.each([
    ['a bad version', { version: '1.2.3-beta' }], ['an unknown signing state', { signing: '' }], ['an empty list', { checksums: '' }],
    ['a broken row', { checksums: checksums + 'oops\n' }], ['a missing package', { checksums: checksums.split('\n').slice(0, 3).join('\n') }],
  ])('refuse %s', (_, change) => {
    expect(() => releaseNotes(template, { version: '1.2.3', signing: 'signed', checksums, ...change })).toThrow();
  });

  it('refuse a field nobody fills in', () => {
    expect(() => releaseNotes('{{DATE}}', { version: '1.2.3', signing: 'signed', checksums })).toThrow('DATE');
  });

  it('match the commands in SECURITY.md', () => {
    const command = 'gh attestation verify <file> -R orcaonmars/orbit-desktop';
    expect(read('SECURITY.md')).toContain(command);
    expect(template).toContain(command);
  });
});
