import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { Animation2DComponent } from '@haiyue/extensions/animation';
import { parseHyaComposition } from '@haiyue/animation-spec/hya-production';
import { decodeRiveHyaArchive, RIVE_CONVERSION_HARD_LIMITS } from '../dist/convert/index.js';
import { convert, headerVersion, readRiv, sha256 } from './conversion.mjs';

const input = process.argv[2];
if (!input) throw new Error('Supply a local rive-runtime checkout containing tests/unit_tests/assets.');
const corpus = JSON.parse(await readFile(new URL('../test/corpus.json', import.meta.url), 'utf8'));
const results = [];
for (const asset of corpus) {
  try {
    const relative = new URL(asset.source).pathname.split('/tests/unit_tests/assets/')[1];
    const bytes = await readRiv(join(resolve(input), 'tests/unit_tests/assets', relative));
    if (bytes.length !== asset.bytes || sha256(bytes) !== asset.sha256) throw new Error('Frozen source identity differs: ' + basename(relative));
    const output = await convert(bytes, asset.selection, asset.license);
    if (headerVersion(output.hyaBytes) !== 3) throw new Error('Expected HYA container v3');
    let defaultComponent;
    try {
      const component = new Animation2DComponent(Uint8Array.from(output.hyaBytes).buffer);
      defaultComponent = { status: 'loaded', nodes: component.animation.nodes.length };
    } catch (error) {
      defaultComponent = { status: 'rejected', code: error.code, message: error.message };
    }
    const warnings = output.report.diagnostics;
    const envelope = output.manifest.composition && decodeRiveHyaArchive(output.packageBytes, RIVE_CONVERSION_HARD_LIMITS).find(f => f.path === output.manifest.composition);
    const composition = envelope ? { status: 'parsed', sha256: sha256(envelope.bytes),
      parts: parseHyaComposition(envelope.bytes).document.parts.map(p => p.id) }
      : { status: 'unavailable', diagnostic: warnings.find(d => d.path === '$.composition') };
    results.push({ id: asset.id, inputSha256: asset.sha256, status: 'encoded-v3', bytes: output.hyaBytes.length,
      hyaSha256: sha256(output.hyaBytes), defaultComponent, composition,
      unmappedBindings: warnings.filter(w => w.source?.propertyKey !== undefined && w.message.startsWith('Binding ')).length, diagnostics: warnings,
      playbackEvidence: 'See the P1 paired native-browser report for this input and exact output hashes.' });
  } catch (error) {
    results.push({ id: asset.id, status: 'failed', code: error.code, message: error.message });
  }
}
const report = { sdk: '0.3.0', sourceFormat: '7.3', pixelAndBehaviorComparison: 'pending', results };
const dir = new URL('../artifacts/', import.meta.url);
await mkdir(dir, { recursive: true });
await writeFile(new URL('sdk-corpus.json', dir), JSON.stringify(report, null, 2) + '\n');
console.table(results.map(({ id, status, code, message, defaultComponent }) => ({ id, status, defaultComponent: defaultComponent?.status, error: code ?? message ?? defaultComponent?.message ?? '' })));
if (results.some(row => row.status === 'failed')) process.exitCode = 1;
