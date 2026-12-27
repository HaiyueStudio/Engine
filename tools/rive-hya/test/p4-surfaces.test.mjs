import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { sha } from '../scripts/p4/identity.mjs';
import { inspectSurfaces } from '../scripts/p4/surfaces.mjs';
import { compareRiveRgba } from '../scripts/oracle/rive-oracle-channel-contract.mjs';

const asset={id:'example',steps:[{id:'0',viewport:[128,128],dpr:1}],replays:1};
function capture(a,b) {
  const frame=bytes=>({replay:0,step:'0',dpr:1,width:128,height:128,sha256:sha(bytes)});
  return {id:asset.id,frames:{official:[frame(a)],sdk:[frame(b)]},errors:[],
    surfaces:{[sha(a)]:gzipSync(a).toString('base64'),[sha(b)]:gzipSync(b).toString('base64')}};
}
test('full-resolution comparison detects a one-pixel difference outside the 64x64 sample',()=>{
  const a=Buffer.alloc(128*128*4,255),b=Buffer.from(a); b[0]=0;
  const evidence=capture(a,b);
  const result=inspectSurfaces(evidence,asset,compareRiveRgba);
  assert.equal(result.compared,1);assert.equal(result.passed,0);
  assert.equal(result.firstDifference.changedPixelRatio,1/(128*128));
  assert.equal(inspectSurfaces(capture(a,a),asset,compareRiveRgba).passed,1);
  evidence.surfaces[sha(a)]=evidence.surfaces[sha(b)];
  assert.throws(()=>inspectSurfaces(evidence,asset,compareRiveRgba));
});
test('absent surface, duplicate clock and wrong DPR cannot become a paired frame',()=>{
  const a=Buffer.alloc(128*128*4,255), value=capture(a,a);
  value.frames.sdk=[];
  assert.equal(inspectSurfaces(value,asset,compareRiveRgba).compared,0);
  value.frames.official.push(value.frames.official[0]);
  assert.throws(()=>inspectSurfaces(value,asset,compareRiveRgba),/Duplicate clock/);
  value.frames.official.pop(); value.frames.official[0].dpr=2;
  assert.throws(()=>inspectSurfaces(value,asset,compareRiveRgba));
});
