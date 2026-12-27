// Reduce the actual playback archives, never a second conversion with
// possibly different options. Partial retries cannot stand in for a full run.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {sourceDigest} from '../capability-scan.mjs';
import {sha256} from '../conversion.mjs';
import {scriptDelivery} from '../../editor-kit/script-policy.mjs';
import {RIVE_READER_REGISTRY} from '../../dist/import/index.js';

const [path,output='test/evidence/phase-coverage.json']=process.argv.slice(2);
const raw=readFileSync(path), report=JSON.parse(raw);
assert.equal(report.scope,'full');
assert.equal(report.unchanged,true);
assert.equal(report.commit,RIVE_READER_REGISTRY.publicCommit);
assert.equal(report.sourceDigest,sourceDigest());
assert.deepEqual(report.frames,[0,1/60]);
assert.deepEqual(report.viewport,[128,128]);
assert.equal(report.dpr,1);
const all=[...report.cases,...report.rejected];
assert.equal(all.length,644);
assert.equal(new Set(all.map(r=>r.file)).size,all.length);
assert.equal(report.failed,0);
assert.equal(report.passed,report.cases.length);
assert(report.passed>=614);
const groups={
  missingBinding:'Binding ',unselectedBinding:'Inactive binding ',
  inactiveEvent:'Inactive event input ',inactiveAction:'Inactive event action ',numericText:'Inactive numeric formula ',
  missingEntry:'Layer has no executable entry state',incompleteMachine:'Nested machine playback',
  inactiveMachine:'Inactive state machine',unselectedMachine:'State machine outside selected',cyclicReference:'Cyclic nested artboard',
};
const totals=Object.fromEntries(Object.keys(groups).map(key=>[key,{files:0,diagnostics:0}]));
const errors={},targets=new Map(),reasons=new Map(),remaining=[];
const increment=(map,key)=>map.set(key,(map.get(key)??0)+1);
const ranked=map=>Object.fromEntries([...map].sort(([a,x],[b,y])=>y-x||(a<b?-1:a>b?1:0)));
let clean=0;
for(const row of report.rejected) errors[row.code]=(errors[row.code]??0)+1;
for(const [i,row] of report.cases.entries()){
  assert.equal(row.directory,'a'+i);
  assert(row.passed && !row.error && row.frames===2 && !row.errors.length && row.cacheEntries===0 && row.leases===0,row.file);
  const {diagnostics}=JSON.parse(readFileSync(join(dirname(path),row.directory,'report/conversion-evidence.json')));
  assert.equal(row.diagnostics,diagnostics.length);
  if(!diagnostics.length) clean++;
  for(const [key,prefix] of Object.entries(groups)){
    const subset=diagnostics.filter(d=>d.message.startsWith(prefix));
    if(subset.length){totals[key].files++;totals[key].diagnostics+=subset.length;}
    if(key==='missingBinding'){
      assert.equal(subset.length,row.bindings);
      for(const d of subset) increment(targets,(/ to (\w+) /.exec(d.message)?.[1]??'unknown')+' #'+d.source.propertyKey);
    }
    if(key==='incompleteMachine'){
      assert.equal(subset.length,row.nested);
      for(const d of subset) increment(reasons,d.message.split(': ').at(-1));
    }
  }
  if(row.bindings || row.nested) remaining.push({file:row.file,bindings:row.bindings,nested:row.nested});
}
const {commit,sourceDigest:digest,player,frames,viewport,dpr,passed}=report;
const summary={commit,sourceDigest:digest,player,report:sha256(raw),files:all.length,compositions:report.cases.length,
  ...(report.kitSha256 && {kitSha256:report.kitSha256}),
  frames,viewport,dpr,passed,clean,errors,totals,missingTargets:ranked(targets),nestedReasons:ranked(reasons),remaining};
writeFileSync(output,JSON.stringify(summary,null,2)+'\n');
if (report.cases.every(row=>Array.isArray(row.scripts))) {
  const files={},types={},cases=[];
  for(const row of report.cases){
    const {coverage,lowered,unresolved,partial}=scriptDelivery(row.scripts);
    files[coverage]=(files[coverage]??0)+1;
    if(coverage==='none')continue;
    const byType={};
    for(const record of row.scripts){
      const {type,status}=record;
      if(status==='asset') continue;
      for(const table of [types,byType]){
        const pair=table[type]??={lowered:0,unresolved:0};
        pair[status]++;
      }
    }
    cases.push({file:row.file,input:row.input,coverage,lowered,unresolved,partial,byType});
  }
  const scripts={commit,sourceDigest:digest,player,report:summary.report,
    policy:sha256(readFileSync(new URL('../../editor-kit/script-policy.mjs',import.meta.url))),
    scope:'source-file',fidelity:'unverified',files,types,cases};
  writeFileSync(join(dirname(output),report.kitSha256?'workspace-script-coverage.json':'script-coverage.json'),JSON.stringify(scripts,null,2)+'\n');
  console.log({files,types});
}
console.log({passed,clean,errors,totals,affected:remaining.length});
