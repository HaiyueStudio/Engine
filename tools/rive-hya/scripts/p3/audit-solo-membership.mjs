// Scan parent IDs in the frozen component slot order, independent of artboard selection.
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {fixtureBlobs} from '../capability-scan.mjs';
import {sha256} from '../conversion.mjs';
import {RIVE_READER_REGISTRY,RIVE_IMPORT_HARD_LIMITS,RiveImportError,RIVE_OBJECTS} from '../../dist/import/index.js';
import {readFrozenRiv} from '../../dist/import/read-riv.js';
const [repo,out]=process.argv.slice(2);
const commit=RIVE_READER_REGISTRY.publicCommit;
const types=new Map(RIVE_OBJECTS.map(row=>[row.typeKey,row.lineage]));
const summary={commit,files:0,read:0,rejected:{},soloBoards:0,solos:0,nonMembers:{},samples:[]};
for(const {entry,bytes} of fixtureBlobs(repo,commit,'')) {
  summary.files++;
  let objects;
  try {objects=readFrozenRiv(bytes,RIVE_IMPORT_HARD_LIMITS,{inputSha256:sha256(bytes)}).objects;}
  catch(error){
    if(!(error instanceof RiveImportError))throw error;
    summary.rejected[error.code]=(summary.rejected[error.code]??0)+1;
    continue;
  }
  summary.read++;
  const boards=[];
  for(const obj of objects) {
    if(obj.source.name==='Artboard') boards.push([]);
    const lineage=types.get(obj.source.typeKey);
    assert(lineage,obj.source.name);
    if(boards.length && (lineage.includes('Component')||lineage.includes('KeyFrameInterpolator')))
      boards.at(-1).push(obj);
  }
  for(const [index,slots] of boards.entries()) {
    const solos=slots.filter(s=>s.source.name==='Solo');
    if(!solos.length)continue;
    summary.soloBoards++;
    summary.solos+=solos.length;
    for(const obj of slots) {
      const p=obj.properties.find(f=>f.source.name==='parentId');
      const id=p?.numberValue??p?.neutral?.value?.value;
      if(slots[id]?.source.name!=='Solo')continue;
      const lineage=types.get(obj.source.typeKey);
      const type=['LayerMask','Constraint','ClippingShape','FocusData','SemanticData'].find(t=>lineage.includes(t));
      if(!type)continue;
      summary.nonMembers[type]=(summary.nonMembers[type]??0)+1;
      summary.samples.push({file:entry.file,artboard:index,parent:id,child:obj.source.name});
    }
  }
}
assert.equal(summary.files,summary.read+Object.values(summary.rejected).reduce((a,b)=>a+b,0));
writeFileSync(out,JSON.stringify(summary,null,2)+'\n');
console.log({...summary,samples:summary.samples.slice(0,4)});
