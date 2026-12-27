import { prepareBrowser } from './browser-kit.mjs';
import assert from 'node:assert/strict';
import { join, resolve, dirname, relative, isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { decodeRiveHyaArchive, RIVE_CONVERSION_HARD_LIMITS } from '../../dist/convert/index.js';
import { convert, readRiv, sha256 } from '../conversion.mjs';
import { observeGrid } from './grid-observer.mjs';
import { compare } from './compare.mjs';

const here = dirname(fileURLToPath(import.meta.url)),
  tool = resolve(here, '../..');
const [upstream, engine, selected = '2.40.0'] = process.argv.slice(2);
if (!upstream || !engine) throw Error('Supply Rive and Engine checkouts');
const engineRoot = resolve(engine),
  version = selected;
const { runChromeWebGpuFixture } = await import(
  pathToFileURL(join(engineRoot, 'scripts/webgpu-gate/chrome-runner.mjs')).href
);
const root = await mkdtemp(join(tmpdir(), 'rive-hya-p0-'));
try {
  const corpus = JSON.parse(await readFile(join(tool, 'test/corpus.json'))),
    assets = [];
  for (const [kind, id] of [
    ['grid', 'official-grid-placement-bound'],
    ['motion', 'official-joystick-databound-keyframe'],
    ['images', 'official-double-library-with-image'],
  ]) {
    const s = corpus.find((c) => c.id === id),
      source = await readRiv(join(resolve(upstream), 'tests', s.source.split('/tests/')[1]));
    assert.equal(sha256(source), s.sha256);
    assert.equal(source.length, s.bytes);
    const out = await convert(source, s.selection, s.license),
      dir = join(root, kind);
    assert.ok(out.manifest.composition, JSON.stringify(out.report.diagnostics));
    await mkdir(dir);
    await writeFile(join(dir, 'source.riv'), source);
    const gridObserver = kind === 'grid' ? observeGrid(source) : null;
    if (gridObserver) await writeFile(join(dir, 'grid-observer.riv'), gridObserver);
    for (const entry of decodeRiveHyaArchive(out.packageBytes, RIVE_CONVERSION_HARD_LIMITS)) {
      const file = join(dir, entry.path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, entry.bytes);
    }
    assets.push({
      id,
      kind,
      directory: kind,
      selection: s.selection,
      inputSha256: s.sha256,
      ...(gridObserver ? { observerSha256: sha256(gridObserver) } : {}),
      coreSha256: sha256(out.hyaBytes),
      compositionSha256: out.manifest.files.find((f) => f.path === out.manifest.composition).sha256,
    });
  }
  await writeFile(join(root, 'assets.json'), JSON.stringify(assets));
  const { runtime, sdkVersions } = await prepareBrowser(root, engineRoot, selected);
  for (const f of ['check-page.mjs', 'official.mjs', 'load-file.mjs']) await copyFile(join(here, f), join(root, f));
  await writeFile(
    join(root, 'index.html'),
    '<pre id="result"></pre><script src="./rive.js"></script><script type="module" src="./check-page.mjs"></script>',
  );
  const capture = await runChromeWebGpuFixture({
    root,
    fixture: 'index.html',
    acceptedStatuses: ['captured'],
    timeoutMs: 90000,
  });
  const checks = compare(capture.cases);
  const report = {
    status: Object.values(checks).every(Boolean) ? 'passed' : 'failed',
    checks,
    assets,
    sdkVersions,
    sdkBundleSha256: sha256(await readFile(join(root, 'sdk.js'))),
    ...capture,
  };
  const output = join(tool, 'artifacts', 'p0-' + version + '-' + Date.now() + '.json');
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  console.log(
    JSON.stringify(
      {
        output,
        status: report.status,
        checks,
        errors: Object.values(capture.cases).flatMap((c) =>
          [c.sdk?.error, c.official?.error, c.observer?.error].filter(Boolean),
        ),
      },
      null,
      2,
    ),
  );
  if (report.status !== 'passed') process.exitCode = 1;
} finally {
  const scope = relative(resolve(tmpdir()), root);
  if (!isAbsolute(scope) && /^rive-hya-p0-[\w-]+$/u.test(scope))
    await rm(root, { recursive: true, force: true });
}
