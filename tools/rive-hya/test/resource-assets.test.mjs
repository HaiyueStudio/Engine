import assert from 'node:assert/strict';
import test from 'node:test';
import {decodeRiveManifest,decodeRiveWgsl} from '../consumer/rive-assets.mjs';
import {wgslContainer} from './fixtures/resource-shader.mjs';

test('manifest resolves names and paths and skips unknown sections without aliasing ids',()=>{
  const result=decodeRiveManifest(Uint8Array.from([128,2,2,255,255,0,6,1,9,3,109,97,112,
    1,5,1,8,2,9,7,2,4,1,1,5,42]));
  assert.equal(result.names.get(9),'map');
  assert.deepEqual(result.paths.get(8),[9,7]);
  assert.deepEqual(result.watermark,{enabled:true,artboard:5});
  for(const data of [[0,4,1,1,5,65],[1,3,1,0,4],[0,2,0,1],[2,2,1,1]])
    assert.throws(()=>decodeRiveManifest(Uint8Array.from(data)));
});
test('WGSL loader follows the signed envelope, offset table, stage names and sampler reflection',()=>{
  const raw=wgslContainer(),decoded=decodeRiveWgsl(raw);
  assert.deepEqual(decoded.entries.map(e=>[e.stage,e.logical,e.physical]),[['vertex','vertexMain','vertexMain'],['fragment','shade','shade']]);
  assert.deepEqual(decoded.pairs,[{textureGroup:0,textureBinding:0,samplerGroup:0,samplerBinding:1}]);
  assert.deepEqual(decodeRiveWgsl(Uint8Array.from([128,...new Uint8Array(64),...raw.slice(1)])),decoded);
  for(const length of [0,8,14,22,raw.length-1]) assert.throws(()=>decodeRiveWgsl(raw.slice(0,length)));
  const other=raw.slice();other[9]=1;assert.throws(()=>decodeRiveWgsl(other),/no WGSL/);
});
