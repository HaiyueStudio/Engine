import assert from 'node:assert/strict';
import test from 'node:test';
import {dualAxisMotion} from './fixtures/spatial-motion.mjs';
import {convert} from '../scripts/conversion.mjs';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../dist/convert/index.js';

test('translation between integer keyframes keeps joint coverage at fractional corners',async()=>{
  const input=dualAxisMotion();
  const selection={artboard:'Guide',animation:'Both',stateMachine:'Pose'};
  for(const runtime of ['2.40.0','2.57.1']){
    const out=await convert(input,selection,'NOASSERTION',runtime,'candidate');
    const files=decodeRiveHyaArchive(out.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
    const envelope=JSON.parse(new TextDecoder().decode(files.find(f=>f.path==='composition.json').bytes));
    const core=envelope.parts.find(p=>p.id==='core').document;
    const motion=core.tracks.find(t=>t.property==='position');
    assert(motion.values.every(Number.isInteger));
    const shape=core.nodes.find(n=>n.id===motion.node);
    assert.equal(shape.components[0].commands,'MLLLZ');
    assert.equal(shape.extensions.compositeCoverage,true);
    assert.equal(shape.extensions.outlineCoverage,true);
  }
});
