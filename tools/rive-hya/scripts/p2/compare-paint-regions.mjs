import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {classifyRgba} from './fidelity.mjs';
import {compareRiveRgba} from '../oracle/rive-oracle-channel-contract.mjs';

async function read(path) {
  const bytes=await readFile(path);
  const report=JSON.parse(bytes);
  const assets=report.cases.filter(c=>c.scenarioSha256);
  assert.ok(assets.length,'Missing official traces');
  const rows=assets.map(c=>{
    const frames=[];
    const reference=createHash('sha256');
    assert.ok(c.fidelity.resourcesClean && c.fidelity.compared===c.fidelity.expected,c.id);
    const cursors=new Map();
    for(const {step,replay} of c.fidelity.frames) {
      const index=cursors.get(replay)??0;
      cursors.set(replay,index+1);
      const at=channel=>c.observations[channel][replay].observations[index];
      const left=at('official'),right=at('sdk');
      assert.equal(left.id,step);
      assert.equal(right.id,step);
      assert.deepEqual(left.surface,right.surface);
      reference.update(JSON.stringify([step,replay,left.surface,left.applied,left.pointers,left.image.rgba]));
      const a=Buffer.from(left.image.rgba,'base64'),b=Buffer.from(right.image.rgba,'base64');
      const {matches,changedPixelRatio,ssim,maxChannelDelta}=compareRiveRgba(a,b);
      const regions=classifyRgba(a,b,64,64);
      assert.equal(regions.edgePixels+regions.interiorPixels,changedPixelRatio*4096);
      // Diagnostic sum includes even sub-threshold errors. Only compareRiveRgba decides matches.
      const absoluteRgbaError = a.reduce((sum,byte,i)=>sum+Math.abs(byte-b[i]),0);
      // Region maxima exclude in-tolerance pixels. Preserve the actual peak even on passing frames.
      frames.push({step,replay,matches,...regions,absoluteRgbaError,ssim,maxDelta:Math.round(maxChannelDelta*255)});
    }
    assert.equal(frames.length,c.fidelity.expected);
    const sum=k=>frames.reduce((a,f)=>a+Number(f[k]),0);
    const edges=sum('edgePixels'),interior=sum('interiorPixels');
    return {id:c.id,source:c.inputSha256,scenario:c.scenarioSha256,reference:reference.digest('hex'),
      otherDifferences:Object.keys(c.channels).filter(k=>k!=='pixels' && c.channels[k].status==='different'),
      frames:frames.length,passed:sum('matches'),edges,interior,absoluteRgbaError:sum('absoluteRgbaError'),
      changedRatio:(edges+interior)/(4096*frames.length),
      ...(c.id === detailId && {steps:frames.map(f=>({step:f.step,replay:f.replay,edges:f.edgePixels,interior:f.interiorPixels,
        matches:f.matches,ssim:f.ssim,maxDelta:f.maxDelta,absoluteRgbaError:f.absoluteRgbaError}))}),
      maxInterior:Math.max(...frames.map(f=>f.interiorMax)),maxEdge:Math.max(...frames.map(f=>f.edgeMax))};
  });
  const probes=report.cases.filter(c=>c.fullPixels?.length).map(c=>({id:c.id,frames:c.fullPixels.length,
    passed:c.fullPixels.filter(f=>f.matches).length}));
  return {sha256:createHash('sha256').update(bytes).digest('hex'),runtime:report.runtime,player:report.playerPreview.sha256,rows,probes};
}
const [baseline,current,detailId]=process.argv.slice(2);
if(!current)throw Error('Expected two raw --p2 --preview reports');
const a=await read(baseline),b=await read(current);
if (detailId) assert.ok(b.rows.some(r=>r.id===detailId),'Requested official trace is absent');
assert.deepEqual(a.runtime,b.runtime,'Rive runtime changed');
const identity=report=>report.rows.map(({id,source,scenario,reference,frames})=>({id,source,scenario,reference,frames}));
assert.deepEqual(identity(a),identity(b),'Inputs, viewports, frame sequence or official pixels changed');
assert.deepEqual(a.probes.map(({id,frames})=>[id,frames]),b.probes.map(({id,frames})=>[id,frames]));
console.log(JSON.stringify({baseline:a.sha256,current:b.sha256,runtime:b.runtime,player:b.player,probes:b.probes,
  samples:b.rows.map((row,i)=>({...row,previousRatio:a.rows[i].changedRatio,previousAbsoluteRgbaError:a.rows[i].absoluteRgbaError,
    ...(row.steps && {steps:row.steps.map((step,j)=>({...step,
      previousEdges:a.rows[i].steps[j].edges,previousInterior:a.rows[i].steps[j].interior,
      previousMaxDelta:a.rows[i].steps[j].maxDelta,previousAbsoluteRgbaError:a.rows[i].steps[j].absoluteRgbaError}))})}))},null,2));
if(b.rows.some(r=>r.passed!==r.frames)||b.probes.some(p=>p.passed!==p.frames))process.exitCode=1;
