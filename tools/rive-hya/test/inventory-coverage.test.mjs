import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const load=(pass,name)=>JSON.parse(readFileSync(new URL('./evidence/'+pass+'/'+name+'.json',import.meta.url)));
for(const [baseline,pass,initial] of [['pass19','pass20',464],['pass20','pass21',430],['pass21','pass22',370]])
test(pass+' Inventory changes reconcile by coordinate, step and browser on the same reference frames',()=>{
  const report=load(pass,'inventory');
  const previous=load(baseline,'fidelity'), current=load(pass,'fidelity');
  const surfaces=load(pass,'surfaces');
  assert.equal(report.asset,'official-inventory-demo-v2');
  assert.equal(report.baseline,previous.kitSha256);
  assert.equal(report.kit,current.kitSha256);
  assert.equal(report.tolerance,2);
  assert.deepEqual(report.rows.map(r=>r.browser),['chrome','edge']);
  for(const row of report.rows){
    const match=s=>s.asset===report.asset && s.browser===row.browser;
    const before=previous.samples.find(match), after=current.samples.find(match);
    assert.equal(before.expected,after.expected);
    assert.equal(row.skipped,0);
    assert.equal(row.frames.length,after.expected);
    assert.equal(new Set(row.frames.map(f=>[f.replay,f.step].join('/'))).size,after.expected);
    const {repaired,retained,added}=row.totals;
    for(const name of ['repaired','retained','added']){
      for(const items of [row.frames,row.positions])
        assert.equal(items.reduce((n,item)=>n+item[name],0),row.totals[name]);
    }
    for(const f of row.frames){
      const same=d=>d.step===f.step && d.replay===f.replay;
      assert.equal(f.repaired+f.retained,before.differences.find(same)?.count??0);
      assert.equal(f.added+f.retained,after.differences.find(same)?.count??0);
    }
    const surface=surfaces.metrics.find(match);
    assert.equal(repaired+retained,initial);
    assert.equal(added+retained,surface.pixels);
    assert(repaired>added);
    if(pass==='pass21'){
      assert.deepEqual(row.totals,{repaired:62,retained:368,added:2});
      assert.deepEqual(surface.histogram,{'3':352,'4':18});
      assert(row.frames.every(f=>f.step==='0' ? f.added===1 : f.added===0));
    }
    if(pass==='pass22'){
      assert.deepEqual(row.totals,{repaired:110,retained:260,added:0});
      assert.deepEqual(surface.histogram,{'3':256,'4':4});
      for(const f of row.frames) assert.equal(f.retained,({1280:11,1600:14,1170:7})[f.width]);
      for(const [width,x,y,count] of [[1280,962,343,2],[1170,1012,1440,30]]){
        const point=row.positions.find(p=>p.width===width && p.x===x && p.y===y);
        assert.equal(point.repaired,count);
        assert.equal(point.retained,0);
        assert(point.peak<=report.tolerance);
      }
      // The earlier experiment cleared this point, but the chosen tangent
      // treatment still leaves a three-level error on the two first frames.
      const priorEdge=row.positions.find(p=>p.width===1280 && p.x===1053 && p.y===412);
      assert.equal(priorEdge.repaired+priorEdge.retained,2);
      assert(priorEdge.peak<=priorEdge.oldPeak);
    }
    assert(surface.peak.delta<=4);
    assert.equal(surface.alpha,0);
  }
});
