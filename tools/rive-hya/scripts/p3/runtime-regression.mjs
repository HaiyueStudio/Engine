import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const hash = /^[0-9a-f]{64}$/;
const versions = ['2.40.0','2.57.1'];
const baseline=JSON.parse(readFileSync(new URL('../../test/evidence/runtime-drift/compare.json',import.meta.url)));

// Pin reference inputs, binary identities and the complete mutation schedule.
// A change in a reference implementation needs its own review and baseline.
export function checkRuntimeRegression(report) {
  for (const key of ['commit','viewport','dpr','tolerance']) assert.deepEqual(report[key],baseline[key],key);
  for (const key of ['sourceDigest','player','kit']) assert.match(report[key],hash);
  const names=Object.keys(baseline.inputs).sort();
  assert.deepEqual(Object.keys(report.inputs).sort(),names);
  assert.deepEqual(Object.keys(report.runs).sort(),versions);
  for (const version of versions) for (const name of names) {
    const row=report.runs[version].rows[name];
    assert(row && !row.error,version+' '+name+' '+(row?.error??'missing row'));
    assert.equal(row.frames?.length,baseline.runs[version].rows[name].frames.length,version+' '+name);
  }
  const result={};
  for (const version of versions) {
    const run=report.runs[version],ref=baseline.runs[version];
    assert.deepEqual(run.runtime,ref.runtime);
    assert.deepEqual(Object.keys(run.rows).sort(),names);
    const metrics=result[version]={frames:0,modelDifferences:0,poseDifferences:0,failedFrames:0,failedPixels:0,max:0};
    for (const name of names) {
      const row=run.rows[name],original=ref.rows[name].frames;
      assert.equal(report.inputs[name].input,baseline.inputs[name].input);
      for(const key of ['archive','composition'])assert.match(report.inputs[name][key],hash);
      for (const [i,f] of row.frames.entries()) {
        const at=version+' '+name+' #'+i;
        const other=report.runs['2.57.1'].rows[name].frames[i];
        for (const key of ['step','dt','input','riveValues','rivePose','rive'])
          assert.deepEqual(f[key],original[i][key],at+' reference '+key);
        for (const key of ['hya','hyaValues','hyaPose']) assert.deepEqual(f[key],other[key],at+' replay '+key);
        assert.match(f.hya,hash);
        assert.deepEqual(f.unavailable,[],at);
        assert.deepEqual(Object.keys(f.hyaValues).sort(),Object.keys(f.riveValues).sort(),at);
        const different=Object.keys(f.riveValues).filter(k=>{
          const a=f.riveValues[k],b=f.hyaValues[k];
          return typeof a==='number' ? !Number.isFinite(b)||Math.abs(a-b)>1e-5 : a!==b;
        });
        const early=version==='2.40.0' && name==='collapsed_nested_databind' && i<10;
        assert.deepEqual(different.sort(),early?['deepY','echo','neckY']:[],at);
        assert.deepEqual([...f.differentValues].sort(),different,at);
        const first=row.frames.findIndex(frame=>frame.hya===f.hya);
        assert.equal(f.hyaPose,first,at);
        assert.equal(f.hyaPose,f.rivePose,at);
        assert(Number.isInteger(f.failedPixels)&&f.failedPixels>=0&&f.failedPixels<=65536,at);
        assert(Number.isInteger(f.max)&&f.max>=0&&f.max<=255,at);
        assert.equal(f.failedPixels>0,f.max>report.tolerance,at);
        // Earlier WASM exposes a different active layout. Record its deltas
        // separately. Never treat its rendering as the current layout oracle.
        const legacy=version==='2.40.0' && f.rive!==other.rive;
        // These are non-regression budgets, not acceptance tolerances. The
        // count above always uses the original 2/255 pixel comparison.
        const budget=legacy && name==='solo_nested_layout_switch' && i===1 ? 49152 :
          legacy && name==='layout_solos' && i===7 ? 19025 :
          name==='layout_solos' && i===8 ? (legacy?44068:15) : 0;
        assert(f.failedPixels<=budget && (legacy || f.max<=(budget?3:2)),at+' pixel regression');
        metrics.frames++;
        metrics.modelDifferences+=Number(different.length!==0);
        metrics.poseDifferences+=Number(f.hyaPose!==f.rivePose);
        metrics.failedFrames+=Number(f.failedPixels!==0);
        metrics.failedPixels+=f.failedPixels;
        metrics.max=Math.max(metrics.max,f.max);
      }
    }
  }
  return result;
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(checkRuntimeRegression(JSON.parse(readFileSync(process.argv[2]))),null,2));
}
