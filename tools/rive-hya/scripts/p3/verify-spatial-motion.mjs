// Verify raw, two-replay evidence against the exact RIV bytes and the built
// preview identity. Only a compact summary is tracked in the repository.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {sha256} from '../conversion.mjs';
import {sourceDigest} from '../capability-scan.mjs';
import {texturedMesh,slicedImage} from '../../test/fixtures/textured-mesh.mjs';
import {percentProbe,gridProbe} from '../../test/fixtures/flow-probe.mjs';
import {dualAxisMotion,spatialMotion,paintMotion} from '../../test/fixtures/spatial-motion.mjs';
import {timedChildInput} from '../../test/fixtures/scoped-machine.mjs';
import {animatedMasksFixture} from '../../test/fixtures/draw-rules.mjs';

const modes=[15,16,17,18,19,20,21,22,23,25,26,27,28];
const fingerprints={official:new Set(),sdk:new Set()};
const expected=new Map([
  ...modes.map(mode=>['paint-mix-'+mode,[paintMotion(mode),'move-',5]]),
  ['mesh-space-sliced',[slicedImage(),'move-',5]],
  ['mesh-space-cross-parent',[texturedMesh('cross-parent'),'move-',5]],
  ['percent-layout',[percentProbe(),'move-',5]],
  ['grid-layout',[gridProbe(),'move-',5]],
  ['dual-collision',[dualAxisMotion(true),'axis-',9]],
  ['dual-axis',[dualAxisMotion(),'axis-',9]],
  ['spatial-motion-distance',[spatialMotion(false),'move-',9]],
  ['spatial-motion-follow',[spatialMotion(true),'move-',9]],
  ['timed-child-bool',[timedChildInput(false),'tick-',10]],
  ['timed-child-number',[timedChildInput(true),'tick-',10]],
  ['animated-masks',[animatedMasksFixture(),'mask-',5]],
]);
const player=JSON.parse(readFileSync('test/evidence/model-routes.json')).preview;
const report={sourceDigest:sourceDigest(),player,cases:[]};
for(const path of process.argv.slice(2)){
  const bytes=readFileSync(path),capture=JSON.parse(bytes);
  assert.equal(capture.playerPreview.sha256,player);
  assert.equal(capture.runtime.version,'2.40.0');
  for(const file of ['rive.js','rive.wasm'])
    assert.equal(capture.runtime[file],sha256(readFileSync('scripts/p0/reference/node_modules/@rive-app/webgl2/'+file)));
  for(const row of capture.cases){
    assert(!row.error,row.error);
    assert(expected.has(row.id),row.id);
    const [source,prefix,n]=expected.get(row.id);expected.delete(row.id);
    assert.equal(row.inputSha256,sha256(source));
    assert.equal(row.hashes.length,2);
    assert.deepEqual(row.hashes[0],row.hashes[1]);
    assert.equal(row.fidelity.resourcesClean,true);
    assert.equal(row.fidelity.state,'matched-active-names');
    assert.equal(row.paintCoverage.status,'passed');
    const pairs=[0,1].flatMap(r=>Array.from({length:n},(_,i)=>[r,prefix+i]));
    for(const frames of [row.fullPixels,row.fidelity.frames]){
      assert.deepEqual(frames.map(f=>[f.replay,f.step]),pairs);
      assert(frames.every(f=>f.matches && f.maxChannelDelta>=0 && f.maxChannelDelta<=2/255),row.id);
    }
    assert(row.fullPixels.every(f=>!f.bothEmpty));
    for(const side of ['official','sdk']){
      assert.equal(row.observations[side].length,2);
      if(row.id==='grid-layout')for(const run of row.observations[side])
        assert.deepEqual(run.observations.map(o=>o.image.inkBounds[0]),[30,38,66,74,0]);
      if(row.id.startsWith('paint-mix-')){
        // A swapped Z order can hide the blended foreground. Reject identical centers.
        const center=row.observations[side].map(r=>r.observations[2].image.surfaceSha256);
        assert.equal(center[0],center[1]);
        fingerprints[side].add(center[0]);
      }
      for(const replay of row.observations[side])
        assert(new Set(replay.observations.map(o=>o.image.surfaceSha256)).size>1,row.id);
    }
    report.cases.push({id:row.id,source:row.inputSha256,raw:sha256(bytes),archive:row.hashes[0].archive,
      frames:pairs.length,maxDelta:Math.round(255*Math.max(...row.fullPixels.map(f=>f.maxChannelDelta)))});
  }
}
assert.equal(expected.size,0);
for(const digests of Object.values(fingerprints))assert.equal(digests.size,modes.length);
writeFileSync('test/evidence/spatial-motion.json',JSON.stringify(report,null,2)+'\n');
console.log('Verified',report.cases.length,'cases and',report.cases.reduce((n,c)=>n+c.frames,0),'frame pairs');
