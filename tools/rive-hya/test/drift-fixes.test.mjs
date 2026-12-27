import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {checkRuntimeRegression} from '../scripts/p3/runtime-regression.mjs';

const bytes=name=>readFileSync(new URL('./evidence/'+name+'.json',import.meta.url));
const report=name=>JSON.parse(bytes('pass19/'+name));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

test('both frozen WASM references exercise identical archives and model mutations',()=>{
  const run=report('compare');
  const result=checkRuntimeRegression(run);
  assert.equal(result['2.57.1'].frames,75);
  assert.equal(result['2.57.1'].modelDifferences,0);
  assert.equal(result['2.40.0'].modelDifferences,10);
  assert.equal(run.sourceDigest,JSON.parse(bytes('phase-edges')).sourceDigest);
  const frames=run.runs['2.57.1'].rows.collapsed_nested_databind.frames;
  assert.deepEqual(frames[10].hyaValues,{feed:55,echo:55,neckY:-70,deepY:-42,soloIndex:1});
  const late=structuredClone(run);
  for(const r of Object.values(late.runs))r.rows.collapsed_nested_databind.frames[10].hyaValues.echo=777;
  assert.throws(()=>checkRuntimeRegression(late),/collapsed_nested_databind/);
  const missing=structuredClone(run);
  missing.runs['2.57.1'].rows.data_bind_solo.frames.pop();
  assert.throws(()=>checkRuntimeRegression(missing),/data_bind_solo/);
  const pixel=structuredClone(run);
  Object.assign(pixel.runs['2.57.1'].rows.solo_index_test.frames[4],{failedPixels:1,max:3});
  assert.throws(()=>checkRuntimeRegression(pixel),/pixel regression/);
});

test('installed kit, both reference captures and full corpus match the same build',()=>{
  const fidelity=report('fidelity'),probe=report('compare'),versions=report('versions');
  const prior=JSON.parse(bytes('runtime-drift/versions'));
  const preview=JSON.parse(bytes('phase-coverage')),installed=report('coverage');
  assert.equal(versions.baseline,sha(bytes('pass19/fidelity')));
  for(const item of [probe.kit,installed.kitSha256,versions.kit])assert.equal(item,fidelity.kitSha256);
  for(const item of [probe.player,installed.player])assert.equal(item,fidelity.sdkSha256);
  for(const item of [preview,installed,probe])assert.equal(item.sourceDigest,fidelity.sourceDigest);
  for(const entry of [preview,installed]){
    assert.equal(entry.files,644);
    assert.equal(entry.compositions,614);
    assert.equal(entry.passed,614);
  }
  for(const key of ['errors','totals','clean','missingTargets','nestedReasons'])assert.deepEqual(preview[key],installed[key]);
  assert.equal(fidelity.captured,16);
  for(const key of ['original','alternate'])assert.deepEqual(versions[key],probe.runs[versions[key].version].runtime);
  assert.deepEqual(versions.rows.map(r=>r.id).sort(),prior.rows.map(r=>r.id).sort());
  for(const row of versions.rows){
    const before=prior.rows.find(r=>r.id===row.id);
    assert.match(row.archive,/^[0-9a-f]{64}$/);
    assert.equal(row.hyaSha256,fidelity.assets.find(a=>a.id===row.id).hyaSha256);
    assert.equal(row.compared,before.compared);
    assert.equal(row.sameSdk,row.compared);
    for(const name of ['original','alternate']){
      assert(row[name+'Passed']>=before[name+'Passed'],row.id+' '+name+' frames');
      assert(row[name+'Pixels']<=before[name+'Pixels'],row.id+' '+name+' pixels');
    }
  }
});

test('prior peak pixels remain within tolerance on both browsers under the same reference color',()=>{
  const report=name=>JSON.parse(bytes('pass18/'+name));
  const surfaces=report('surfaces'), replay=report('replay-delta');
  assert.equal(surfaces.fidelity,sha(bytes('pass18/fidelity')));
  assert.equal(surfaces.priorReport,sha(bytes('model17/surfaces')));
  assert.equal(replay.baseline,sha(bytes('model17/fidelity')));
  assert.equal(replay.fidelity,surfaces.fidelity);
  assert.equal(surfaces.tolerance,2);
  for(const browser of ['chrome','edge'])for(const asset of ['official-inventory-demo-v2','official-eight-planets-grid']){
    const match=row=>row.browser===browser && row.asset===asset;
    const {previousPeak,peak,pixels}=surfaces.metrics.find(match);
    const before=JSON.parse(bytes('model17/surfaces')).metrics.find(match).peak;
    const counts=replay.rows.find(match);
    assert.deepEqual([previousPeak.replay,previousPeak.step,previousPeak.x,previousPeak.y,previousPeak.reference],
      [before.replay,before.step,before.x,before.y,before.reference]);
    assert(previousPeak.sameReferencePixel && previousPeak.delta<=surfaces.tolerance);
    assert.equal(previousPeak.delta,Math.max(...previousPeak.reference.map((v,i)=>Math.abs(v-previousPeak.player[i]))));
    assert((peak?.delta??0)<before.delta);
    assert.equal(pixels,counts.currentPixels);
    assert(counts.currentPixelsSameReference<counts.previousPixelsSameReference);
  }
});

test('prepared input events under clock pressure preserve the first sample and duration',()=>{
  const {kitSha256}=report('fidelity');
  for(const prefix of ['','edge-']){
    const mix=report(prefix+'mix-load');
    assert.equal(mix.kit,kitSha256);
    assert.deepEqual(mix.clockSteps.map(s=>s.frame),[3,5,11,17]);
    assert.deepEqual(mix.dispatch.map(s=>s.frame),[3,5,11,17]);
    assert(mix.clockSteps.every(s=>s.advance>=512));
    for(const v of mix.dispatch){
      assert.equal(v.offset,0);
      assert(Math.abs(v.leadFrames)<=128);
      assert(Math.abs(v.durationErrorFrames)<=1);
    }
    assert(mix.replay.overlap>0 && mix.replay.peak<1e-6);
  }
});

test('coverage histograms retain every failed pixel and compare the clipped peak on identical reference pixels',()=>{
  const surfaces=report('surfaces'), replay=report('replay-delta');
  assert.equal(surfaces.fidelity,sha(bytes('pass19/fidelity')));
  assert.equal(surfaces.priorReport,sha(bytes('pass18/surfaces')));
  assert.equal(replay.baseline,sha(bytes('pass18/fidelity')));
  assert.equal(replay.fidelity,surfaces.fidelity);
  assert.equal(surfaces.tolerance,2);
  for(const browser of ['chrome','edge']){
    for(const asset of ['official-inventory-demo-v2','official-eight-planets-grid','official-game-menu-ad-police-files','official-text-fit']){
      const match=row=>row.browser===browser && row.asset===asset;
      const {previousPeak,peak,pixels,histogram}=surfaces.metrics.find(match);
      const counts=replay.rows.find(match);
      assert.equal(pixels,counts.currentPixels);
      assert.equal(Object.values(histogram).reduce((n,v)=>n+v,0),pixels);
      assert(Object.keys(histogram).every(d=>Number(d)>surfaces.tolerance));
      assert.equal(Math.max(0,...Object.keys(histogram).map(Number)),peak?.delta??0);
      if(asset==='official-eight-planets-grid'){
        assert(previousPeak.sameReferencePixel && previousPeak.delta<=surfaces.tolerance);
        assert((peak?.delta??0)<previousPeak.previousDelta);
      }
      if(asset!=='official-text-fit')
        assert(counts.currentPixelsSameReference<counts.previousPixelsSameReference);
      else assert((peak?.delta??0)<=previousPeak.previousDelta);
    }
  }
});
