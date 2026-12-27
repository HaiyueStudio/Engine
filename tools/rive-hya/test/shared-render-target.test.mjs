import assert from 'node:assert/strict';
import test from 'node:test';
import {createSharedRenderTarget} from '../consumer/shared-render-target.mjs';

test('a presentation lease grows its real target and releases it once', () => {
  const allocations = [];
  let releases = 0;
  const target = {
    colorTexture:{width:1,height:1},
    resize(width,height) { allocations.push([width,height]); this.colorTexture={width,height}; },
    destroy() { releases++; },
  };
  const surface = createSharedRenderTarget(target, 3000);
  assert.deepEqual(surface.fit(799,601), {x:0,y:0,width:1024,height:768});
  surface.fit(400,1400);
  assert.deepEqual(surface.fit(799,601), {x:0,y:0,width:1024,height:1536});
  assert.deepEqual(surface.fit(2999,3000), {x:0,y:0,width:3000,height:3000});
  assert.throws(() => surface.fit(3001,1), RangeError);
  assert.throws(() => surface.fit(NaN,1), RangeError);
  assert.deepEqual(allocations, [[1024,768],[1024,1536],[3000,3000]]);
  surface.dispose();
  surface.dispose();
  assert.throws(() => surface.fit(1,1), /disposed/);
  assert.equal(releases,1);
});
