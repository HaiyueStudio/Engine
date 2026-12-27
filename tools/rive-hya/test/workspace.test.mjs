import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAnimation } from '@haiyue/animation-spec';
import { decodeRiveHyaArchive, RIVE_CONVERSION_HARD_LIMITS } from '../dist/convert/index.js';
import { convert, headerVersion, sha256 } from '../scripts/conversion.mjs';
import { mapEmbeddedAssets } from '../scripts/evaluate.mjs';
import { scopedMachine } from './fixtures/scoped-machine.mjs';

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

test('7.4 through 7.6 convert to HYA v3 and a future minor fails before emission', async () => {
  for (const minor of [4,5,6]) {
    const source = Uint8Array.from(board);
    source[5] = minor;
    assert.equal(headerVersion((await convert(source)).hyaBytes),3);
  }
  const future = Uint8Array.from(board);
  future[5] = 7;
  await assert.rejects(convert(future), {code:'E_RIVE_FORMAT_MINOR_UNSUPPORTED'});
});

test('live delivery is opt-in and preserves the HYA core while binding the original bytes and selection', async () => {
  const input = scopedMachine();
  const selection = {artboard:'Pair', stateMachine:'Pair machine'};
  const output = live => convert(input,selection,'MIT','2.57.1','candidate','webgl2',live);
  const normal = await output(false);
  const live = await output(true);
  assert.deepEqual(live.hyaBytes,normal.hyaBytes);
  assert.ok(!normal.manifest.files.some(f=>f.path.startsWith('runtime/')));
  const files = decodeRiveHyaArchive(live.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  assert.deepEqual(files.find(f=>f.path==='runtime/source.riv').bytes,input);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(files.find(f=>f.path==='runtime/selection.json').bytes)),selection);
  assert.equal(live.manifest.files.find(f=>f.path==='runtime/source.riv').sha256,sha256(input));
  await assert.rejects(convert(input,{artboard:'Pair'},'MIT','2.57.1','candidate','webgl2',true),/named artboard/);
});

test('a misspelled artboard fails without switching to the first artboard', async () => {
  await assert.rejects(convert(board, { artboard: 'Absent' }), /Unknown artboard: Absent/);
});

test('an unimplemented binding names the source owner and target property in the report and archive', async () => {
  // DataBindContext 447, propertyKey 586 = artboard.width (7), sourcePathIds 588 = [0, 0].
  const bytes = Uint8Array.from([...board, 191, 3, 202, 4, 7, 204, 4, 2, 0, 0, 0]);
  const output = await convert(bytes, {artboard: 'Main'});
  const issue = output.report.diagnostics.find(d => d.source);
  assert.deepEqual(issue.source, {objectIndex: 0, objectTypeKey: 1, propertyKey: 7});
  assert.match(issue.message, /Artboard.*property 7/);
  const archive = decodeRiveHyaArchive(output.packageBytes, RIVE_CONVERSION_HARD_LIMITS);
  assert.ok(archive.some(file => file.path.startsWith('report/') &&
    new TextDecoder().decode(file.bytes).includes(issue.message)));
});

test('embedded resources retain byte identity and use only the supplied license', async () => {
  const bytes = Uint8Array.of(1, 2, 3);
  const source = [{ objectId: 'image', revision: '1', byteLength: 3, mimeType: 'image/png', contentSha256: sha256(bytes) }];
  const candidates = [{ objectId: 'image', assetId: 0, bytes, mimeType: 'image/png' }];
  assert.equal((await mapEmbeddedAssets(source, candidates))[0].licenseId, 'NOASSERTION');
  assert.equal((await mapEmbeddedAssets(source, candidates, 'MIT'))[0].licenseId, 'MIT');
  const paired=await mapEmbeddedAssets([...source,{...source[0],objectId:'second'}],
    [{...candidates[0],objectId:'second',assetId:1},...candidates],id=>['MIT','OFL'][id]);
  assert.deepEqual(paired.map(a=>a.licenseId),['MIT','OFL']);
  await assert.rejects(() => mapEmbeddedAssets(source, [{ ...candidates[0], bytes: Uint8Array.of(4, 5, 6) }]), /byte-exact/);
});
