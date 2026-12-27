// Check the real render-only first surface and both interactive replays
// against pre-change SDK bytes. No readbacks in the timing fixture.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {verifyKit,sha} from './identity.mjs';

const [dir,digest,oldRaw,sourceRoot,output,...ids]=process.argv.slice(2);
assert(ids.length,'Supply kit, SHA, prior raw captures, source checkout, new output directory and asset IDs');
const root=resolve(dir);
const kit=await verifyKit(root,digest);
const {runChromeWebGpuFixture}=await import(pathToFileURL(join(root,'runner/chrome-runner.mjs')));
const probe=resolve(output),inputs=join(probe,'inputs');
await mkdir(probe);
await mkdir(inputs);
await writeFile(join(probe,'single.html'),'<pre id="result"></pre><script type="module" src="./single.mjs"></script>');
await writeFile(join(probe,'single.mjs'),String.raw`
import {captureSDK} from '/sdk.js';
const node=document.querySelector('#result');
try {
  const id=new URLSearchParams(location.search).get('case');
  const asset=await (await fetch('/cases/'+id+'/asset.json')).json();
  // captureSDK resolves package paths relative to location.href.
  asset.directory='/'+asset.directory;
  asset.traceOff=true;
  const {viewport,dpr}=asset.steps[0];
  const measure=Object.assign(async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
    n=>n.toString(16).padStart(2,'0')).join(''),{singlePlayer:true});
  const result=await captureSDK(asset,[{id:'0',viewport,dpr,dt:0,values:{}}],measure);
  if(result.failure)throw Error(JSON.stringify(result.failure));
  node.textContent=JSON.stringify({hash:result.observations[0].image,errors:result.errors,
    leases:result.leases,cacheEntries:result.cacheEntries});
  node.dataset.status='captured';
} catch(e){node.textContent=String(e.stack??e);node.dataset.status='failed';}
`);
const report={kit:digest,rows:[]};
for(const id of ids){
  const item=kit.assets.find(a=>a.id===id);
  const bytes=await readFile(join(sourceRoot,item.relativePath));
  assert.equal(sha(bytes),item.sha256);
  await writeFile(join(inputs,id+'.riv'),bytes);
  const spec=JSON.parse(await readFile(join(root,'site/cases',id,'asset.json')));
  for(const browser of ['edge','chrome']){
    const exe=browser==='chrome'?'Google/Chrome/Application/chrome.exe':'Microsoft/Edge/Application/msedge.exe';
    const browserPath=[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA]
      .filter(Boolean).map(dir=>join(dir,exe)).find(existsSync);
    assert(browserPath);
    const common={root:join(root,'site'),query:{case:id},browserPath,timeoutMs:300000,acceptedStatuses:['captured'],
      mounts:[{prefix:'/inputs',directory:inputs},{prefix:'/probe',directory:probe}]};
    const prev=await readFile(join(oldRaw,browser+'-'+id+'-replays.json.gz'));
    const extract=a=>a.cases.sdk.flatMap(r=>{
      assert(!r.failure && !r.error && !r.errors.length && !r.leases && !r.cacheEntries);
      return r.observations.map(f=>f.image.surfaceSha256);
    });
    const baseline=extract(JSON.parse(gunzipSync(prev)));
    assert.equal(baseline.length,spec.replays*spec.steps.length);
    const single=await runChromeWebGpuFixture({...common,fixture:'probe/single.html'});
    assert(single.browserEvidence.nativeBackend && !single.errors.length && !single.leases && !single.cacheEntries);
    const full=await runChromeWebGpuFixture({...common,fixture:'index.html'});
    assert(full.browserEvidence.nativeBackend);
    const replay=extract(full);
    const identical=replay.filter((hash,i)=>baseline[i]===hash).length;
    report.rows.push({browser,id,sourceSha256:item.sha256,previousCapture:sha(prev),single:single.hash,
      expected:baseline[0],frames:replay.length,identical,replay});
    await writeFile(join(probe,'frames.json'),JSON.stringify(report,null,2)+'\n');
    console.log(browser,id,identical,'/',baseline.length,single.hash===baseline[0]);
    assert.deepEqual(replay,baseline);
    assert.equal(single.hash,baseline[0]);
  }
}
