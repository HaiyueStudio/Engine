import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const bytes=name=>readFileSync(new URL('./evidence/'+name+'.json',import.meta.url));
const evidence=name=>JSON.parse(bytes(name));
const digest=name=>createHash('sha256').update(bytes(name)).digest('hex');
const probe=evidence('runtime-drift/compare');
const versions=evidence('runtime-drift/versions');
const fidelity=evidence('solo-playback/fidelity');

test('runtime comparison uses the same installed package, workload and SDK for both references',()=>{
  assert.equal(versions.baseline,digest('solo-playback/fidelity'));
  assert.equal(versions.kit,fidelity.kitSha256);
  assert.equal(probe.kit,versions.kit);
  assert.equal(probe.player,fidelity.sdkSha256);
  assert.equal(probe.sourceDigest,fidelity.sourceDigest);
  const original=probe.runs[versions.original.version],alternate=probe.runs[versions.alternate.version];
  assert.deepEqual(original.runtime,versions.original);
  assert.deepEqual(alternate.runtime,versions.alternate);
  const expected={solo_index_test:16,solo_nested_layout_switch:3,collapsable_data_binding:3,
    collapsed_nested_databind:30,data_bind_solo:11,layout_solos:12};
  assert.deepEqual(Object.keys(probe.inputs).sort(),Object.keys(expected).sort());
  for(const [name,count] of Object.entries(expected)) {
    const a=original.rows[name],b=alternate.rows[name];
    for(const row of [a,b]) {
      assert(!row.error,row.error);
      assert.equal(row.frames.length,count);
      for(const [i,f] of row.frames.entries()) {
        assert.equal(f.step,i);
        assert.deepEqual(f.unavailable,[]);
        assert.equal(f.rivePose,row.frames.findIndex(t=>f.rive===t.rive));
        assert.equal(f.hyaPose,row.frames.findIndex(t=>f.hya===t.hya));
        assert.equal(f.failedPixels>0,f.max>probe.tolerance);
        assert.deepEqual(f.differentValues,Object.keys(f.riveValues).filter(k=>typeof f.riveValues[k]==='number'
          ? Math.abs(f.riveValues[k]-f.hyaValues[k])>1e-5 : f.riveValues[k]!==f.hyaValues[k]));
      }
    }
    const sdk=({step,dt,input,hya,hyaValues})=>({step,dt,input,hya,hyaValues});
    assert.deepEqual(a.frames.map(sdk),b.frames.map(sdk));
  }
});

test('supplementary renders account for each original frame and preserve the formal decision',()=>{
  const baseline=fidelity.samples.filter(s=>s.browser===versions.browser);
  assert.equal(versions.rows.length,baseline.length);
  for(const sample of baseline) {
    const row=versions.rows.find(r=>r.id===sample.asset);
    assert.equal(row.originalPassed,sample.full.passed);
    assert.equal(row.compared,sample.expected);
    assert.equal(row.sameSdk,row.compared);
    assert.equal(row.originalPixels,sample.differences.reduce((n,f)=>n+f.count,0));
    assert(Number.isSafeInteger(row.alternatePixels)&&row.alternatePixels>=0);
    assert.equal(row.alternatePixels===0,row.alternatePassed===row.compared);
  }
  const surfaces=evidence('runtime-drift/surfaces');
  assert.equal(surfaces.fidelity,versions.baseline);
  const failures=fidelity.samples.filter(s=>s.full.expected!==s.full.passed);
  assert.equal(surfaces.metrics.length,failures.length);
  for(const sample of failures) {
    const r=surfaces.metrics.find(m=>m.asset===sample.asset&&m.browser===sample.browser);
    assert.equal(r.frames,sample.expected);
    assert.equal(r.pixels,sample.differences.reduce((n,f)=>n+f.count,0));
    assert(r.nearReferenceChange+r.flatBoth<=r.pixels && r.alpha<=r.pixels);
  }
});
