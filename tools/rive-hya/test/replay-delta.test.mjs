import test from 'node:test';
import assert from 'node:assert/strict';
import {compareReplay} from '../scripts/p4/replay-delta.mjs';

const sample = (reference,counts) => {
  const list=hashes=>hashes.map((sha256,index)=>({replay:index,step:'0',width:80,height:40,sha256}));
  const frames={official:list(reference),sdk:list(['s1','s2'])};
  const differences=frames.official.flatMap((f,i)=>counts[i]?[{...f,count:counts[i]}]:[]);
  return {frames,differences};
};

test('a change in reference pixels cannot earn credit for a rendering improvement',()=>{
  const old=sample(['r1','r2'],[20,500]),now=sample(['r1','r1'],[20,20]);
  assert.deepEqual(compareReplay(old,now),{
    compared:2,sameReference:1,sameSDK:2,previousPixels:520,currentPixels:40,
    previousPixelsSameReference:20,currentPixelsSameReference:20,
  });
  now.frames.official[1].replay=0;
  assert.throws(()=>compareReplay(old,now),/duplicate/);
});

test('comparison pairs by clock and physical dimensions and includes fully fixed frames',()=>{
  const old=sample(['r1','r2'],[20,2]),now=sample(['r1','r2'],[0,2]);
  now.frames.sdk.reverse();
  now.frames.sdk[1].sha256='fixed';
  const result=compareReplay(old,now);
  assert.equal(result.sameSDK,1);
  assert.equal(result.currentPixelsSameReference,2);
  now.frames.sdk[0].width++;
  assert.throws(()=>compareReplay(old,now),/unaligned/);
});
