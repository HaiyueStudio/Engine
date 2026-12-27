import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AnimationVectorCoverage} from '../dist-test/animation/AnimationVectorCoverage.js';
import {paintOutlineCoverage} from '../dist-test/animation/AnimationOutlineCoverage.js';

test('the first projected pose creates one mask, even when initially collapsed', () => {
  const mask = new AnimationVectorCoverage('MLLLZ',[0,0,10,0,10,20,0,20],false,false,()=>{});
  const sizes = [], closed = [];
  // Substitute only the canvas operation. Exercise the real grid and bitmap lifetime.
  mask.rasterize = (width,height) => {
    sizes.push([width,height]);
    return {width,height,close(){closed.push([width,height]);}};
  };
  assert.deepEqual(sizes,[]);
  mask.setOutputDensity(0,0);
  const first = mask.acquireTextureSnapshot();
  mask.setOutputDensity(0,0);
  mask.setOutputDensity(2,3);
  mask.setOutputDensity(2,3);
  assert.deepEqual(sizes,[[12,22],[22,62]]);
  assert.equal(mask.textureVersion,2);
  assert.deepEqual(closed,[]);
  first.release();
  mask.destroy();
  assert.deepEqual(closed,sizes);
});

test('a collapsed edge between two round corners retains the upper miter', () => {
  const painter = {
    createImageData: (width,height) => ({width,data:new Uint8ClampedArray(width*height*4)}),
    putImageData(image){this.image=image;},
  };
  let alpha;
  const scale = Math.fround(2.34);
  const ctx = {
    canvas:{width:96,height:96,ownerDocument:{createElement:()=>({getContext:()=>painter})}},
    getTransform:()=>({a:scale,b:0,c:0,d:scale,e:0,f:0}),
    save(){},restore(){},resetTransform(){},
    drawImage(_,left,top){
      const {width,data}=painter.image;
      alpha=(x,y)=>data[4*((y-top)*width+x-left)+3];
    },
  };
  const x=20.8/scale,y=27.75/scale,r=7.5,k=r*0.5522847498307936;
  paintOutlineCoverage(ctx,[
    {type:'M',x:x-r,y:y-r},
    {type:'C',x1:x-r+k,y1:y-r,x2:x,y2:y-k,x,y},
    {type:'L',x,y},
    {type:'C',x1:x,y1:y+k,x2:x-r+k,y2:y+r,x:x-r,y:y+r},
    {type:'Z'}
  ],[1,0,1,1],false,1);
  assert.ok(Math.abs(alpha(21,27)-247)<=2);
  assert.ok(Math.abs(alpha(21,28)-192)<=2);
});
