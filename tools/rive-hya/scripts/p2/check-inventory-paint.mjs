import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {basename} from 'node:path';

const names=['scalar-slot-size','inventory-mounted','inventory-storage','inventory-slot-states'];
const args=process.argv.slice(2);
const strokeSpaces=args[0]==='--stroke-spaces';
const transitions=strokeSpaces || args[0]==='--transitions';
const [output,...inputs]=transitions?args.slice(1):args;
assert.equal(inputs.length,names.length,'Supply an output JSON and the four reports in the order '+names.join(', '));
const cases=[];
for (const [i,input] of inputs.entries()) {
  const bytes=await readFile(input);
  const report=JSON.parse(bytes), [row]=report.cases, name=names[i];
  assert.equal(report.cases.length,1);
  assert.equal(row.id,'official-inventory-demo-v2');
  const {official,sdk}=row.observations;
  const steps=['edit-0','drop','filter-tools','swap-back'];
  assert.ok(official[0].observations.some(f=>f.id===steps[i]),'Wrong report for '+name);
  assert.deepEqual(row.hashes[0],row.hashes[1],'Nondeterministic conversion');
  assert.equal(sdk.length,2);
  assert.equal(official.length,2);
  assert.equal(row.fidelity.compared,[44,44,48,46][i]);
  assert.equal(row.fidelity.compared,row.fidelity.expected);
  assert.equal(row.fidelity.frames.length,row.fidelity.expected);
  assert.equal(row.fidelity.frames.filter(frame=>frame.matches).length,row.fidelity.passed);
  assert.equal(report.runtime.version,'2.40.0');
  assert.ok(report.runtime.frozenM07Reference);
  for (const frame of row.fidelity.frames) {
    assert.ok(Number.isFinite(frame.maxChannelDelta));
    if (frame.matches) assert.ok(frame.maxChannelDelta<=2/255,'Matching frame exceeds the original pixel threshold');
  }
  const indicator=[],hoverOrder=[],warningRegions=[],changedSamples=[];
  for (const [index,run] of sdk.entries()) {
    const reference=official[index].observations;
    assert.equal(run.observations.length,reference.length);
    const warm=frames=>Buffer.from(frames.find(f=>f.id==='warm-11').image.rgba,'base64');
    const before=transitions && name==='inventory-slot-states' ? [warm(reference),warm(run.observations)] : null;
    for (const [j,frame] of run.observations.entries()) {
      assert.equal(frame.id,reference[j].id);
      assert.deepEqual(frame.scalarRows,reference[j].scalarRows);
      assert.deepEqual(frame.slots,reference[j].slots);
      assert.ok(Array.isArray(frame.scalarRows));
      if (transitions && name==='inventory-mounted' && frame.id==='drop') {
        const rim='slot-small-0-hover-paint::object:00022953',marker='slot-small-0-hover-paint::object:00022959';
        const order=reference[j].nestedOrder;
        assert.ok(order.reference.includes(rim) && order.sdk.includes(rim),'Missing occupied-slot rim');
        assert.ok(!order.reference.includes(marker) && !order.sdk.includes(marker),'Occupied slot still paints its empty marker');
      }
      if (before && !frame.id.startsWith('warm-')) {
        const now=[reference[j],frame].map(f=>Buffer.from(f.image.rgba,'base64'));
        let samples=0,maxDelta=0,outsideTolerance=0;
        for (let k=0;k<now[0].length;k+=4) {
          if (now.every((v,t)=>v.subarray(k,k+4).equals(before[t].subarray(k,k+4)))) continue;
          const delta=Math.max(...[0,1,2,3].map(c=>Math.abs(now[0][k+c]-now[1][k+c])));
          samples++;
          maxDelta=Math.max(maxDelta,delta);
          if (delta>2) outsideTolerance++;
        }
        changedSamples.push({replay:index,step:frame.id,samples,maxDelta,outsideTolerance});
      }
      if (transitions && name==='inventory-slot-states' &&
          ['hover-end','warning-end','swap','swap-back'].includes(frame.id)) {
        const ids=['object:00022344','object:00022341','object:00022342'];
        const authored=reference[j].collectionPaints.filter(p=>ids.includes(p.paint));
        const submitted=frame.collectionPaints.filter(p=>ids.includes(p.paint));
        assert.deepEqual(authored.map(p=>p.paint),ids,'Official hover paint stack at '+frame.id);
        assert.deepEqual(submitted.map(p=>p.paint),ids,'Submitted hover paint stack at '+frame.id);
        assert.ok(authored[0].matrix.every((n,k)=>Math.abs(n-submitted[0].matrix[k])<0.001),
          'Active row marker position differs at '+frame.id);
        hoverOrder.push({replay:index,step:frame.id,paints:ids,markerY:authored[0].matrix[5]});
      }
      if (transitions && ['inventory-mounted','inventory-storage','inventory-slot-states'].includes(name) &&
          ['drag-settled','small-during-drag','move-over-slot','swap'].includes(frame.id)) {
        const boxes=reference[j].collectionPaints.filter(p=>p.paint==='object:00022339').map(p=>{
          assert.equal(p.pathBox?.length,4);
          const [a,b,c,d,e,f]=p.matrix,[l,t,r,s]=p.pathBox;
          assert.ok(a>0 && d>0 && b===0 && c===0);
          return [a*l+e-1,d*t+f-1,a*r+e+1,d*s+f+1];
        });
        assert.equal(boxes.length,frame.id==='swap'?1:2);
        const [w,h]=reference[j].surface;
        const expected=Buffer.from(reference[j].image.rgba,'base64'),actual=Buffer.from(frame.image.rgba,'base64');
        assert.equal(expected.length,64*64*4);
        assert.equal(actual.length,expected.length);
        let samples=0,delta=0,outsideTolerance=0;
        for (let p=0;p<64*64;p++) {
          const x=Math.floor((p%64+0.5)*w/64)+0.5,y=Math.floor((Math.floor(p/64)+0.5)*h/64)+0.5;
          if (!boxes.some(([l,t,r,s])=>x>=l && x<=r && y>=t && y<=s)) continue;
          const error=Math.max(...[0,1,2,3].map(k=>Math.abs(expected[p*4+k]-actual[p*4+k])));
          samples++;
          delta=Math.max(delta,error);
          if (error>2) outsideTolerance++;
        }
        assert.ok(samples>0,'Empty warning region at '+frame.id);
        assert.equal(outsideTolerance,0,'Large equipment slot warning exceeds 2/255 at '+frame.id);
        warningRegions.push({replay:index,step:frame.id,samples,maxDelta:delta,outsideTolerance});
      }
    }
    const idle=run.observations[0];
    assert.ok(idle.nodeGeometry.some(n=>n.node.startsWith('slot-medical-0-')),'Missing medical slot trace');
    assert.ok(!idle.nodeGeometry.some(n=>n.node.startsWith('slot-medical-0-hover-paint::')),'Inactive stroke submitted');
    if (name==='inventory-storage') {
      const points=[];
      for (const step of ['loaded','large-after-drop','ammo']) {
        const frame=reference.find(f=>f.id===step);
        const sdkFrame=run.observations.find(f=>f.id===step);
        const owner='object:00021918';
        // The supplementary Canvas paint trace is captured on the first replay.
        // Both official WebGL2 runs must produce the same full surface.
        const traced=official[0].observations.find(f=>f.id===step);
        assert.match(traced.image.surfaceSha256,/^[a-f0-9]{64}$/);
        assert.equal(frame.image.surfaceSha256,traced.image.surfaceSha256);
        const expected=traced.collectionPaints.find(p=>p.object===owner)?.matrix;
        const actual=sdkFrame.nodeGeometry.find(p=>p.node.startsWith('slot-storage-0-loaded::') && p.node.endsWith(owner))?.matrix;
        assert.equal(expected?.length,6);
        assert.equal(actual?.length,6);
        assert.ok(expected.every((x,k)=>Math.abs(x-actual[k])<0.001),'Indicator transform differs at '+step);
        points.push({step,referenceX:expected[4],playerX:actual[4]});
      }
      assert.ok(points[1].referenceX>points[0].referenceX,'The signed asset must visibly resize the slot');
      if (!index) indicator.push(...points);
      else assert.deepEqual(indicator,points);
    }
  }
  assert.equal(row.channels.events.status,'matched-observations');
  if (transitions && name==='inventory-slot-states') {
    assert.equal(row.channels.geometryAndDrawOrder.status,'matched-observations');
    assert.equal(hoverOrder.length,8);
    assert.ok(hoverOrder[2].markerY>hoverOrder[0].markerY && hoverOrder[3].markerY===hoverOrder[0].markerY);
    if (strokeSpaces) assert.ok(changedSamples.length && changedSamples.every(s=>s.outsideTolerance===0),
      'A changed hover or warning pixel exceeds 2/255');
  }
  if (strokeSpaces) assert.equal(row.channels.geometryAndDrawOrder.status,'matched-observations');
  assert.equal(row.fidelity.resourcesClean,true);
  const worst=row.fidelity.frames.reduce((a,b)=>a.maxChannelDelta>=b.maxChannelDelta?a:b);
  const paint=row.channels.geometryAndDrawOrder;
  const unresolved=official[0].observations.find(f=>f.nestedOrder?.examples?.length);
  const different=official[0].observations.find(f=>f.nestedOrder?.relative?.first);
  const stepValues=Object.fromEntries(row.fidelity.frames.filter(f=>f.replay===0 && ['warm-0','warm-11','move-over-slot','loaded',
    'large-after-drop','warning-end','swap','settle'].includes(f.step)).map(f=>[f.step,Math.round(f.maxChannelDelta*255)]));
  cases.push({name,report:basename(input),reportSha256:createHash('sha256').update(bytes).digest('hex'),
    source:row.inputSha256,scenario:row.scenarioSha256,archive:row.hashes[0].archive,player:report.playerPreview.sha256,
    frames:row.fidelity.expected,matched:row.fidelity.passed,
    worstStep:worst.step,worstChannelDelta:Math.round(worst.maxChannelDelta*255),paintOrder:paint.status,
    stepChannelDeltas:stepValues,
    ...(hoverOrder.length && {hoverOrder,changedSinceWarmup:changedSamples}),
    ...(warningRegions.length && {largeSlotWarningRegions:warningRegions}),
    ...(unresolved && {firstUnresolved:{step:unresolved.id,counts:unresolved.nestedOrder.unknown,
      example:unresolved.nestedOrder.examples[0].template}}),
    ...(different && {firstRelativeMismatch:{step:different.id,...different.nestedOrder.relative.first}}),
    ...(paint.status!=='matched-observations' && {firstPaintIssue:paint}),
    idleStrokeAbsent:true,modelAndEventsMatched:true,resourcesClean:true,...(indicator.length && {indicator})});
}
assert.equal(new Set(cases.map(c=>c.source)).size,1);
assert.equal(new Set(cases.map(c=>c.archive)).size,1);
assert.equal(new Set(cases.map(c=>c.player)).size,1);
const status=cases.every(c=>c.frames===c.matched && c.paintOrder==='matched-observations')?'passed':'partial';
await writeFile(output,JSON.stringify({status,reference:'Rive WebGL2 2.40.0; Canvas for paint order',tolerance:'2/255',
  previous:strokeSpaces?'inventory-warning-and-hover.json':transitions?'inventory-position-and-paint.json':'inventory-mounted-bindings.json',cases},null,2)+'\n');
console.table(cases.map(({name,frames,matched,worstStep,worstChannelDelta,paintOrder})=>({name,frames,matched,worstStep,worstChannelDelta,paintOrder})));
if (strokeSpaces && status !== 'passed') process.exitCode = 1;
