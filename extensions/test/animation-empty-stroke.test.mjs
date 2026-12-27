import assert from 'node:assert/strict';
import test from 'node:test';
import {importAnimationSource} from './helpers/private-animation-source.mjs';

const {isFullyTransparent}=await importAnimationSource('animation/AnimationVisual2D.ts');

test('a feathered empty stroke can disappear and reappear without suppressing live effects',()=>{
  const geometry={positions:Float32Array.of(0,0,0,0,0,0)};
  const visual={color:[0,1,.5,0],effects:[{kind:'vector-feather'}],geometry};
  assert.equal(isFullyTransparent(visual),true);
  visual.color[3]=1;
  geometry.positions.set([0,0,8,0,8,1]);
  assert.equal(isFullyTransparent(visual),false);
  visual.color[3]=0;
  assert.equal(isFullyTransparent(visual),false);
  geometry.positions.fill(0);
  visual.effects=[{kind:'color-matrix'}];
  assert.equal(isFullyTransparent(visual),false);
  visual.effects=[{kind:'inner-feather'},{kind:'blur'}];
  assert.equal(isFullyTransparent(visual),true);
});
