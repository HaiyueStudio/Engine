// Supplemental host evidence only. A mixed output buffer cannot identify
// individual Rive cues and must never satisfy the paired scheduler check.
import {copyFile, mkdir, mkdtemp, writeFile, readFile} from 'node:fs/promises';
import {resolve, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {verifyKit,sha} from './identity.mjs';

const [kit,digest,source,engine,output,mode]=process.argv.slice(2);
assert(mode===undefined || mode==='--clicks');
const clicks=mode==='--clicks';
assert(output,'Supply kit, kit digest, Rive checkout, Engine and output JSON');
const manifest=await verifyKit(resolve(kit),digest);
const {runChromeWebGpuFixture}=await import(pathToFileURL(resolve(engine,'scripts/webgpu-gate/chrome-runner.mjs')));
const root=await mkdtemp(resolve('artifacts/audio-probe-'));
await mkdir(join(root,'inputs'));
const assets=[];
for(const a of manifest.assets){
  if(clicks && a.id!=='official-game-menu-ad-police-files')continue;
  const dir=join(kit,'site','cases',a.id);
  const document=JSON.parse(await readFile(join(dir,'composition.json')));
  const part=document.parts.find(p=>p.extension==='org.haiyue.audio-events@1');
  if(!part)continue;
  const bytes=await readFile(join(source,a.relativePath));
  assert.equal(sha(bytes),a.sha256);
  await writeFile(join(root,'inputs',a.id+'.riv'),bytes);
  assets.push({id:a.id,source:sha(bytes),cues:part.document.cues.length});
}
assert(assets.length);
if(clicks)await copyFile(join(import.meta.dirname,'audio-output-witness.mjs'),join(root,'audio-output-witness.mjs'));
for(const name of ['official.mjs','load-file.mjs','layer-state-observation.mjs','sdk.js','rive.js','rive.wasm'])
  await copyFile(join(kit,'site',name),join(root,name));
await writeFile(join(root,'index.html'),'<pre id="result"></pre><script type="module" src="./probe.mjs"></script>');
await writeFile(join(root,'probe.mjs'),`
const result=document.querySelector('#result'), rows=[];
try {
 for(const asset of ${JSON.stringify(assets)})for(const side of ['rive','hya']){
  const iframe=document.createElement('iframe');
  iframe.hidden=true;
  await new Promise((ok,fail)=>{
   iframe.onload=ok;iframe.onerror=fail;
   iframe.src='host.html';
   document.body.append(iframe);
  });
  try{rows.push({...asset,side,...await iframe.contentWindow.run(asset.id,side)});}
  finally{iframe.remove();}
 }
 result.textContent=JSON.stringify({rows,userAgent:navigator.userAgent});
 result.dataset.status='captured';
}catch(e){result.textContent=String(e.stack);result.dataset.status='failed';}
`);
await writeFile(join(root,'host.html'),'<script type="module" src="./host.mjs"></script>');
await writeFile(join(root,'host.mjs'),`
window.run=async(id,side)=>{
 const asset=await (await fetch('cases/'+id+'/asset.json')).json();
 const witness=${clicks} ? await (await import('./audio-output-witness.mjs')).observeOutput(asset,side) : null;
 let frame=0;
 const events=[],contexts=new Set();
 for(const [type,keys] of [[BaseAudioContext,['createScriptProcessor','createBufferSource','decodeAudioData']],
                            [AudioBufferSourceNode,['start','stop']]])for(const key of keys){
  const fn=type.prototype[key];
  if(!fn)continue;
  type.prototype[key]=function(...args){
   const out=fn.apply(this,args);
   if(witness && key==='start' && this.buffer)witness.start(this.buffer);
   const ctx=this.context??this;
   contexts.add(ctx);
   events.push({frame,key,state:ctx.state,sampleRate:ctx.sampleRate,
     ...(key==='start'||key==='stop'?{seconds:args[0]??0,offset:args[1]??0,frames:this.buffer?.length}:{}),
     ...(key==='createScriptProcessor'?{bufferSize:out.bufferSize}:{})});
   return out;
  };
 }
 let capture;
 if(side==='rive'){
  await new Promise((ok,fail)=>{
   const script=document.createElement('script');
   script.onload=ok;script.onerror=fail;script.src='./rive.js';document.head.append(script);
  });
  rive.RuntimeLoader.setWasmUrl(new URL('./rive.wasm', document.baseURI).href);
  rive.RuntimeLoader.setWasmFallbackUrl(null);
  capture=(await import('./official.mjs')).captureOfficial;
 }else capture=(await import('./sdk.js')).captureSDK;
 const raw=await capture({...asset,freshReference:false},asset.steps,async()=>{
   if(witness)await witness.advance(frame);
   frame++;
   return {hash:'audio-probe'};
 });
 if(raw.error||raw.errors?.length||frame!==asset.steps.length)throw Error(JSON.stringify([frame,raw.error,raw.errors]));
 return {frame,events,contexts:contexts.size,...(witness && {output:witness.observations})};
};
`);
const {rows,userAgent}=await runChromeWebGpuFixture({root,fixture:'index.html',timeoutMs:180000,
  mounts:[{prefix:'/cases',directory:resolve(kit,'site/cases')}],acceptedStatuses:['captured']});
assert.equal(rows.length,assets.length*2);
const evidence=clicks
  ? {kit:digest,userAgent,channel:'isolatedAudioOutput',scope:'Isolated click sequence, Rive mixer PCM vs HYA source starts. Excludes clock, gain and overlap.',rows}
  : {kit:digest,userAgent,channel:'audioSchedule',scope:'Web Audio host calls only',rows};
await writeFile(output,JSON.stringify(evidence,null,2)+'\n');
if(clicks){
  const [reference,player]=rows;
  assert.equal(reference.output.length,4);
  assert.equal(new Set(reference.output.map(o=>o.id)).size,4);
  for(const row of rows) for(const item of row.output)
    assert(item.score>0.8 && item.score-item.runnerUp>0.5,'Ambiguous isolated cue');
  const sequence=row=>row.output.map(({frame,id})=>[frame,id]);
  assert.deepEqual(sequence(player),sequence(reference),'Cue resource or advance differs');
}
console.log(rows.map(({side,id,frame,events})=>[id,side,frame,events.map(e=>e.key)]));
