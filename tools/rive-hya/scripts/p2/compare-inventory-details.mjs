// Compare raw official/SDK full-resolution captures, independently of the acceptance grid.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

const asset='official-inventory-demo-v2';
function read(path) {
  const bytes=readFileSync(path), doc=JSON.parse(bytes);
  const item=doc.cases.find(c=>c.id===asset);
  assert.ok(item?.observations,'Missing Inventory capture');
  return {sha256:createHash('sha256').update(bytes).digest('hex'), runtime:doc.runtime,
    source:item.inputSha256,scenario:item.scenarioSha256,frames:item.observations};
}
function region(x,y) {
  if ((x>=620 && x<660 && y>=260 && y<296) ||
      (x>=690 && x<785 && y>=163 && y<184) ||
      (x>=1655 && x<1778 && ((y>=260 && y<296)||(y>=730&&y<770)))) return 'digits';
  if ((x>=195 && x<685 && (Math.abs(y-300)<4 || Math.abs(y-937)<4)) ||
      (x>=0 && x<1920 && (Math.abs(y-208)<2 || Math.abs(y-997)<2)) ||
      (Math.abs(x-727)<2 && y>=208 && y<997)) return 'panels';
  // Repeated 96-unit slots, pitch 105. Include both sides of the silhouette.
  if (x>=1358 && x<1774 && ((y>=298 && y<=715)||(y>=772 && y<873))) {
    const dx=(x-1360+105)%105, dy=(y-(y>740?774:300)+105)%105;
    if (Math.min(dx,96-dx)<15 && Math.min(dy,96-dy)<15) return 'corners';
  }
  return 'other';
}
function compare(reference, sdk, frame) {
  const [w,h]=frame.surface,s=w/1920,t=(h-1080*s)/2;
  const results={};
  for(const key of ['digits','panels','corners','other','total'])
    results[key]={pixels:0,over2:0,maxDelta:0};
  for(let i=0;i<reference.length;i+=4) {
    let d=0;
    for(let k=0;k<4;k++) d=Math.max(d,Math.abs(reference[i+k]-sdk[i+k]));
    const x=(i/4%w+0.5)/s,y=(Math.floor(i/4/w)+0.5-t)/s;
    for (const record of [results[region(x,y)],results.total]) {
      record.pixels++;
      if (d>2) record.over2++;
      record.maxDelta=Math.max(record.maxDelta,d);
    }
  }
  return results;
}
const [beforePath,afterPath,beforeGridPath,afterGridPath]=process.argv.slice(2);
assert.ok(afterGridPath,'Expected before and after full-size captures followed by their two official grid reports');
const a=read(beforePath),b=read(afterPath),grids=[read(beforeGridPath),read(afterGridPath)];
for(const r of [b,...grids])for(const k of ['source','scenario','runtime'])assert.deepEqual(a[k],r[k]);
const frames=[];
for(let i=0;i<3;i++){
  const ref=a.frames.official[0].observations[i], [w,h]=ref.surface;
  const capture=(r,j,k)=>{
    const f=r.frames[k][0].observations[i],g=grids[j].frames[k][0].observations[i];
    for(const frame of [f,g]){
      assert.equal(frame.id,ref.id);
      assert.deepEqual(frame.surface,ref.surface);
    }
    const data=Buffer.from(f.image.fullRgba,'base64');
    assert.equal(data.length,4*w*h);
    assert.equal(f.image.surfaceSha256,g.image.surfaceSha256);
    const sample=Buffer.from(g.image.rgba,'base64');
    for(let y=0;y<64;y++)for(let x=0;x<64;x++){
      const p=Math.floor((y+.5)*h/64)*w+Math.floor((x+.5)*w/64);
      assert.equal(data.readUInt32LE(p*4),sample.readUInt32LE((y*64+x)*4));
    }
    return data;
  };
  const official=capture(a,0,'official');
  assert(official.equals(capture(b,1,'official')),'Official RGBA bytes changed');
  frames.push({step:ref.id,surface:ref.surface,before:compare(official,capture(a,0,'sdk'),ref),
    after:compare(official,capture(b,1,'sdk'),ref)});
}
console.log(JSON.stringify({asset,source:a.source,scenario:a.scenario,runtime:a.runtime,
  captureHashes:[a.sha256,b.sha256],reportHashes:grids.map(g=>g.sha256),
  metric:'First three viewport captures. Max absolute premultiplied RGBA channel error > 2. Regions are spatial diagnostics only.',frames},null,2));
