import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { convertRivBytesToHya } from '../dist/convert/index.js';
import { RIVE_IMPORT_HARD_LIMITS } from '../dist/import/index.js';
import { evaluate } from './evaluate.mjs';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const descriptor = Object.freeze({
  adapterId: 'haiyue-rive-sdk-adapter',
  adapterRevisionSha256: sha256(await readFile(new URL(import.meta.url))),
  evaluatorId: 'g10-production-capability-provider',
  evaluatorRevisionSha256: sha256(await readFile(new URL('./evaluate.mjs', import.meta.url))),
  optionsRevision: 'rive7.3-sdk0.3.0-research-1',
});

export async function readRiv(path) {
  const info = await stat(path);
  if (!info.isFile() || info.size > RIVE_IMPORT_HARD_LIMITS.rivBytes) throw new Error('Invalid Rive input file or size.');
  return readFile(path);
}

export function convert(bytes, selection, assetLicense = 'NOASSERTION') {
  return convertRivBytesToHya(bytes, {
    selection,
    capabilityEvaluator: { descriptor, evaluate: request => evaluate(request, { descriptor, assetLicense }) },
  });
}

export function headerVersion(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(4, true);
}
