import assert from 'node:assert/strict';
import test from 'node:test';
import {needsPaintBackdrop, paintCopyRect, planPaintBatches, readablePaintTarget} from '../dist-test/animation/AnimationPaintBackdrop.js';

const identity = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
const quad = {positions:new Float32Array([-.5,-.5,.5,-.5,.5,.5,-.5,.5]),indices:new Uint16Array([0,1,2,0,2,3]),version:0};
const paint = {geometry:quad, ditherPaint:true, effects:[], blendMode:'normal', compositeLayers:[]};

test('backdrop resolves only single-coverage normal paints with a free texture binding', () => {
  assert.equal(needsPaintBackdrop(paint),true);
  for (const change of [{effects:[{}]}, {blendMode:'add'}, {ditherPaint:false}, {compositeLayers:Array(8).fill({})}])
    assert.equal(needsPaintBackdrop({...paint,...change}),false);
  const rotated = {...paint,geometry:{...quad,positions:new Float32Array([0,-1,1,0,0,1,-1,0])},
    uvs:new Float32Array(8),textureAlphaMode:'premultiplied'};
  assert.equal(needsPaintBackdrop(rotated),true);
  assert.equal(needsPaintBackdrop({...rotated,geometry:{...rotated.geometry,indices:[0,1,2,0,2,1]}}),false);
});

test('paint copies respect viewport origin, scissor and the analytical edge fringe', () => {
  const texture = {width:100,height:100};
  const view = {viewport:{x:10,y:20,width:40,height:40},scissor:{x:15,y:26,width:30,height:19}};
  assert.deepEqual(paintCopyRect(paint,identity,identity,view,texture),[18,28,42,45]);
  const shear = identity.slice(); shear[4]=0.5;
  assert.deepEqual(paintCopyRect({...paint,rectAntialias:true},shear,identity,view,texture),[15,26,45,45]);
});

test('independent stacks share passes and an overlapping backdrop reads every earlier paint', () => {
  const left = [0,0,30,30], right = [64,0,96,30], both = [0,0,96,30];
  const add = (name,bounds,readBackdrop) => ({name,bounds,readBackdrop});
  const entries = [add('clear',both,false),add('L1',left,true),add('L2',left,true),
    add('L3',left,false),add('R1',right,true),add('R2',right,true),add('both',both,true),
    add('offscreen',[150,0,128,30],true)];
  assert.deepEqual(planPaintBatches(entries).map(batch=>batch.map(e=>e.name)),
    [['clear','offscreen'],['L1','R1'],['L2','L3','R2'],['both']]);
  const ordinary = [add('a',both,false),add('b',both,false)];
  assert.deepEqual(planPaintBatches(ordinary),[ordinary]);
});

test('only the actual single-sampled readable color attachment can be copied', (t) => {
  const previous = globalThis.GPUTextureUsage;
  globalThis.GPUTextureUsage = {COPY_SRC:1};
  t.after(() => { if (previous) globalThis.GPUTextureUsage=previous; else delete globalThis.GPUTextureUsage; });
  const attachment = {}, texture = {format:'bgra8unorm',sampleCount:1,width:64,height:48,usage:1};
  const target = {...texture,colorTexture:texture,getOutputView:()=>attachment};
  const engine = {renderTarget:target,msaaSamples:1};
  const ctx = {descriptor:{colorAttachments:[{view:attachment}]}};
  assert.equal(readablePaintTarget(engine,ctx),texture);
  assert.equal(readablePaintTarget(engine,{...ctx,passEncoder:{}}),null);
  assert.equal(readablePaintTarget({...engine,msaaSamples:4},ctx),null);
  assert.equal(readablePaintTarget(engine,{descriptor:{colorAttachments:[{view:{}}]}}),null);
  texture.usage=0;
  assert.equal(readablePaintTarget(engine,ctx),null);
});
