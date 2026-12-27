// Summarize independent runs without pooling frames across browser launches.
// Usage: node scripts/p4/summarize-sdk-timing.mjs evidence-dir asset-id 3 output.json
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const [directory,asset,roundsText,output]=process.argv.slice(2);
const rounds=Number(roundsText);
assert(directory && asset && output && Number.isSafeInteger(rounds) && rounds>0);
const read=async name=>JSON.parse(await readFile(join(directory,name),'utf8'));
const acceptance=await read('acceptance.json');
const hashes=[acceptance.baselineKitSha256,acceptance.kitSha256];
const sorted=values=>[...values].sort((a,b)=>a-b);
const median=values=>{
  const v=sorted(values);
  return (v[Math.floor((v.length-1)/2)]+v[Math.floor(v.length/2)])/2;
};
const inputs=[], samples=[];
let measurement;
for(let round=1;round<=rounds;round++) for(const reverse of [false,true]){
  const file=(reverse?'edge-reverse':'interleaved')+(round===1?'':'-'+round)+'.json';
  const run=await read(file);
  inputs.push(file);
  assert.equal(run.kind,'hya-interleaved-timing@1');
  assert.deepEqual(run.hashes,hashes);
  measurement??=run.measurement;
  assert.deepEqual(run.measurement,measurement);
  for(const browser of reverse?['edge']:['edge','chrome']){
    const rows=run.rows.filter(r=>r.id===asset && r.browser===browser);
    assert.deepEqual(rows.map(r=>r.index),reverse?[1,0,0,1]:[0,1,1,0],file);
    for(const r of rows){
      assert.equal(r.times.length,measurement.frameSampleCount);
      assert(r.times.every(t=>Number.isFinite(t) && t>=0));
      assert(Number.isFinite(r.firstFrameMs) && r.firstFrameMs>0);
      assert.equal(sorted(r.times)[Math.ceil(.95*r.times.length)-1],r.cpuP95Ms);
      samples.push({...r,frameMedianMs:median(r.times)});
    }
  }
}

const rows=['edge','chrome'].map(browser=>{
  const set=samples.filter(s=>s.browser===browser);
  assert.equal(new Set(set.map(s=>s.product)).size,1);
  const versions=[0,1].map(index=>set.filter(s=>s.index===index));
  assert.equal(versions[0].length,versions[1].length);
  const summary={browser,product:set[0].product,runsPerVersion:versions[0].length};
  for(const field of ['firstFrameMs','frameMedianMs','cpuP95Ms']){
    const [previous,current]=versions.map(v=>v.map(s=>s[field]));
    const baseline=median(previous),candidate=median(current);
    summary[field]={baseline,candidate,changePercent:100*(candidate/baseline-1),
      fasterPairs:current.filter((v,i)=>v<previous[i]).length,
      baselineRange:[Math.min(...previous),Math.max(...previous)],
      candidateRange:[Math.min(...current),Math.max(...current)]};
  }
  return summary;
});
await writeFile(output,JSON.stringify({asset,hashes,inputs,framesPerRun:measurement.frameSampleCount,
  statistic:'median across runs; negative change is faster; adjacent launches paired within each block',rows},null,2)+'\n');
console.log(JSON.stringify(rows));
