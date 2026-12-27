import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {basename} from 'node:path';
import {createHash} from 'node:crypto';

async function readEvidence(path) {
  const bytes=await readFile(path);
  return {name:basename(path),sha256:createHash('sha256').update(bytes).digest('hex'),report:JSON.parse(bytes)};
}
const [events,audio]=await Promise.all(process.argv.slice(2,4).map(readEvidence));
const {report}=events,out=[];
assert.equal(report.cases.length,4);
assert.deepEqual(new Set(report.cases.map(c=>c.id)),new Set(['nested_event_test','target_event'].flatMap(
  file=>['','-child'].map(suffix=>'event-routing-'+file+suffix))));
for(const row of report.cases){
  const nested=row.id.includes('nested_event_test'),child=row.id.endsWith('-child');
  const count=nested?6:4,expected=nested?[1,4]:[1];
  // A child-only conversion retains the file-level diagnostic for its unselected parent machine.
  assert.deepEqual(row.warnings,child?[{path:nested?'$.objects[19]':'$.objects[12]',message:'State machine outside selected artboard hierarchy'}]:[]);
  const target='rive-event/'+(child?'':nested?'object:00000005::':'object:00000006::')+(nested?'object:00000034':'object:00000021');
  assert.ok(row.fidelity.resourcesClean);
  assert.equal(row.fidelity.status,'passed');
  assert.equal(row.fullPixels.length,count*2);
  assert.ok(row.fullPixels.every(frame=>frame.matches),row.id+' full-surface pixel comparison');
  for(const channel of ['events','stateMachineState','dataValues'])
    assert.equal(row.channels[channel].status,'matched-observations',row.id+' '+channel);
  for(const side of ['official','sdk'])assert.equal(row.observations[side].length,2);
  for(let r=0;r<2;r++){
    const sdk=row.observations.sdk[r].observations,official=row.observations.official[r].observations;
    assert.equal(sdk.length,count);assert.equal(official.length,count);
    const frames=sdk.flatMap((frame,i)=>frame.scopedEvents.map(e=>{
      assert.equal(e.target,target);assert.equal(e.target,e.payload.target);
      assert.equal(e.payload.scope.includes('::'),!child);
      assert.equal(e.payload.name,nested?'NestedEvent':'');
      assert.deepEqual(e.payload.properties,{});
      return i;
    }));
    assert.deepEqual(frames,expected);
    assert.deepEqual(sdk.map(f=>f.events),official.map(f=>f.events));
    if(!nested) for(const tape of [sdk,official]) assert.deepEqual(tape.map(f=>f.model.bool),[false,false,true,true]);
  }
  out.push({id:row.id,source:row.inputSha256,replays:2,frames:2*count,eventStepsPerReplay:expected,
    instanceTarget:row.observations.sdk[0].observations[1].scopedEvents[0].target,
    eventAndStateParity:true,resourcesClean:true,conversionDiagnostics:row.warnings,
    fullSurface:{passed:row.fullPixels.filter(f=>f.matches).length,total:row.fullPixels.length,
      maxByteDelta:Math.round(255*Math.max(...row.fullPixels.map(f=>f.maxChannelDelta))),
      maxEdgePixels:Math.max(...row.fullPixels.map(f=>f.regions.edgePixels)),maxInteriorPixels:Math.max(...row.fullPixels.map(f=>f.regions.interiorPixels))}});
}
const a=audio.report;
for(const key of ['beforeKey','firstCrossing','nonzeroOutput','payload','secondLoop','pausedNoRetrigger','silentWhilePaused',
  'resumedTransport','resumedAtOffset','silentSeek','afterSeek','pointerCue','allVoicesReleased','silentAfterDispose','assetsReleased','clean'])
  assert.equal(a.checks[key],true,key);
assert.equal(report.playerPreview.sha256,a.player,'Both probes must use the same candidate player');
const summary={scope:'Candidate timeline events and browser Web Audio',reference:report.runtime.version,player:a.player,
  raw:[events,audio].map(({name,sha256})=>({name,sha256})),cases:out,
  audio:{source:a.source,archive:a.archive,backend:a.browserEvidence.product,device:a.browserEvidence.platform,
    checks:a.checks,pcmPeak:a.peak,starts:a.starts.length,releases:a.releases.length,diagnostics:a.diagnostics},
  pixelTolerance:'2/255 per channel across each full surface.'};
await writeFile(process.argv[4],JSON.stringify(summary,null,2)+'\n');
console.log(out.map(c=>[c.id,c.frames,c.fullSurface]));
