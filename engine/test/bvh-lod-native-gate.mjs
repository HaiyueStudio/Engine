import assert from 'node:assert/strict';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {isAbsolute, relative, resolve} from 'node:path';
import {rollup} from 'rollup';
import {haiyuePlugins} from '../../config/rollup.shared.js';
import {exampleTypeScript} from '../../examples/scripts/example-typescript.mjs';
import {runChromeWebGpuFixture} from '../../scripts/webgpu-gate/chrome-runner.mjs';
import {decodePng} from '../../scripts/visual-regression/png.mjs';
import {installBvhLodProbe} from './bvh-lod-native-probe.mjs';
import {validateBvhLodPixels,analyzeBvhLodDistanceOrder} from './bvh-lod-native-pixels.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const out = resolve(root, process.argv.find(arg => arg.startsWith('--output-dir='))?.slice(13) ?? `artifacts/bvh-lod/native-${Date.now()}`);
const inside = relative(resolve(root, 'artifacts'), out);
assert(inside && !inside.startsWith('..') && !isAbsolute(inside), 'Output must stay within repository artifacts');
mkdirSync(out, {recursive: true});
const entry = resolve(root, 'examples/bvh-lod/main.ts'), marker = '  engine.switchScene(scene);';
const html = resolve(root, 'examples/bvh-lod/index.html');
const bundle = await rollup({input: entry, plugins: [{name: 'bvh-lod-native-probe', transform(code, id) {
  if (id !== entry) return null;
  assert.equal(code.split(marker).length, 2, 'Example injection marker changed');
  const call = `(${installBvhLodProbe.toString()})({scene, camera, cameraTransform, lodSystem, lodEntities, geometries: [highGeometry, mediumGeometry, lowGeometry], CartesianTransform3D, Mesh3D, Camera3D, BvhLod3D});\n`;
  return code.replace(marker, call + marker);
}}, ...haiyuePlugins({resolveExtensions: ['.js', '.mjs', '.ts'], typescriptPlugin: exampleTypeScript()})]});
let files;
try {
  await bundle.write({file: resolve(out, 'bundle.js'), format: 'es'});
  files = [...new Set([...bundle.watchFiles, html, fileURLToPath(import.meta.url),
    fileURLToPath(new URL('./bvh-lod-native-probe.mjs', import.meta.url)),
    fileURLToPath(new URL('./bvh-lod-native-pixels.mjs', import.meta.url))])];
} finally { await bundle.close(); }
writeFileSync(resolve(out, 'fixture.html'), readFileSync(html, 'utf8')
  .replace('../example-fullscreen.css', '/examples/example-fullscreen.css')
  .replace('<script src="../shared/engine.js"></script>', '')
  .replace('</body>', '<pre id="result" style="display:none"></pre></body>'));
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const fingerprints = Object.fromEntries(files.map(path => [relative(root, path), sha(path)]));
const summaries = [], pixelTotals = [0, 0, 0];let historyOverlaps=0;
const drags = [['left', 900, 450, -500, 200], ['left', 600, 650, 350, -500],
  ['right', 850, 700, 0, -620], ['right', 900, 200, -500, 300], ['right', 400, 200, 600, 0]];
const cases=[42,24].flatMap(radius=>[0,.12].map(hysteresis=>({radius,hysteresis})));
for (const {radius,hysteresis} of cases) {
  const id=radius+'-'+(hysteresis?'history':'strict');
  const snapshots = [];
  let report;
  try {
    report = await runChromeWebGpuFixture({root, fixture: relative(root, resolve(out, 'fixture.html')).replaceAll('\\', '/'),
      query: hysteresis ? {radius,hysteresis} : {radius}, timeoutMs: 60000, acceptedStatuses: ['passed', 'failed'],
      visualCapture: {viewportWidth: 1200, viewportHeight: 800}, interact: async cdp => {
        const evaluate = async expression => {
          const response = await cdp.call('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
          assert(!response.result?.exceptionDetails, JSON.stringify(response.result?.exceptionDetails));
          return response.result?.result?.value;
        };
        let ready = false;
        for (let i = 0; i < 200; i++) {
          if (await evaluate("document.body?.dataset.bvhLodStatus === 'passed' && !!window.bvhLodProbe")) { ready = true; break; }
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        assert(ready, 'BVH example did not become ready');
        const sample = async (maxRebuilds = 1) => {
          await evaluate('new Promise(async resolve => { for (let i = 0; i < 12; i++) await new Promise(r => requestAnimationFrame(r)); resolve(true); })');
          const snapshot = await evaluate('window.bvhLodProbe.snapshot()');
          const capture = await cdp.call('Page.captureScreenshot', {format: 'png'});
          const png = Buffer.from(capture.result.data, 'base64');
          writeFileSync(resolve(out, `${id}-${snapshots.length}.png`), png);
          snapshot.pixels = validateBvhLodPixels(decodePng(png), snapshot);
          snapshot.distanceOrder=analyzeBvhLodDistanceOrder(snapshot.rows);
          snapshots.push(snapshot);
          if(!snapshot.hysteresis)assert.equal(snapshot.distanceOrder.inversionPairs,0,'Strict distance must not retain a nearer coarse object behind a farther detailed one: '+JSON.stringify(snapshot.distanceOrder.example));
          else if(snapshot.distanceOrder.inversionPairs)historyOverlaps++;
          assert.equal(snapshot.rows.length, 361);
          assert.equal(snapshot.failureCount, 0, JSON.stringify(snapshot.failures));
          assert(snapshot.rows.every(row => row.observer === row.level && row.level === row.expected && row.baseMeshUnchanged), 'Observer, view selection and base mesh disagree');
          assert.deepEqual(snapshot.hud, [0, 1, 2].map(level => snapshot.rows.filter(row => row.level === level).length));
          assert(Math.abs(snapshot.nearestDistance - Math.min(...snapshot.rows.map(row => row.distance))) < .01, 'Nearest distance HUD disagrees');
          assert(snapshot.stats.rebuildCount>=1&&snapshot.stats.rebuildCount<=maxRebuilds,'Camera motion must not rebuild static bounds; a policy edit may rebuild once'); assert.equal(snapshot.stats.fullScanCount, 1);
          assert.equal(snapshot.stats.updatedObjectCount, 0, 'Orbit/pan must not rebuild static activation bounds');
          assert(snapshot.pixels.checked >= 25, 'Insufficient visible pixel coverage');
          assert.equal(snapshot.pixels.errors.length, 0, JSON.stringify(snapshot.pixels.errors.slice(0, 5)));
          for (let level = 0; level < 3; level++) {
            pixelTotals[level] += snapshot.pixels.levels[level];
            if (snapshot.pixels.levels[level]) assert(snapshot.bindings.includes(snapshot.positionBytes[level]), `Missing level ${level} vertex buffer`);
          }
        };
        await sample();
        for (const [button, x, y, dx, dy] of drags) {
          await evaluate('window.bvhLodProbe.clearBindings()');
          await cdp.call('Input.dispatchMouseEvent', {type: 'mousePressed', x, y, button, buttons: button === 'left' ? 1 : 2, clickCount: 1});
          for (let step = 1; step <= 16; step++) {
            await cdp.call('Input.dispatchMouseEvent', {type: 'mouseMoved', x: x + dx * step / 16, y: y + dy * step / 16, button, buttons: button === 'left' ? 1 : 2});
            await evaluate('new Promise(r => requestAnimationFrame(r))');
          }
          await cdp.call('Input.dispatchMouseEvent', {type: 'mouseReleased', x: x + dx, y: y + dy, button, buttons: 0, clickCount: 1});
          await sample();
        }
        if(hysteresis){
          const point=await evaluate("(()=>{const r=document.querySelector('#hysteresis').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()");
          for(const type of ['mousePressed','mouseReleased'])await cdp.call('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
          await sample(snapshots.at(-1).stats.rebuildCount+1);assert.equal(snapshots.at(-1).hysteresis,0,'Disabling history must restore strict distance without a page refresh');
          const afterPolicy=snapshots.at(-1).stats.rebuildCount;await sample(afterPolicy);assert.equal(snapshots.at(-1).stats.rebuildCount,afterPolicy,'The unchanged policy must settle without further rebuilds');
        }
        await evaluate("document.querySelector('#result').textContent = JSON.stringify({status:'passed'}); document.querySelector('#result').dataset.status = 'passed'");
      }});
    assert.equal(report.status, 'passed', JSON.stringify(report));
    const served = report.httpProvenance?.files ?? [];
    assert(served.length && served.every(file => sha(resolve(root, file.sourcePath)) === file.sha256), 'Served-byte provenance mismatch');
  } catch (error) { report = {...report, status: 'failed', error: String(error.stack ?? error)}; }
  if (report.visualCapture?.pngBase64) delete report.visualCapture.pngBase64;
  writeFileSync(resolve(out, `${id}.json`), JSON.stringify({snapshots, report}, null, 2) + '\n');
  summaries.push({radius,hysteresis, status: report.status, samples: snapshots.length, pixels: snapshots.map(s => s.pixels),distanceOrder:snapshots.map(s=>s.distanceOrder), error: report.error});
  console.log(JSON.stringify(summaries.at(-1)));
  if (report.status !== 'passed') break;
}
const changed = files.filter(path => sha(path) !== fingerprints[relative(root, path)]);
const status = summaries.length === cases.length && summaries.every(report => report.status === 'passed') && pixelTotals.every(count => count > 0) && historyOverlaps>0 && !changed.length ? 'passed' : 'failed';
writeFileSync(resolve(out, 'summary.json'), JSON.stringify({status, fingerprints, changed, pixelTotals,historyOverlaps,summaries}, null, 2) + '\n');
if (status !== 'passed') process.exitCode = 1;
