import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { create, list } from 'tar';

// npm can inherit 0644 for bin entries staged on NTFS, even when Git records 0755.
// Inspect the actual archive since chmod on the staging file cannot fix that case.
export function portableNpmPack(directory, manifest, bin) {
  const archive = join(directory, manifest.filename);
  const raw = readFileSync(archive);
  const integrity = 'sha512-' + createHash('sha512').update(raw).digest('base64');
  if (raw.length !== manifest.size || integrity !== manifest.integrity) {
    throw new Error('Tarball differs from the original npm pack manifest: ' + manifest.filename);
  }
  const paths = typeof bin === 'string' ? [bin] : Object.values(bin ?? {});
  const targets = new Set(paths.map(path => 'package/' + path.replace(/^\.\//u, '')));
  if (!targets.size || executableBins(archive, targets)) return { archive, size: raw.length };

  const normalized = join(directory, 'portable-' + manifest.filename);
  create({
    file: normalized, cwd: directory, sync: true, strict: true, portable: true, gzip: { level: 9 },
    onWriteEntry(entry) {
      if (targets.has(entry.path)) entry.mode = 0o755;
    },
  }, ['@' + manifest.filename]);
  if (!executableBins(normalized, targets)) throw new Error('Failed to write executable package bins.');
  return { archive: normalized, size: statSync(normalized).size };
}

function executableBins(archive, targets) {
  const seen = new Set();
  let executable = true;
  list({
    file: archive, sync: true, strict: true,
    onReadEntry(entry) {
      if (!targets.has(entry.path)) return;
      if (seen.has(entry.path) || entry.type !== 'File') throw new Error('Invalid package bin: ' + entry.path);
      seen.add(entry.path);
      if ((entry.mode & 0o7777) !== 0o755) executable = false;
    },
  });
  if (seen.size !== targets.size) throw new Error('Declared package bin missing from ' + archive);
  return executable;
}
