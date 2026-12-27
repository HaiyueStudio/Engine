import { mkdtemp, mkdir, readFile, writeFile, copyFile, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { stageReference } from '../p0/browser-kit.mjs';
import { sha256 } from '../conversion.mjs';
const [source, engine, editorKit] = process.argv.slice(2);
if (!source || !engine) throw Error('Supply inventory_demo_test_v2.riv or layout_scroll_vertical.riv and the Engine checkout');
const bytes = await readFile(source),
  digest = sha256(bytes);
const wheel = digest === '8b1d5a1a14576cb32f2d1fc7d8bf05ed6000128d9545cf8a6760559a42b5cd20';
if (!wheel && digest !== '6ff18f16bc96efe5fa7027bf5f149c55d722f5894f6f28083548d65ec40ca9cf')
  throw Error('Expected the pinned Inventory or layout_scroll_vertical source');
const out = resolve(import.meta.dirname, '../../artifacts');
await mkdir(out, { recursive: true });
const stage = await mkdtemp(join(out, 'live-inventory-'));
try {
  const reference = await stageReference(stage, '2.57.1');
  await mkdir(join(stage, 'p0'));
  const entry = 'live-script-session.mjs';
  const moduleDir = editorKit ? resolve(editorKit, 'scripts') : resolve(import.meta.dirname, '..');
  if (editorKit) {
    const pkg = JSON.parse(await readFile(join(editorKit,'package.json')));
    if (pkg.name !== '@haiyue-research/rive-editor-kit' || pkg.exports['./live-script']?.default !== './scripts/'+entry)
      throw Error('Missing packed live-script entry');
  }
  const sessionBytes = await readFile(join(moduleDir,entry));
  await writeFile(join(stage,entry),sessionBytes);
  await copyFile(join(moduleDir,'p0/load-file.mjs'),join(stage,'p0/load-file.mjs'));
  await copyFile(new URL(wheel ? 'live-scroll-browser.mjs' : 'live-inventory-browser.mjs',import.meta.url),join(stage,'browser.mjs'));
  await writeFile(join(stage, 'source.riv'), bytes);
  await writeFile(
    join(stage, 'index.html'),
    '<pre id="result"></pre><script src="./rive.js"></script><script type="module" src="./browser.mjs"></script>',
  );
  const { runChromeWebGpuFixture } = await import(
    pathToFileURL(resolve(engine, 'scripts/webgpu-gate/chrome-runner.mjs'))
  );
  const result = await runChromeWebGpuFixture({
    root: stage,
    fixture: 'index.html',
    acceptedStatuses: ['captured'],
    timeoutMs: 120000,
  });
  const report = join(out, (wheel ? 'live-scroll-' : 'live-inventory-') + Date.now() + '.json');
  await writeFile(report, JSON.stringify({ sourceSha256: digest, reference, sessionSha256:sha256(sessionBytes),
    packedEditor: Boolean(editorKit), ...result }, null, 2));
  console.log(report);
} finally {
  await rm(stage, { recursive: true, force: true });
}
