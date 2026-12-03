import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAnimation } from '@haiyue/animation-spec';
import { decodeRiveHyaArchive, RIVE_CONVERSION_HARD_LIMITS } from '../dist/convert/index.js';
import { convert, headerVersion, sha256 } from '../scripts/conversion.mjs';
import { mapEmbeddedAssets } from '../scripts/evaluate.mjs';

// Original wire fixture: a named Rive 7.3 artboard (object 1, string property 4).
const board = Uint8Array.from([82, 73, 86, 69, 7, 3, 0, 0, 1, 4, 4, 77, 97, 105, 110, 0]);

test('a Rive artboard converts deterministically through the installed v3 codec', async () => {
  const first = await convert(board, { artboard: 'Main' });
  const second = await convert(board, { artboard: 'Main' });
  assert.deepEqual(first.packageBytes, second.packageBytes);
  const animation = decodeRiveHyaArchive(first.packageBytes, RIVE_CONVERSION_HARD_LIMITS).find(f => f.path === 'animation.hya');
  assert.deepEqual(animation.bytes, first.hyaBytes);
  assert.equal(headerVersion(first.hyaBytes), 3);
  const parsed = parseAnimation(Uint8Array.from(animation.bytes).buffer);
  assert.equal(parsed.name, 'Main');
  assert.ok(parsed.nodes.length > 0);
});

test('out-of-profile input fails before producing HYA', async () => {
  const future = Uint8Array.from(board);
  future[5] = 4;
  await assert.rejects(convert(future), error => error.code?.startsWith('E_RIVE_'));
});

test('a misspelled artboard fails without switching to the first artboard', async () => {
  await assert.rejects(convert(board, { artboard: 'Absent' }), /Unknown artboard: Absent/);
});

test('embedded resources retain byte identity and use only the supplied license', () => {
  const bytes = Uint8Array.of(1, 2, 3);
  const source = [{ objectId: 'image', revision: '1', byteLength: 3, mimeType: 'image/png', contentSha256: sha256(bytes) }];
  const candidates = [{ assetId: 0, bytes, mimeType: 'image/png' }];
  assert.equal(mapEmbeddedAssets(source, candidates)[0].licenseId, 'NOASSERTION');
  assert.equal(mapEmbeddedAssets(source, candidates, 'MIT')[0].licenseId, 'MIT');
  assert.throws(() => mapEmbeddedAssets(source, [{ ...candidates[0], bytes: Uint8Array.of(4, 5, 6) }]), /byte-exact/);
});
