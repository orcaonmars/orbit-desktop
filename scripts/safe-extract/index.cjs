'use strict';
// Replaces extract-zip, which has no fixed release for its symlink path traversal (#249), in
// scripts/run-electron.mjs. Electron's own install script uses Electron's maintained extractor.
// The system tool unpacks the archive; afterwards every link must still point inside the folder.
const { execFileSync } = require('node:child_process');
const { lstat, mkdir, readdir, readlink, realpath, rm } = require('node:fs/promises');
const { dirname, isAbsolute, join, relative, resolve } = require('node:path');

function inside(root, path) {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** Throws, and removes the link, when a link under folder points outside root. */
async function check(root, folder = root) {
  for (const name of await readdir(folder)) {
    const path = join(folder, name);
    const info = await lstat(path);
    if (info.isSymbolicLink()) {
      const target = resolve(dirname(path), await readlink(path));
      if (!inside(root, target)) {
        await rm(path, { force: true });
        throw new Error('The archive has a link that points outside its folder: ' + relative(root, path));
      }
    } else if (info.isDirectory()) {
      await check(root, path);
    }
  }
}

async function extract(archive, { dir }) {
  if (!dir || !isAbsolute(dir)) throw new Error('Give an absolute folder to unzip into.');
  await mkdir(dir, { recursive: true });
  const root = await realpath(dir);
  const file = resolve(archive);
  if (process.platform === 'win32') {
    // .NET refuses entries that would land outside the folder, and Windows archives carry no links.
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory($env:SAFE_EXTRACT_ZIP, $env:SAFE_EXTRACT_DIR)'],
    { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, SAFE_EXTRACT_ZIP: file, SAFE_EXTRACT_DIR: root } });
  } else if (process.platform === 'darwin') {
    execFileSync('ditto', ['-x', '-k', file, root], { stdio: 'inherit' });
  } else {
    execFileSync('unzip', ['-q', '-o', file, '-d', root], { stdio: 'inherit' });
  }
  await check(root);
}

module.exports = extract;
module.exports.extract = extract;
module.exports.default = extract;
module.exports.check = check;
