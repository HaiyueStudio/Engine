import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { convert, sha256 } from '../conversion.mjs';

const [runtime, consumer] = process.argv.slice(2);
if (!runtime || !consumer) throw Error('Usage: verify-corpus.mjs <rive-runtime> <installed editor workspace>');
const require = createRequire(join(resolve(consumer), 'package.json'));
const load = name => import(pathToFileURL(require.resolve('@haiyue-research/rive-editor-kit/' + name)));
const { convertRive } = await load('conversion');
const { openHyaDelivery } = await load('delivery');
const corpus = JSON.parse(await readFile(new URL('../../test/corpus.json',import.meta.url)));
for (const item of corpus) {
  const bytes = await readFile(join(runtime,'tests',item.source.split('/tests/')[1]));
  assert.equal(sha256(bytes), item.sha256);
  const archive = await convertRive(bytes,item.selection);
  const { manifest, diagnostics } = await openHyaDelivery(archive);
  assert.equal(manifest.input.rivSha256,item.sha256);
  const reference = await convert(bytes,item.selection);
  assert.equal(sha256(archive),sha256(reference.packageBytes),item.id+' differs from CLI output');
  console.log(JSON.stringify({id:item.id,bytes:archive.length,sha256:sha256(archive),diagnostics:diagnostics.length}));
}
