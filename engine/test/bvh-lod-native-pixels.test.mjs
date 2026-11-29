import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeBvhLodDistanceOrder} from './bvh-lod-native-pixels.mjs';
test('distance order checks current levels independently of array order and prior-level oracle',()=>{
  const rows=[{name:'far',distance:50,level:2},{name:'middle',distance:30,level:1},{name:'near',distance:10,level:0}];
  assert.equal(analyzeBvhLodDistanceOrder(rows).inversionPairs,0);
  assert.equal(rows[0].name,'far','the validator does not mutate the captured rows');
});
test('distance order detects the reported low-detail hole even when the history oracle accepts both objects',()=>{
  const rows=[{name:'hole',distance:29.99209963201836,level:2,expected:2},{name:'farther medium',distance:37.67117727296521,level:1,expected:1}];
  const result=analyzeBvhLodDistanceOrder(rows);assert.equal(result.inversionPairs,1);assert(result.maxDistanceGap>7.6);assert.equal(result.example.near.name,'hole');
});
