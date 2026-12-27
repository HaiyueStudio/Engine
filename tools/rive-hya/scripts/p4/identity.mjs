import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

export const sha = bytes => createHash('sha256').update(bytes).digest('hex');

export async function fileHashes(root, prefix = '') {
  const files = {};
  for (const entry of (await readdir(join(root, prefix), { withFileTypes: true })).sort((a,b)=>a.name.localeCompare(b.name,'en'))) {
    const key = prefix ? prefix + '/' + entry.name : entry.name;
    if (key === 'kit.json') continue;
    if (entry.isDirectory()) Object.assign(files, await fileHashes(root, key));
    else {
      assert(entry.isFile(), 'Unexpected non-file: ' + key);
      files[key] = sha(await readFile(join(root, key)));
    }
  }
  return files;
}

export async function verifyKit(root, digest) {
  const bytes = await readFile(join(root, 'kit.json'));
  assert.equal(sha(bytes), digest, 'Qualification kit identity mismatch');
  const manifest = JSON.parse(bytes);
  assert.equal(manifest.kind, 'rive-p4-device-kit@1');
  assert.match(manifest.revision, /^[a-f0-9]{40}$/);
  assert.deepEqual(await fileHashes(root), manifest.files, 'Qualification kit contents changed');
  return manifest;
}
