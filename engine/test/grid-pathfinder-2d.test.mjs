import test from 'node:test';
import assert from 'node:assert/strict';
import { GridPathfinder2D } from '../dist/navigation.js';

test('live weighted cells avoid mud and re-open a direct route on the same searcher', () => {
  const cells = [1,1,1,1,1, 1,9,0,1,1, 1,1,1,1,1];
  const grid = new GridPathfinder2D(5,3,(x,y)=>cells[y*5+x]);
  const query = () => grid.findPath([0,1],[4,1]);
  const detour = query();
  assert.equal(detour.length,7);
  assert.deepEqual(query(),detour);
  for (const [x,y] of detour) assert.equal(cells[y*5+x],1);
  cells[6] = cells[7] = 1;
  assert.deepEqual(query(),[[0,1],[1,1],[2,1],[3,1],[4,1]]);
});
test('eight-way movement never cuts blocked corners', () => {
  let blocked = new Set(['0,1','1,0']);
  const grid = new GridPathfinder2D(2,2,(x,y)=>blocked.has([x,y].join(',')) ? Infinity : 1);
  const find = () => grid.findPath([0,0],[1,1],8);
  assert.deepEqual(find(),[]);
  blocked.delete('1,0'); assert.deepEqual(find(),[[0,0],[1,0],[1,1]]);
  blocked.clear(); assert.deepEqual(find(),[[0,0],[1,1]]);
  assert.deepEqual(grid.findPath([1,1],[1,1]),[[1,1]]);
  assert.deepEqual(grid.findPath([-1,0],[0,0]),[]);
  assert.throws(()=>grid.findPath([.5,1],[0,0]));
  assert.throws(()=>new GridPathfinder2D(0,1));
  assert.throws(()=>new GridPathfinder2D(2,2,()=>NaN).findPath([0,0],[1,1]));
});
