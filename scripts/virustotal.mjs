import { createHash } from 'node:crypto';
import { openAsBlob } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const site = 'https://www.virustotal.com';

/** Uploads files for a scan and returns a link to each report. Without a key it contacts nobody. */
export async function scan(files, key, fetcher = fetch) {
  if (!key) return [];
  const ask = async (url, options = {}) => {
    const response = await fetcher(url, { ...options, headers: { 'x-apikey': key }, redirect: 'error', signal: AbortSignal.timeout(5 * 60_000) });
    if (!response.ok) throw new Error('VirusTotal answered ' + response.status + '.');
    return (await response.json()).data;
  };
  const links = [];
  for (const file of files) {
    // Files over 32 MB need an address of their own. It must still be VirusTotal's, because the key goes along.
    const address = await ask(site + '/api/v3/files/upload_url');
    if (typeof address !== 'string' || new URL(address).origin !== site) throw new Error('VirusTotal gave an unexpected address.');
    const body = new FormData();
    body.append('file', await openAsBlob(file), basename(file));
    await ask(address, { method: 'POST', body });
    links.push(basename(file) + ': ' + site + '/gui/file/' + createHash('sha256').update(await readFile(file)).digest('hex'));
  }
  return links;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { VIRUSTOTAL_API_KEY, DIRECTORY, FILES } = process.env;
  const links = await scan(FILES.split(' ').map(name => join(DIRECTORY, name)), VIRUSTOTAL_API_KEY);
  console.log(links.length ? '::notice title=VirusTotal::' + links.join(' · ') : 'No VirusTotal key is set, so nothing was scanned.');
}
