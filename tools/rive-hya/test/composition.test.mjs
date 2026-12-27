import assert from 'node:assert/strict';
import test from 'node:test';
import { createHyaPlayer } from '@haiyue/extensions/hya-player';
import {
  parseHyaComposition,
  parseHyaDataBinding,
  parseResponsiveLayoutDocument,
} from '@haiyue/animation-spec/hya-production';
import { convert, sha256 } from '../scripts/conversion.mjs';
import { decodeRiveHyaArchive, RIVE_CONVERSION_HARD_LIMITS } from '../dist/convert/index.js';
import { scalarBindings, lowerBoundGrid } from '../scripts/bound-properties.mjs';
import { createPackageResources } from '../consumer/package-resources.mjs';

test('public composition from an independently authored artboard evaluates and disposes', async () => {
  const input = Uint8Array.from([82, 73, 86, 69, 7, 3, 0, 0, 1, 4, 4, 84, 101, 115, 116, 0]);
  const result = await convert(input, { artboard: 'Test' });
  const file = decodeRiveHyaArchive(result.packageBytes, RIVE_CONVERSION_HARD_LIMITS).find(
    (f) => f.path === result.manifest.composition,
  );
  const { document } = parseHyaComposition(file.bytes);
  assert.deepEqual(
    document.parts.map((p) => p.id),
    ['core'],
  );
  const player = await createHyaPlayer(document, {
    mode: 'evaluate',
    viewport: [200, 100],
    host: { invalidate() {}, capabilities: new Set(['org.haiyue.animation-core@1']) },
  });
  try {
    assert.equal(player.advance({ sequence: 1, deltaSeconds: 0, viewport: [200, 100], dpr: 1 }).ready, true);
  } finally {
    player.dispose();
  }
});

test('grid bindings use authored names and reject unknown placement channels and painted children', () => {
  const record = (name, fields = {}) => ({ visit: { sourceName: name }, fields });
  const owner = record('GridItemPlacement', { parentId: 4 });
  const binding = (key, i) =>
    record('DataBindContext', {
      propertyKey: key,
      sourcePathIds: { type: 'bytes', base64: Buffer.from([0, i]).toString('base64') },
    });
  const records = [
    record('ViewModel', { name: 'Panel' }),
    record('ViewModelPropertyNumber', { name: 'slot' }),
    record('ViewModelPropertyNumber', { name: 'extent' }),
    record('ViewModelInstance', { name: 'Form' }),
    owner,
    binding(1047, 0),
    binding(1049, 1),
  ];
  const source = scalarBindings(records);
  const entries = [
    { sourceName: 'LayoutComponent', fields: { parentId: 0, width: 90, height: 40 }, componentIndex: 1 },
    { sourceName: 'GridTrack', fields: { parentId: 1, trackType: 1, trackValue: 90 } },
    { sourceName: 'GridTrack', fields: { parentId: 1, collection: 1, trackType: 1, trackValue: 40 } },
    { sourceName: 'LayoutComponent', fields: { parentId: 1 }, componentIndex: 4, objectId: 'field' },
  ];
  const layout = lowerBoundGrid(source, { entries });
  assert.equal(parseResponsiveLayoutDocument(layout).artboards.length, 7);
  assert.deepEqual(
    [...new Set(parseHyaDataBinding(source.document).bindings.map((b) => b.source.path[0]))],
    ['slot', 'extent'],
  );
  assert.equal(
    lowerBoundGrid(scalarBindings(records), { entries: [...entries, { sourceName: 'Shape' }] }),
    null,
  );
  assert.equal(
    lowerBoundGrid(scalarBindings([...records.slice(0, -1), binding(1050, 1)]), { entries }),
    null,
  );
  assert.equal(scalarBindings([...records.slice(0, -1), binding(1049, 127)]), null);
});

function packaged(fetchFile) {
  const bytes = Uint8Array.of(5, 17, 24),
    hash = sha256(bytes),
    path = 'assets/' + hash,
    integrity = 'sha256-' + hash;
  const refs = ['first', 'second'].map((id) => ({ id, uri: path, integrity }));
  const host = createPackageResources(
    { assets: [{ path, sha256: hash, byteLength: 3 }] },
    { resources: refs },
    'https://example.invalid/package/',
    fetchFile,
  );
  const acquire = (asset, signal, check = integrity) =>
    host.port.acquire({ part: 'core', asset, integrity: check, signal });
  return { host, bytes, acquire };
}
test('concurrent logical assets share verified bytes and independent lease lifetimes', async () => {
  let finish;
  const { host, bytes, acquire } = packaged(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const a = new AbortController(),
    b = new AbortController();
  const first = acquire('first', a.signal),
    second = acquire('second', b.signal);
  a.abort();
  finish(new Response(bytes));
  await assert.rejects(first, { name: 'AbortError' });
  const lease = await second;
  assert.deepEqual(lease.value, bytes);
  assert.equal(host.stats.reads, 1);
  assert.equal(host.stats.leases, 1);
  lease.release();
  lease.release();
  b.abort();
  assert.equal(host.stats.leases, 0);
  assert.equal(host.cacheEntries, 0);
});
test('corrupt bytes or a mismatched identity free the entry and allow a clean retry', async () => {
  let corrupt = true;
  const { host, bytes, acquire } = packaged(() => new Response(corrupt ? Uint8Array.of(1) : bytes));
  const signal = new AbortController().signal;
  await assert.rejects(acquire('first', signal), /digest mismatch/);
  corrupt = false;
  await assert.rejects(acquire('first', signal, 'sha256-wrong'), /declaration mismatch/);
  await assert.rejects(acquire('../outside', signal), /Undeclared/);
  (await acquire('second', signal)).release();
  assert.deepEqual([host.stats.reads, host.stats.leases, host.cacheEntries], [3, 0, 0]);
});
