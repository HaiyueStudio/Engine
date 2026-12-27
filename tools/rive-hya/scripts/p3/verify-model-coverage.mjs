// Default selection only. Keep this scan separate from rendering and explicit
// artboard / state-machine selections made by the pixel replay.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {writeFileSync} from 'node:fs';
import {fixtureBlobs,sourceDigest} from '../capability-scan.mjs';
import {convert} from '../conversion.mjs';
import {RIVE_READER_REGISTRY} from '../../dist/import/index.js';

const repo=resolve(process.argv[2]??'../../../.tmp-rive-runtime-g10');
const commit=RIVE_READER_REGISTRY.publicCommit;
const groups={
  missingBinding:'Binding ', unselectedBinding:'Inactive binding ',
  inactiveEvent:'Inactive event input ', inactiveAction:'Inactive event action ', numericText:'Inactive numeric formula ',
  missingEntry:'Layer has no executable entry state',
  incompleteMachine:'Nested machine playback', inactiveMachine:'Inactive state machine',
  unselectedMachine:'State machine outside selected', cyclicReference:'Cyclic nested artboard'
};
const totals=Object.fromEntries(Object.keys(groups).map(key=>[key,{files:0,diagnostics:0}]));
const report={commit,sourceDigest:sourceDigest(),files:0,compositions:0,clean:0,errors:{},totals};
const targets=new Map();
for(const {bytes,entry} of fixtureBlobs(repo,commit,'')){
  ++report.files;
  try {
    const out=await convert(bytes,{},'NOASSERTION','2.57.1','candidate');
    for(const row of out.report.diagnostics) if(row.message.startsWith(groups.missingBinding)) {
      const owner=/ to (\w+) /.exec(row.message)?.[1]??'unknown';
      const key=owner+' #'+row.source.propertyKey;
      targets.set(key,(targets.get(key)??0)+1);
    }
    if(out.manifest.composition) ++report.compositions;
    if(out.manifest.composition && !out.report.diagnostics.length) ++report.clean;
    for(const [key,prefix] of Object.entries(groups)){
      const count=out.report.diagnostics.filter(row=>row.message.startsWith(prefix)).length;
      if(count) {++totals[key].files;totals[key].diagnostics+=count;}
    }
  } catch(error) {
    if(!['E_RIVE_UNKNOWN_OBJECT','E_RIVE_UNKNOWN_PROPERTY','E_RIVE_TOC_INVALID','E_RIVE_ASSET_LICENSE'].includes(error.code)) { console.error(entry.file); throw error; }
    report.errors[error.code]=(report.errors[error.code]??0)+1;
  }
}
assert.equal(report.files,644);
assert.equal(report.compositions,614);
assert.equal(report.totals.cyclicReference.diagnostics,2);
assert.equal(sourceDigest(),report.sourceDigest);
report.missingTargets=Object.fromEntries([...targets].sort(([a,x],[b,y])=>y-x||(a<b?-1:a>b?1:0)));
assert.equal([...targets.values()].reduce((a,b)=>a+b,0),totals.missingBinding.diagnostics);
console.log(report);
writeFileSync('test/evidence/model-coverage.json',JSON.stringify(report,null,2)+'\n');
