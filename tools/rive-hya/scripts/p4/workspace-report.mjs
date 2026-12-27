// A workspace run can locate regressions but cannot certify a published SDK.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {readFile,writeFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {sha,verifyKit} from './identity.mjs';
import {collect} from './collect.mjs';

const [kit,digest,root,output,editorEvidence]=process.argv.slice(2);
const manifest=await verifyKit(kit,digest);
assert(manifest.workspace);
const matrix=await collect(kit,digest,[root]);
assert.equal(matrix.admittedRows,0);
const device=JSON.parse(await readFile(join(root,'device.json')));
const surfaces=JSON.parse(await readFile(join(root,'surfaces/index.json')));
const {measurement}=JSON.parse(await readFile(join(kit,'plan.json')));
const hardware={gpu:device.machine.gpu,windowsBuild:device.machine.windowsBuild};
const observed=matrix.matrix.filter(row=>row.slot===device.slot);
const samples=[],totals={};
for(const row of observed){
  const source=device.rows.find(r=>r.id===row.asset&&r.browser===row.browser);
  const capture=surfaces.rows.find(r=>r.id===row.asset&&r.browser===row.browser);
  const summary=totals[row.browser]??={cases:0,expected:0,sampled:0,full:0,fullCompared:0,
    clean:0,performancePairs:0,channels:{}};
  summary.cases++;
  summary.expected+=row.expectedFrames;
  summary.sampled+=row.samplePixelPassed;
  summary.full+=row.fullResolution?.passed??0;
  summary.fullCompared+=row.fullResolution?.compared??0;
  if(row.resourcesClean)summary.clean++;
  if(!row.failures.length && ['sdk','official'].every(k=>{
    const stats=row.owners[k];
    return stats?.frames===measurement.frameSampleCount && stats.gpuSamples===measurement.measuredIterations &&
      stats.warmup===measurement.warmupIterations && stats.energyMj>0 && !stats.error && stats.missing?.length===0;
  }))summary.performancePairs++;
  for(const [name,c] of Object.entries(row.channels??{})){
    const counts=summary.channels[name]??={};
    counts[c.status]=(counts[c.status]??0)+1;
  }
  const details={browser:row.browser,asset:row.asset,product:source.replay?.browser.product,
    samplePassed:row.samplePixelPassed,expected:row.expectedFrames,
    full:row.fullResolution,repeatability:row.repeatability,resourcesClean:row.resourcesClean,
    channels:Object.fromEntries(Object.entries(row.channels??{}).map(([k,v])=>[k,v.status])),
    channelIssues:Object.fromEntries(Object.entries(row.channels??{}).filter(([,v])=>v.status!=='matched-observations')),
    formal:row.formal.status,
    failures:row.failures,raw:source.files,performance:row.owners};
  if(capture.file){
    const raw=await readFile(join(root,'surfaces',capture.file.path));
    assert.equal(sha(raw),capture.file.sha256);
    const r=JSON.parse(gunzipSync(raw)), seen=new Map();
    const frameBytes=f=>gunzipSync(Buffer.from(r.surfaces[f.sha256],'base64'),{maxOutputLength:f.width*f.height*4});
    details.surfaceFile=capture.file;
    details.differences=[];
    details.maxByteDelta=0;
    for(const a of r.frames.official){
      const b=r.frames.sdk.find(f=>f.step===a.step && f.replay===a.replay);
      if(!b||a.sha256===b.sha256)continue;
      const key=a.sha256+'/'+b.sha256;
      if(!seen.has(key)){
        const left=frameBytes(a),right=frameBytes(b);
        assert.equal(left.length,right.length);
        let max=0,count=0,x0=a.width,y0=a.height,x1=-1,y1=-1;
        for(let i=0;i<left.length;i+=4){
          let delta=0;
          for(let j=i;j<i+4;j++)delta=Math.max(delta,Math.abs(left[j]-right[j]));
          max=Math.max(max,delta);
          if(delta<=2)continue;
          const x=i/4%a.width,y=Math.floor(i/4/a.width);
          count++;x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y,y0);y1=Math.max(y,y1);
        }
        seen.set(key,{max,count,...(count && {bounds:[x0,y0,x1,y1]})});
      }
      const stats=seen.get(key);
      details.maxByteDelta=Math.max(details.maxByteDelta,stats.max);
      if(stats.count)details.differences.push({replay:a.replay,step:a.step,width:a.width,height:a.height,...stats});
    }
  }
  samples.push(details);
}
let editor;
if(editorEvidence){
  const bytes=await readFile(editorEvidence);
  const proof=JSON.parse(bytes);
  assert.equal(proof.sdkSha256,manifest.sdkSha256);
  assert.equal(proof.kitSha256,digest);
  assert.equal(proof.sourceDigest,manifest.sourceDigest);
  assert.equal(proof.rows.length,manifest.assets.length);
  for(const asset of manifest.assets){
    const item=proof.rows.find(row=>row.name===asset.id+'.hyapack');
    assert.equal(item.input,asset.sha256);
    assert.deepEqual(item.selection,Object.fromEntries(Object.entries(asset.selection).filter(([,v])=>v!=null)));
  }
  editor={evidenceSha256:sha(bytes),version:proof.editorKit,archive:proof.archive,reference:proof.reference};
}
await writeFile(output,JSON.stringify({kind:'rive-workspace-fidelity@1',qualification:matrix.qualification,
  kitSha256:digest,sourceDigest:manifest.sourceDigest,editor,measurement,
  assets:manifest.assets.map(({id,sha256,hyaSha256,scenarioSha256})=>({id,sha256,hyaSha256,scenarioSha256})),
  sdkSha256:manifest.sdkSha256,installedSdk:manifest.installedSdk,reference:manifest.runtime,
  hardware,device:surfaces.deviceSha256,status:matrix.status,required:matrix.expectedRows,
  captured:matrix.capturedRows,admitted:matrix.admittedRows,totals,samples},null,2)+'\n');
console.log(JSON.stringify(totals));
