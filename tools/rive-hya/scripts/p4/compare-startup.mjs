// Compare actual cold first draws. No replay/capture run is used to warm either player.
// Both installed SDKs use the same consumer and the same frozen conversion.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {cp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {cpus} from 'node:os';
import {setTimeout as sleep} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {prepareBrowser,stageReference} from '../p0/browser-kit.mjs';
import {sha,verifyKit} from './identity.mjs';

const [kitPath,kitDigest,tools,sourceRoot,previous,current,destination,assetId,mode='all']=process.argv.slice(2);
assert(assetId,'Supply kit, kit SHA, Engine tools, Rive source, previous SDK, current SDK, new output folder, asset ID');
const kit=resolve(kitPath), out=resolve(destination);
const manifest=await verifyKit(kit,kitDigest);
const asset=manifest.assets.find(a=>a.id===assetId);
assert(asset && ['all','prepare','run'].includes(mode));
const {runChromeWebGpuFixture}=await import(pathToFileURL(join(kit,'runner/chrome-runner.mjs')));
const json=async f=>JSON.parse(await readFile(f));
const spec=await json(join(kit,'site/cases',assetId,'asset.json'));
const src=await readFile(join(sourceRoot,asset.relativePath));
assert.equal(sha(src),asset.sha256);
assert.equal(spec.sourcePath,'/inputs/'+assetId+'.riv');
const roots=['reference','previous','current','alternate'];
const files=['performance.html','performance.mjs','timing.mjs','official.mjs','load-file.mjs','layer-state-observation.mjs'];
const metadata=join(out,'setup.json');
if(mode!=='run'){
  await mkdir(out);
  await mkdir(join(out,'inputs'));
  await writeFile(join(out,'inputs',assetId+'.riv'),src);
  const installations={};
  for(const label of roots){
    const site=join(out,label);
    await mkdir(site);
    for(const name of files)await cp(join(kit,'site',name),join(site,name));
    await cp(join(kit,'site/cases',assetId),join(site,'cases',assetId),{recursive:true});
    if(label==='alternate'||label==='reference')
      installations[label]=await stageReference(site,label==='alternate'?'2.57.1':'2.40.0');
    else {
      const build=await prepareBrowser(site,resolve(tools),'2.40.0',undefined,resolve(label==='previous'?previous:current));
      const hash=sha(await readFile(join(site,'sdk.js')));
      if(label==='current')assert.equal(hash,manifest.sdkSha256);
      installations[label]={...build.installedSdk,sdkSha256:hash};
    }
  }
  await writeFile(metadata,JSON.stringify({assetId,kitDigest,installations},null,2));
}
if(mode==='prepare')process.exit(0);
const setup=await json(metadata);
assert.equal(setup.kitDigest,kitDigest);
assert.equal(setup.assetId,assetId);
assert.equal(sha(await readFile(join(out,'inputs',assetId+'.riv'))),asset.sha256);
for(const label of roots){
  const site=join(out,label),pin=setup.installations[label];
  for(const file of files)assert.equal(sha(await readFile(join(site,file))),manifest.files['site/'+file]);
  for(const [path,hash] of Object.entries(manifest.files))if(path.startsWith('site/cases/'+assetId+'/'))
    assert.equal(sha(await readFile(join(site,path.slice(5)))),hash);
  if(pin.sdkSha256)assert.equal(sha(await readFile(join(site,'sdk.js'))),pin.sdkSha256);
  else for(const file of ['rive.js','rive.wasm'])assert.equal(sha(await readFile(join(site,file))),pin[file]);
}
const report={kind:'rive-hya-cold-start@1',...setup,sourceSha256:asset.sha256,
  viewport:spec.steps[0].viewport,dpr:spec.steps[0].dpr,selection:spec.selection,
  interval:'before player import through first WebGL finish or WebGPU queue completion, fresh browser profile, localhost',
  rows:[],summary:[]};
const save=()=>writeFile(join(out,'startup.json'),JSON.stringify(report,null,2)+'\n');
// Run the optional load check before opening the fresh browser profile.
// Record every trial, including those that reach the wait limit.
const gated=process.env.RIVE_STARTUP_CHECK_LOAD==='1';
function cpuTimes(){
  let idle=0,total=0;
  for(const {times} of cpus()){
    idle+=times.idle;
    total+=times.user+times.nice+times.sys+times.idle+times.irq;
  }
  return {idle,total};
}
function loadPercent(before,after){
  const elapsed=after.total-before.total;
  return elapsed>0?Math.round(1000*(1-(after.idle-before.idle)/elapsed))/10:null;
}
async function awaitLowerLoad(){
  const samples=[];
  let before=cpuTimes();
  for(let i=0;i<20;i++){
    await sleep(2000);
    const after=cpuTimes(),busy=loadPercent(before,after);
    samples.push(busy);
    if(busy!==null && busy<=40)return {samples,before:after,ready:true};
    before=after;
  }
  return {samples,before,ready:false};
}
const median=list=>{
  const a=list.slice().sort((a,b)=>a-b);
  return (a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2;
};
for(const browser of ['edge','chrome']){
  const exe=browser==='chrome'?'Google/Chrome/Application/chrome.exe':'Microsoft/Edge/Application/msedge.exe';
  const browserPath=[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA]
    .filter(Boolean).map(dir=>join(dir,exe)).find(existsSync);
  assert(browserPath);
  // Rotate and reverse, so each version takes each position once.
  for(const order of [[0,1,2,3],[3,2,1,0],[1,3,0,2],[2,0,3,1],[1,2]])for(const index of order){
    const label=roots[index],startup=order.length===2?'witness':'single';
    const owner=index===0||index===3?'official':'sdk';
    const load=gated?await awaitLowerLoad():undefined;
    const value=await runChromeWebGpuFixture({root:join(out,label),browserPath,fixture:'performance.html',
      mounts:[{prefix:'/inputs',directory:join(out,'inputs')}],query:{case:assetId,owner,startup},
      timeoutMs:120000,acceptedStatuses:['captured']});
    assert(value.browserEvidence.nativeBackend && !value.error && !value.errors.length,JSON.stringify(value.error??value.errors));
    assert.equal(value.owner,owner);
    assert.equal(value.startup,startup);
    assert.equal(value.actualWarmup,1);
    assert.deepEqual(value.missing,[]);
    assert.equal(!!value.marks.evaluation,startup==='witness');
    if(owner==='sdk'){assert.equal(value.leases,0);assert.equal(value.cacheEntries,0);}
    let from=0;
    const phases={};
    let phase='import';
    for(const [key,at] of [...Object.entries(value.marks),['finished',value.firstFrameMs]]){
      assert(Number.isFinite(at)&&at>=from);
      phases[phase]=at-from;
      from=at;phase=key;
    }
    report.rows.push({browser,product:value.browserEvidence.product,label,startup,firstFrameMs:from,parseMs:value.parseMs,phases,
      ...(load && {cpu:{beforePercent:load.samples,ready:load.ready,fixturePercent:loadPercent(load.before,cpuTimes())}})});
    console.log(browser,label,startup,from.toFixed(1));
    await save();
  }
  for(const label of roots){
    const rows=report.rows.filter(r=>r.browser===browser&&r.label===label&&r.startup==='single');
    assert.equal(rows.length,4);
    const times=rows.map(r=>r.firstFrameMs);
    report.summary.push({browser,label,n:rows.length,medianMs:median(times),minMs:Math.min(...times),maxMs:Math.max(...times),
      phaseMediansMs:Object.fromEntries(Object.keys(rows[0].phases).map(k=>[k,median(rows.map(r=>r.phases[k]))]))});
  }
  await save();
}
