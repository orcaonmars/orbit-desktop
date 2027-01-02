import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const languages = [['', ['Added', 'Fixed']], [' 简体中文', ['新增', '修复']]];
/** The bullets for one version, English and Chinese. Fails if they are missing, too many or not the same in both. */
export function changes(text, version) {
  const parts = text.replace(/\r\n/g, '\n').split(/^## /m).slice(1);
  const found = languages.map(([language, headings]) => {
    const title = version + language, part = parts.find(part => part.startsWith(title + '\n'));
    if (!part) throw new Error(`docs/RELEASE-NOTES.md has no part named "${title}".`);
    const groups = [...part.matchAll(/^### (.+)\n\n((?:- .+\n)+)/gm)].map(([, name, bullets]) => ({ name, bullets: bullets.trim().split('\n') }));
    const lines = part.split('\n').slice(1).filter(Boolean), count = groups.reduce((sum, { bullets }) => sum + bullets.length, 0);
    if (lines.length !== count + groups.length) throw new Error(title + ' may only hold headings with bullets under them.');
    if (groups.map(group => group.name).join() !== headings.filter(name => groups.some(group => group.name === name)).join()) throw new Error(title + ' may only have the headings ' + headings.join(' and ') + '.');
    if (count < 3 || count > 8) throw new Error(title + ' needs 3 to 8 bullets.');
    return { shape: groups.map(({ name, bullets }) => headings.indexOf(name) + ':' + bullets.length).join(), text: groups.map(({ name, bullets }) => '## ' + name + '\n\n' + bullets.join('\n')).join('\n\n') };
  });
  if (found[0].shape !== found[1].shape) throw new Error(`The two languages of ${version} don't have the same bullets.`);
  return found.map(part => part.text);
}

const unsigned = `The Windows installer isn't signed, so Windows may warn before it runs. Check the file's SHA-256 first, as described below. If it matches:

1. If Microsoft Edge holds the download back, open its menu (**…**), choose **Keep**, then **Show more**, then **Keep anyway**.
2. If you see **Windows protected your PC**, choose **More info**, then **Run anyway**.
3. Smart App Control has no exception for a single app. If it blocks the installer, use the portable ZIP.`;
const unsignedChinese = `Windows 安装包尚未签名，运行前 Windows 可能会提示风险。请先按下文核对文件的 SHA-256。如果一致：

1. 如果 Microsoft Edge 拦住了下载，打开该文件的菜单（**…**），依次选择**保留**、**显示更多**、**仍然保留**。
2. 如果出现**Windows 已保护你的电脑**，选择**更多信息**，再选择**仍要运行**。
3. 智能应用控制不能为单个应用设置例外。如果它阻止安装包，请使用便携版 ZIP。`;

/** Fill in the release notes. Every file in the checksum list must be named, and nothing may stay unfilled. */
export function releaseNotes(template, { version, signing, checksums, log }) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Use a version such as 1.2.3.');
  if (signing !== 'signed' && signing !== 'unsigned') throw new Error('Say whether the installer is signed.');
  const rows = checksums.trim().split(/\r?\n/);
  const names = rows.map(row => /^[a-f0-9]{64}  ([\w.-]+)$/.exec(row)?.[1]);
  if (names.some(name => !name)) throw new Error('The checksum list is not readable.');
  for (const name of [`Pagoda-Setup-${version}-x64.exe`, `Pagoda-Portable-${version}-x64.zip`, `pagoda-desktop_${version}_amd64.deb`])
    if (!names.includes(name)) throw new Error('No checksum for ' + name);
  const [english, chinese] = changes(log, version);
  const values = {
    CHANGES: english,
    CHANGES_ZH: chinese,
    VERSION: version,
    SIGNING: signing === 'signed' ? 'The Windows installer is signed by Orcaonmars.' : unsigned,
    SIGNING_ZH: signing === 'signed' ? 'Windows 安装包由 Orcaonmars 签名。' : unsignedChinese,
    SHA256SUMS: rows.join('\n'),
  };
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    if (!Object.hasOwn(values, key)) throw new Error('Unknown field in the release notes: ' + key);
    return values[key];
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [version, signing, checksums] = process.argv.slice(2);
  const log = await readFile(new URL('../docs/RELEASE-NOTES.md', import.meta.url), 'utf8');
  if (version === '--check') {
    try { changes(log, signing); } catch (error) { console.error('::error title=Release notes::' + error.message); process.exit(1); }
    process.exit(0);
  }
  const template = await readFile(new URL('../.github/release-notes-template.md', import.meta.url), 'utf8');
  process.stdout.write(releaseNotes(template, { version, signing, log, checksums: await readFile(checksums, 'utf8') }));
}
