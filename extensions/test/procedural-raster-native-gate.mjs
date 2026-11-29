import assert from 'node:assert/strict';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {isAbsolute, relative, resolve} from 'node:path';
import {rollup} from 'rollup';
import {haiyuePlugins} from '../../config/rollup.shared.js';
import {runChromeWebGpuFixture} from '../../scripts/webgpu-gate/chrome-runner.mjs';
import {decodePng} from '../../scripts/visual-regression/png.mjs';
import {proceduralDocument} from './helpers/procedural-sample.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const out = resolve(root, process.argv.find(arg => arg.startsWith('--output-dir='))?.slice(13) ?? `artifacts/procedural-raster/native-${Date.now()}`);
const inside = relative(resolve(root, 'artifacts'), out);
assert(inside && !inside.startsWith('..') && !isAbsolute(inside), 'Output must stay in repository artifacts');
mkdirSync(out, {recursive: true});
writeFileSync(resolve(out, 'sample.json'), JSON.stringify(proceduralDocument()));
writeFileSync(resolve(out, 'fixture.html'), '<!doctype html><meta charset="utf-8"><style>html,body{margin:0}canvas{display:block;width:64px;height:64px}#result{display:none}</style><canvas width="64" height="64"></canvas><pre id="result"></pre><script type="module" src="./bundle.js"></script>');
const bundle = await rollup({input: resolve(root, 'extensions/test/procedural-raster-native-fixture.mjs'), plugins: haiyuePlugins({resolveExtensions: ['.js', '.mjs'], typescriptPlugin: {name: 'public-javascript-consumer'}})});
let files;
try { await bundle.write({dir: out, entryFileNames: 'bundle.js', chunkFileNames: 'chunks/[name]-[hash].js', format: 'es'}); files = bundle.watchFiles; } finally { await bundle.close(); }
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const fingerprints = Object.fromEntries(files.map(path => [relative(root, path), sha(path)])), samples = [];
let report;
try {
  report = await runChromeWebGpuFixture({root, fixture: relative(root, resolve(out, 'fixture.html')).replaceAll('\\', '/'), timeoutMs: 60000,
    acceptedStatuses: ['passed', 'failed'], visualCapture: {viewportWidth: 64, viewportHeight: 64},
    navigateAwayAfterResult: {triggerExpression: 'window.rasterProbe.destroy()'}, interact: async cdp => {
      const evaluate = async expression => {
        const response = await cdp.call('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
        assert(!response.result?.exceptionDetails, JSON.stringify(response.result?.exceptionDetails)); return response.result?.result?.value;
      };
      let ready = false;
      for (let i = 0; i < 200; i++) {
        if (await evaluate("document.body?.dataset.ready === 'true'")) { ready = true; break; }
        assert(!await evaluate("document.querySelector('#result')?.dataset.status === 'failed'"), JSON.stringify(await evaluate("document.querySelector('#result')?.textContent")));
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert(ready, 'Native procedural fixture did not become ready');
      for (const time of [0, .9, 0]) {
        const snapshot = await evaluate(`window.rasterProbe.seek(${time})`);
        const screenshot = await cdp.call('Page.captureScreenshot', {format: 'png'}), png = Buffer.from(screenshot.result.data, 'base64');
        writeFileSync(resolve(out, `frame-${samples.length}.png`), png);
        const image = decodePng(png), actual = [[16, 16], [48, 16], [16, 48], [48, 48]].map(([x, y]) => [...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)]);
        let clock = 0; for (let frame = 0; frame < Math.floor(time * 30 + 1e-6); frame++) clock += 1 / 30;
        const expected = [Math.trunc(clock * 10), 80, 200, 255, 40, 80, 200, 255, 80, 80, 200, 255, 120, 80, 200, 255];
        samples.push({time, snapshot, actual, expected});
        assert.deepEqual(snapshot.errors, []); assert.equal(snapshot.counters.workers, 1); assert.equal(snapshot.counters.textures, 1);
        assert.equal(snapshot.counters.uploads, samples.length, 'Only a completed changed frame may upload');
        assert.deepEqual(snapshot.counters.pixels, expected, 'Worker-to-GPU upload bytes differ');
        assert.deepEqual(actual.flat(), expected, 'Native 2x2 material pixels differ');
        assert.equal(snapshot.stats.proceduralMemoryBytes, 65536);
      }
      await evaluate('window.rasterProbe.finish()');
    }});
  assert.equal(report.status, 'passed', JSON.stringify(report)); assert.equal(report.counters.terminated, 1); assert.equal(report.counters.destroyed, 1);
  const served = report.httpProvenance?.files ?? [];
  assert(served.length && served.every(file => sha(resolve(root, file.sourcePath)) === file.sha256), 'Served bytes differ');
} catch (error) { report = {...report, status: 'failed', error: String(error.stack ?? error)}; }
if (report.visualCapture?.pngBase64) delete report.visualCapture.pngBase64;
const changed = files.filter(path => sha(path) !== fingerprints[relative(root, path)]);
if (changed.length) report.status = 'failed';
writeFileSync(resolve(out, 'report.json'), JSON.stringify({report, samples, fingerprints, changed}, null, 2) + '\n');
console.log(JSON.stringify({status: report.status, samples: samples.length, changed, error: report.error}));
if (report.status !== 'passed') process.exitCode = 1;
