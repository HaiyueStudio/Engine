// Supplemental Chrome experiment. Do not modify a signed-off kit, raw
// captures or acceptance decisions. Keep HYA and both replays unchanged.
import assert from 'node:assert/strict';
import {copyFile,mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync,gzipSync} from 'node:zlib';
import {sha,verifyKit} from './identity.mjs';
import {inspectSurfaces} from './surfaces.mjs';

const [kitArg,baseline,rawDir,alternate,source,output]=process.argv.slice(2);
assert(output,'Supply kit, fidelity.json, device folder, alternate runtime directory, source tree and output');
const kit=resolve(kitArg),site=join(kit,'site');
const json=async file=>JSON.parse(await readFile(file));
const evidence=await json(baseline);
const manifest=await verifyKit(kit,evidence.kitSha256);
const root=await mkdtemp(resolve('artifacts/reference-comparison-'));
console.log(root);
const {runChromeWebGpuFixture}=await import(pathToFileURL(join(kit,'runner/chrome-runner.mjs')));
const {compareRiveRgba}=await import(pathToFileURL(join(kit,'oracle/rive-oracle-channel-contract.mjs')));
const report={kit:evidence.kitSha256,baseline:sha(await readFile(baseline)),browser:'chrome',
  original:await json(join(site,'reference.json')),alternate:await json(join(alternate,'reference.json')),rows:[]};
assert.notEqual(report.original.version,report.alternate.version);
await mkdir(join(root,'inputs'));
for(const name of ['rive.js','rive.wasm']) {
  const bytes=await readFile(join(alternate,name));
  assert.equal(sha(bytes),report.alternate[name]);
  await writeFile(join(root,name),bytes);
}
for(const name of ['official.mjs','sdk.js','render-panels.mjs','load-file.mjs'])
  await copyFile(join(site,name),join(root,name));
await copyFile(new URL('./full-browser.mjs',import.meta.url),join(root,'full-browser.mjs'));
await writeFile(join(root,'index.html'),'<meta charset="utf-8"><pre id="result"></pre><script src="./rive.js"></script><script type="module" src="./full-browser.mjs"></script>');
for(const sample of evidence.samples.filter(s=>s.browser==='chrome')) {
  const id=sample.asset,asset=manifest.assets.find(a=>a.id===id);
  const file=await readFile(join(source,asset.relativePath));
  assert.equal(sha(file),asset.sha256);
  await writeFile(join(root,'inputs',id+'.riv'),file);
  const bytes=await readFile(join(rawDir,'surfaces',sample.surfaceFile.path));
  assert.equal(sha(bytes),sample.surfaceFile.sha256);
  const base=JSON.parse(gunzipSync(bytes));
  const raw=await runChromeWebGpuFixture({root,fixture:'index.html',mounts:[{prefix:'/cases',directory:join(site,'cases')}],
    query:{case:id},acceptedStatuses:['captured'],timeoutMs:240000});
  assert.equal(raw.browserEvidence.product,base.browserEvidence.product);
  assert.equal(raw.browserEvidence.nativeBackend,true);
  const archive=gzipSync(Buffer.from(JSON.stringify(raw)));
  await writeFile(join(root,id+'.json.gz'),archive);
  const definition=await json(join(site,'cases',id,'asset.json'));
  const metrics=inspectSurfaces(raw,definition,compareRiveRgba);
  assert.equal(metrics.compared,metrics.expected);
  assert.deepEqual(raw.errors,[]);
  const equal=(owner)=>raw.frames[owner].filter(f=>base.frames[owner].some(b=>b.replay===f.replay&&b.step===f.step&&b.sha256===f.sha256)).length;
  const row={id,hyaSha256:asset.hyaSha256,archive:sha(archive),compared:metrics.compared,originalPassed:sample.full.passed,
    alternatePassed:metrics.passed,sameSdk:equal('sdk'),sameReference:equal('official'),
    originalPixels:sample.differences.reduce((n,f)=>n+f.count,0),
    alternatePixels:metrics.frames.reduce((n,f)=>n+Math.round(f.changedPixelRatio*definition.steps.find(s=>s.id===f.step).viewport.reduce((a,b)=>a*b)*definition.steps.find(s=>s.id===f.step).dpr**2),0)};
  report.rows.push(row);
  await writeFile(output,JSON.stringify(report,null,2)+'\n');
  console.log(id,row.compared,row.originalPassed,row.alternatePassed,row.sameSdk,row.sameReference,row.originalPixels,row.alternatePixels);
}
