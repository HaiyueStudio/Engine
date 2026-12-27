// Count repaired, retained and newly out-of-tolerance coordinates only
// when the reference image is identical. Keep the denominator per replay.
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {sha} from './identity.mjs';

const [oldEvidence,oldRaw,evidence,raw,asset,out]=process.argv.slice(2);
assert(out,'Expected old evidence, old device, new evidence, new device, asset id and output path');
const read=dir=>JSON.parse(readFileSync(join(dir,'fidelity.json')));
const before=read(oldEvidence), after=read(evidence);
const report={asset,baseline:before.kitSha256,kit:after.kitSha256,tolerance:2,rows:[]};
function archive(doc,dir,browser) {
  const sample=doc.samples.find(s=>s.asset===asset&&s.browser===browser);
  assert.equal(sample.full.expected,sample.full.compared);
  const {path,sha256}=sample.surfaceFile;
  assert.equal(path,browser+'-'+asset+'.json.gz');
  const bytes=readFileSync(join(dir,'surfaces',path));
  assert.equal(sha(bytes),sha256);
  const {frames,surfaces}=JSON.parse(gunzipSync(bytes));
  function image(frame) {
    const data=gunzipSync(Buffer.from(surfaces[frame.sha256],'base64'),{maxOutputLength:frame.width*frame.height*4});
    assert.equal(data.length,frame.width*frame.height*4);
    assert.equal(sha(data),frame.sha256);
    return data;
  }
  return {frames,image,sample};
}
const delta=(ref,img,i)=>Math.max(...[0,1,2,3].map(j=>Math.abs(ref[i+j]-img[i+j])));
for(const browser of ['chrome','edge']) {
  const prev=archive(before,oldRaw,browser), next=archive(after,raw,browser);
  assert.equal(prev.sample.expected,next.sample.expected);
  const frames=[], positions=new Map();
  let skipped=0;
  for(const ref of next.frames.official) {
    const {step,replay,width,height}=ref;
    const same=f=>f.step===step && f.replay===replay;
    if(prev.frames.official.find(same)?.sha256!==ref.sha256){skipped++;continue;}
    const r=next.image(ref), a=prev.image(prev.frames.sdk.find(same)), b=next.image(next.frames.sdk.find(same));
    assert.equal(a.length,r.length);assert.equal(b.length,r.length);
    const counts={step,replay,width,height,repaired:0,retained:0,added:0};
    for(let i=0;i<r.length;i+=4) {
      let hit=false;
      for(let j=i;j<i+4;j++)if(Math.abs(r[j]-a[j])>2||Math.abs(r[j]-b[j])>2){hit=true;break;}
      if (!hit) continue;
      const old=delta(r,a,i),current=delta(r,b,i);
      const kind=old<=2?'added':current<=2?'repaired':'retained';
      const x=i/4%width,y=Math.floor(i/4/width),key=[width,height,x,y].join(',');
      const coord=positions.get(key)??{width,height,x,y,repaired:0,retained:0,added:0,oldPeak:0,peak:0};
      counts[kind]++;coord[kind]++;
      coord.oldPeak=Math.max(coord.oldPeak,old);coord.peak=Math.max(coord.peak,current);
      positions.set(key,coord);
    }
    assert.equal(counts.repaired+counts.retained,prev.sample.differences.find(same)?.count??0);
    assert.equal(counts.added+counts.retained,next.sample.differences.find(same)?.count??0);
    frames.push(counts);
  }
  assert.equal(frames.length+skipped,next.sample.expected);
  const total=key=>frames.reduce((n,row)=>n+row[key],0);
  const totals={repaired:total('repaired'),retained:total('retained'),added:total('added')};
  console.log(browser,frames.length,totals);
  report.rows.push({browser,skipped,totals,frames,positions:[...positions.values()]});
}
writeFileSync(out,JSON.stringify(report,null,2)+'\n');
