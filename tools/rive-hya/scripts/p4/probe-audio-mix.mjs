// Supplemental comparison using the frozen original, an isolated unity-gain
// control and real native Web Audio nodes. Does not alter the device gate.
import {readFile,writeFile,mkdir,mkdtemp,copyFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {sha,verifyKit} from './identity.mjs';

const [kit,digest,source,engine,output]=process.argv.slice(2);
const manifest=await verifyKit(resolve(kit),digest);
const asset=manifest.assets.find(a=>a.id==='official-game-menu-ad-police-files');
const original=await readFile(join(source,asset.relativePath));
assert.equal(sha(original),asset.sha256);
const site=resolve(kit,'site');
const doc=JSON.parse(await readFile(join(site,'cases',asset.id,'composition.json')));
const {cues}=doc.parts.find(p=>p.extension==='org.haiyue.audio-events@1').document;
const gains=new Map();
for(const cue of cues){
  assert.equal(cue.rate,1);
  assert.equal(cue.offsetFrames,0);
  assert.equal(cue.overlap,'allow');
  if(gains.has(cue.resource))assert.equal(gains.get(cue.resource),cue.gain);
  gains.set(cue.resource,cue.gain);
}
// Audio volume property 530, little-endian float followed by terminator.
// Fail closed if the pinned fixture loses its unique per-resource controls.
const unit=Buffer.from(original);
assert.equal(gains.size,4);
for(const gain of gains.values()){
  const token=Buffer.from([0x92,4,0,0,0,0,0]);
  token.writeFloatLE(gain,2);
  const offset=original.indexOf(token);
  assert(offset>0 && original.lastIndexOf(token)===offset);
  unit.writeFloatLE(1,offset+2);
}
const root=await mkdtemp(resolve('artifacts/mixer-'));
await mkdir(join(root,'inputs'));
await writeFile(join(root,'inputs',asset.id+'.riv'),original);
await writeFile(join(root,'inputs','control.riv'),unit);
for(const name of ['official.mjs','load-file.mjs','layer-state-observation.mjs','sdk.js','rive.js','rive.wasm'])
  await copyFile(join(site,name),join(root,name));
await copyFile(join(import.meta.dirname,'audio-output-witness.mjs'),join(root,'audio-output-witness.mjs'));
await writeFile(join(root,'index.html'),'<pre id="result"></pre><script type="module" src="mix.mjs"></script>');
await writeFile(join(root,'host.html'),'<script type="module" src="host.mjs"></script>');

const stress=process.argv.includes('--clock-step');
async function host(id,mode,stress){
  const asset=await (await fetch('cases/'+id+'/asset.json')).json();
  const player=mode==='player', blocks=[], starts=[];
  const {observeOutput}=await import('./audio-output-witness.mjs');
  const witness=await observeOutput(asset,player?'hya':'rive',{
    step:2048/48000, overlap:mode==='mix',
    collect(frame,data,rate,size){
      if(rate!==48000||size!==2048)throw Error('Unexpected reference audio profile');
      blocks[frame]=data;
    },
  });
  if(mode==='control')asset.sourcePath='/inputs/control.riv';
  let frame=0,capture;
  const clockSteps=[];
  if(player){
    if(stress){
      // Stall only the first clock read of an input dispatch. Observe the
      // real mixer clock before and after. Do not change reported samples,
      // deadlines, or timestamps on the AudioBufferSourceNode.
      const proto=BaseAudioContext.prototype;
      const time=Object.getOwnPropertyDescriptor(proto,'currentTime');
      Object.defineProperty(proto,'currentTime',{...time,get(){
        const current=time.get.call(this);
        if(this instanceof AudioContext && this.state==='running' &&
            !clockSteps.some(step=>step.frame===frame) && new Error().stack.includes('.dispatchCue')){
          const deadline=performance.now()+100;
          let advance;
          do {
            advance=Math.round((time.get.call(this)-current)*this.sampleRate);
          } while(advance<512 && performance.now()<deadline);
          clockSteps.push({frame,advance});
        }
        return current;
      }});
    }
    const params=new WeakMap(), links=new WeakMap(), events=new WeakMap();
    function observe(proto,key,record){
      const original=proto[key];
      proto[key]=function(...args){
        const result=original.apply(this,args);
        record(this,...args);
        return result;
      };
    }
    observe(AudioParam.prototype,'setValueAtTime',(param,value,time)=>params.set(param,{value,time}));
    observe(AudioNode.prototype,'connect',(node,next)=>links.set(node,next));
    observe(AudioBufferSourceNode.prototype,'start',(node,when=0,offset=0)=>{
      const ctx=node.context, gain=links.get(node);
      if(!(gain instanceof GainNode)||links.get(gain)!==ctx.destination)throw Error('Unexpected audio graph');
      const entry={frame,when,offset,now:ctx.currentTime,contextRate:ctx.sampleRate,state:ctx.state,
        rate:params.get(node.playbackRate),gain:params.get(gain.gain),loop:node.loop,stops:[],
        samples:node.buffer.length,sourceRate:node.buffer.sampleRate,buffer:node.buffer};
      events.set(node,entry);
      starts.push(entry);
      witness.start(node.buffer);
    });
    observe(AudioBufferSourceNode.prototype,'stop',(node,when=0)=>events.get(node).stops.push({frame,when}));
    capture=(await import('./sdk.js')).captureSDK;
  }else{
    await new Promise((ok,fail)=>{
      const script=document.createElement('script');
      script.onload=ok;script.onerror=fail;script.src='./rive.js';document.head.append(script);
    });
    rive.RuntimeLoader.setWasmUrl(new URL('./rive.wasm',document.baseURI).href);
    rive.RuntimeLoader.setWasmFallbackUrl(null);
    capture=(await import('./official.mjs')).captureOfficial;
  }
  const raw=await capture({...asset,freshReference:false},asset.steps,async()=>{
    await witness.advance(frame++);
    return {hash:'mix-probe'};
  });
  if(raw.error||raw.errors?.length||frame!==asset.steps.length)throw Error(JSON.stringify([frame,raw.error,raw.errors]));
  return {frame,blocks,starts,clockSteps,output:witness.observations};
}
await writeFile(join(root,'host.mjs'),'window.run='+host.toString());

async function measure(id,stress){
  async function run(mode){
    const iframe=document.createElement('iframe');
    iframe.hidden=true;
    await new Promise((ok,fail)=>{
      iframe.onload=ok;iframe.onerror=fail;iframe.src='./host.html';document.body.append(iframe);
    });
    try{return await iframe.contentWindow.run(id,mode,stress);}
    finally{iframe.remove();}
  }
  const ref=await run('reference'), control=await run('control'), mix=await run('mix'), player=await run('player');
  const step=2048, length=(ref.frame-1)*step+mix.blocks.at(-1)[0].length;
  const channels=[0,1];
  function compare(actual,expected){
    let aa=0,bb=0,ab=0,peak=0;
    for(const c of channels)for(let i=0;i<actual[c].length;i++){
      const a=actual[c][i], b=expected[c][i];
      aa+=a*a;bb+=b*b;ab+=a*b;peak=Math.max(peak,Math.abs(a-b));
    }
    return {scale:ab/bb,relativeResidual:Math.sqrt(Math.max(0,1-ab*ab/(aa*bb))),peak};
  }
  function checkMix(actual,voices){
    let overlap=0;
    const total=channels.map(()=>new Float32Array(length));
    for(let i=0;i<length;i++){
      let active=0;
      for(const {start,data} of voices){
        if(i<start||i>=start+data[0].length)continue;
        if(data[0][i-start]||data[1][i-start])active++;
        for(const c of channels)total[c][i]+=data[c][i-start];
      }
      if(active>1)overlap++;
    }
    return {...compare(actual,total),overlap};
  }
  const mixedPCM=channels.map(c=>{
    const data=new Float32Array(length);
    mix.blocks.forEach((b,i)=>data.set(b[c],i*step));
    return data;
  });
  const reference=checkMix(mixedPCM,ref.output.map(({frame})=>({start:frame*step,data:ref.blocks[frame]})));
  // Replay the observed native graph on a common sample clock. Keep real
  // dispatch and cleanup times separate from this controlled overlap test.
  async function render(voices,isolated){
    const ctx=new OfflineAudioContext(2,length,48000);
    for(const voice of voices){
      const src=ctx.createBufferSource(), gain=ctx.createGain();
      src.buffer=voice.buffer;
      gain.gain.value=voice.gain.value;
      src.playbackRate.value=voice.rate.value;
      src.connect(gain);gain.connect(ctx.destination);
      const when=isolated?0:voice.frame*step/48000;
      src.start(when,voice.offset);
      src.stop(when+(voice.stops[0].when-voice.when));
    }
    const out=await ctx.startRendering();
    return channels.map(c=>out.getChannelData(c));
  }
  const isolated=await Promise.all(player.starts.map(async voice=>({
    start:voice.frame*step,data:await render([voice],true),
  })));
  const native=await render(player.starts,false);
  const replay=checkMix(native,isolated);
  // Report the actual discrepancy separately. The comparison below also
  // isolates waveform error after accounting for the reference callback queue.
  function correlation(a,b,offset=0){
    let dot=0,aa=0,bb=0;
    for(const c of channels){
      for(let i=0;i<a[c].length;i++){
        const x=a[c][i], y=b[c][i-offset]??0;
        dot+=x*y;aa+=x*x;bb+=y*y;
      }
    }
    return dot/Math.sqrt(aa*bb);
  }
  const combined=channels.map(()=>new Float32Array(length));
  const onsets=ref.output.map(({lag,frame},i)=>{
    const {data,start}=isolated[i];
    let best=-1,shift;
    for(let offset=lag-12;offset<=lag+12;offset++){
      const score=correlation(ref.blocks[frame],data,offset);
      if(score>best){best=score;shift=offset;}
    }
    for(const c of channels)for(let k=0;k<data[c].length&&start+shift+k<length;k++){
      if(start+shift+k>=0)combined[c][start+shift+k]+=data[c][k];
    }
    return {frame,shift,stereoCorrelation:best};
  });
  const crossRuntime={onsets,rawCorrelation:correlation(mixedPCM,native),
    queueAlignedCorrelation:correlation(mixedPCM,combined)};
  return {userAgent:navigator.userAgent,clockSteps:player.clockSteps,advances:ref.frame,rate:48000,block:step,reference,replay,crossRuntime,
    referenceCues:ref.output.map(c=>({...c,gain:compare(ref.blocks[c.frame],control.blocks[c.frame])})),
    controlCues:control.output,playerCues:player.output,
    dispatch:player.starts.map(({buffer,...v})=>({...v,
      leadFrames:Math.round((v.when-v.now)*v.contextRate),
      durationErrorFrames:(v.stops[0].when-v.when-v.samples/v.sourceRate)*v.contextRate,
    }))};
}
await writeFile(join(root,'mix.mjs'),`
const result=document.querySelector('#result');
try{
  result.textContent=JSON.stringify(await (${measure.toString()})(${JSON.stringify(asset.id)},${stress}));
  result.dataset.status='captured';
}catch(e){result.textContent=String(e.stack);result.dataset.status='failed';}
`);
const {runChromeWebGpuFixture}=await import(pathToFileURL(resolve(engine,'scripts/webgpu-gate/chrome-runner.mjs')));
const {networkEvidence,...report}=await runChromeWebGpuFixture({root,fixture:'index.html',timeoutMs:300000,
  mounts:[{prefix:'/cases',directory:join(site,'cases')}],acceptedStatuses:['captured']});
const evidence={kit:digest,source:sha(original),control:sha(unit),id:asset.id,
  scope:'Stepped reference mixer, native HYA scheduling and controlled offline replay. No device output latency measurement.',
  gains:Object.fromEntries(gains),...report};
await writeFile(output,JSON.stringify(evidence,null,2)+'\n');
console.log(report.reference, report.replay);
const {referenceCues,controlCues,playerCues,dispatch,reference,replay,block}=report;
assert.equal(report.advances,20);
assert.deepEqual(referenceCues.map(c=>c.frame),[3,5,11,17]);
assert.equal(new Set(referenceCues.map(c=>c.id)).size,gains.size);
const sequence=items=>items.map(({frame,id})=>[frame,id]);
for(const list of [referenceCues,controlCues,playerCues]){
  assert.deepEqual(sequence(list),sequence(referenceCues));
  for(const cue of list)assert(cue.score>0.8 && cue.score-cue.runnerUp>0.5,'Ambiguous PCM match');
}
assert.equal(dispatch.length,referenceCues.length);
if(stress){
  assert.deepEqual(report.clockSteps.map(s=>s.frame),referenceCues.map(c=>c.frame));
  assert(report.clockSteps.every(s=>s.advance>=512),'Audio clock did not advance by four quanta');
}
for(const [index,cue] of referenceCues.entries()){
  assert(Math.abs(cue.gain.scale-gains.get(cue.id))<1e-6 && cue.gain.relativeResidual<1e-6);
  const v=dispatch[index];
  assert.equal(v.frame,cue.frame);
  assert.equal(v.state,'running');
  assert.equal(v.contextRate,report.rate);
  assert.equal(v.gain.value,gains.get(cue.id));
  assert.equal(v.rate.value,1);
  assert.equal(v.offset,0);
  assert.equal(v.loop,false);
  assert.equal(v.stops[0].frame,v.frame);
  assert(Math.abs(v.durationErrorFrames)<=1,'Voice duration differs by more than one output sample');
  assert(Math.abs(v.leadFrames)<=128,'Dispatch outside one render quantum');
  assert(Math.abs(v.gain.time-v.when)*report.rate<=128 && Math.abs(v.rate.time-v.when)*report.rate<=128);
  assert(v.stops.slice(1).every(s=>s.frame===report.advances),'Unexpected early cancellation');
  assert(Math.abs(cue.lag-controlCues[index].lag)<=1);
  assert(Math.abs(cue.lag-(index?block:0))<=12,'Reference mixer onset moved by more than the resampler search radius');
}
for(const mix of [reference,replay]){
  assert(mix.overlap>0,'No overlapping samples exercised');
  assert(Math.abs(mix.scale-1)<1e-6 && mix.peak<1e-6,'Overlap changed gain or dropped samples');
}
assert(report.crossRuntime.queueAlignedCorrelation>0.8);
for(const [index,cue] of report.crossRuntime.onsets.entries()){
  assert(cue.stereoCorrelation>0.8 && Math.abs(cue.shift-referenceCues[index].lag)<=12);
}
