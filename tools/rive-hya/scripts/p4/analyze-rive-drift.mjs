// Count discrepancies by local RGBA variation without removing any pixel
// from the acceptance decision. A nearby color change does not identify a cause.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {sha} from './identity.mjs';

const [report,raw,out,priorReport]=process.argv.slice(2);
assert(out,'Expected fidelity.json, device folder, output file');
const evidence=readFileSync(report);
const {samples}=JSON.parse(evidence);
const prior=priorReport && readFileSync(priorReport);
const previous=prior && JSON.parse(prior);
const metrics=[];
function delta(a,b,i,j=i) {
  return Math.max(Math.abs(a[i]-b[j]),Math.abs(a[i+1]-b[j+1]),Math.abs(a[i+2]-b[j+2]),Math.abs(a[i+3]-b[j+3]));
}
function compare(a,b,width,height) {
  let peak;
  const histogram={};
  let pixels=0,alpha=0,flatBoth=0,max=0,nearReferenceChange=0;
  for(let i=0;i<a.length;i+=4) {
    const d=delta(a,b,i);
    if(d<=2) continue;
    pixels++;
    histogram[d]=(histogram[d]??0)+1;

    if(Math.abs(a[i+3]-b[i+3])>2)alpha++;
    const x=(i/4)%width,y=Math.floor(i/4/width);
    if(d>max) {
      max=d;
      peak={x,y,delta:d,reference:[...a.subarray(i,i+4)],player:[...b.subarray(i,i+4)]};
    }
    const offsets=[];
    if(x)offsets.push(-4);
    if(x+1<width)offsets.push(4);
    if(y)offsets.push(-4*width);
    if(y+1<height)offsets.push(4*width);
    const varying=image=>offsets.some(offset=>delta(image,image,i,i+offset)>2);
    if(varying(a))nearReferenceChange++;
    else if (!varying(b)) flatBoth++;
  }
  return {pixels,flatBoth,nearReferenceChange,alpha,max,peak,histogram};
}
for(const row of samples) {
  const priorPeak=previous?.metrics.find(m=>m.browser===row.browser && m.asset===row.asset)?.peak;
  if(row.full.expected===row.full.passed && !priorPeak)continue;
  assert.equal(row.full.expected,row.full.compared);
  const {path,sha256}=row.surfaceFile;
  assert.equal(path,row.browser+'-'+row.asset+'.json.gz');
  const bytes=readFileSync(join(raw,'surfaces',path));
  assert.equal(sha(bytes),sha256);
  const {frames,surfaces}=JSON.parse(gunzipSync(bytes));
  const cache=new Map();
  const get=f=>{
    const image=gunzipSync(Buffer.from(surfaces[f.sha256],'base64'),{maxOutputLength:f.width*f.height*4});
    assert.equal(image.length,f.width*f.height*4);
    assert.equal(sha(image),f.sha256);
    return image;
  };
  const summary={browser:row.browser,asset:row.asset,frames:frames.official.length,histogram:{},pixels:0,alpha:0,flatBoth:0,nearReferenceChange:0};
  assert.equal(summary.frames,row.expected);
  for(const r of frames.official) {
    const sameFrame=f=>f.replay===r.replay&&f.step===r.step;
    const h=frames.sdk.find(sameFrame);
    assert.equal(h.width,r.width);
    assert.equal(h.height,r.height);
    // Check the old maximum at its original replay time, even if the
    // whole frame now passes. Never exclude these pixels from the gate.
    if(priorPeak && sameFrame(priorPeak) && r.width===priorPeak.width && r.height===priorPeak.height){
      const {x,y}=priorPeak, offset=4*(y*r.width+x);
      assert(x>=0 && y>=0 && x<r.width && y<r.height);
      const ref=get(r), sdk=get(h);
      const reference=[...ref.subarray(offset,offset+4)];
      summary.previousPeak={replay:r.replay,step:r.step,x,y,previousDelta:priorPeak.delta,
        sameReferencePixel:reference.every((v,i)=>v===priorPeak.reference[i]),
        delta:delta(ref,sdk,offset),reference,player:[...sdk.subarray(offset,offset+4)]};
    }
    const key=[r.sha256,h.sha256,r.width,r.height].join('/');
    if(!cache.has(key))cache.set(key,compare(get(r),get(h),r.width,r.height));
    const m=cache.get(key),known=row.differences.find(sameFrame);
    assert.equal(m.pixels,known?.count??0);
    if(known)assert.equal(m.max,known.max);
    for(const [d,count] of Object.entries(m.histogram))summary.histogram[d]=(summary.histogram[d]??0)+count;
    if(m.max>(summary.peak?.delta??0)){
      summary.peak={replay:r.replay,step:r.step,width:r.width,height:r.height,...m.peak};
    }
    for(const k of ['pixels','alpha','flatBoth','nearReferenceChange'])summary[k]+=m[k];
  }
  assert.equal(Object.values(summary.histogram).reduce((n,count)=>n+count,0),summary.pixels);
  metrics.push(summary);
  console.log(JSON.stringify(summary));
}
writeFileSync(out,JSON.stringify({fidelity:sha(evidence),priorReport:prior && sha(prior),tolerance:2,metrics},null,2)+'\n');
