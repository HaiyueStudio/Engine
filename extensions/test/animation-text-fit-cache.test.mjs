import test from 'node:test';
import assert from 'node:assert/strict';
import {AnimationTextRasterizer} from '../dist-test/animation/AnimationTextRasterizer.js';

test('cached fitted wraps keep line heights and color live and invalidate for tracking and text changes', async () => {
  const previous = {document:globalThis.document,createImageBitmap:globalThis.createImageBitmap};
  const paints=[];
  let calls=0;
  const context={
    setTransform(){},clearRect(){},save(){},restore(){},
    measureText(text){ calls++; return {width:text.length*6,fontBoundingBoxAscent:8,fontBoundingBoxDescent:2}; },
    fillText(text,x,y){ paints.push([text,x,y,this.fillStyle]); },
  };
  globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>context})};
  globalThis.createImageBitmap=async ({width,height})=>({width,height,close(){}});
  const track=(values)=>({times:[0,1,2],values,valueSize:1,interpolation:'linear'});
  const component={type:'text2d',text:'ABCD\nEFGH',size:[32,110],fontSize:12,
    color:[1,1,1,1],wrap:'word',fit:'font-size',styleRuns:[
      {start:0,end:9,lineHeightTrack:track([12,22,22]),trackingTrack:track([0,0,4])}]};
  let rasterizer;
  try {
    rasterizer=new AnimationTextRasterizer(component,{outlineCoverage:true});
    await rasterizer.whenReady();
    const first=paints.splice(0), cold=calls;
    assert.equal(first.length,2);
    calls=0;
    rasterizer.setTime(1);
    await rasterizer.whenReady();
    const second=paints.splice(0);
    assert(calls<cold);
    assert.equal(second.length,2);
    assert(second[1][2]-second[0][2]>first[1][2]-first[0][2]);
    rasterizer.setStateDocument({'run.0.color':[1,0,0,1]});
    await rasterizer.whenReady();
    assert.notEqual(paints.splice(0)[0][3],first[0][3]);
    rasterizer.setTime(2);
    await rasterizer.whenReady();
    assert(paints.splice(0).length>2);
    rasterizer.setStateDocument({'run.0.value':'X'});
    await rasterizer.whenReady();
    assert.deepEqual(paints.map(p=>p[0]),['X']);
  } finally {
    rasterizer?.destroy();
    for(const [key,value] of Object.entries(previous)) {
      if(value===undefined) delete globalThis[key];
      else globalThis[key]=value;
    }
  }
});
test('deferred outlines paint only the latest document when read', async () => {
  const previous = {document:globalThis.document,createImageBitmap:globalThis.createImageBitmap};
  const paints=[];
  let calls=0;
  const context={
    setTransform(){},clearRect(){},save(){},restore(){},
    measureText(text){ calls++; return {width:text.length*6,fontBoundingBoxAscent:8,fontBoundingBoxDescent:2}; },
    fillText(text,x,y){ paints.push([text,x,y,this.fillStyle]); },
  };
  globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>context})};
  globalThis.createImageBitmap=async ({width,height})=>({width,height,close(){}});
  const component={type:'text2d',text:'A',size:[32,30],fontSize:12,color:[1,1,1,1],
    styleRuns:[{start:0,end:1}]};
  let rasterizer;
  try {
    rasterizer=new AnimationTextRasterizer(component,{outlineCoverage:true,deferOutline:true});
    rasterizer.setStateDocument({'run.0.value':'X'});
    rasterizer.setStateDocument({'run.0.value':'Y'});
    assert.equal(paints.length,0);
    await rasterizer.whenReady();
    const snapshot=rasterizer.acquireTextureSnapshot();
    snapshot.release();
    assert.deepEqual(paints.map(p=>p[0]),['Y']);
  } finally {
    rasterizer?.destroy();
    for(const [key,value] of Object.entries(previous)) {
      if(value===undefined) delete globalThis[key];
      else globalThis[key]=value;
    }
  }
});
