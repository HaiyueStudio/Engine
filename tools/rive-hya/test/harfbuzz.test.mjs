import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as hb from 'harfbuzzjs';
import {createFontMetrics, styleAxes} from '../scripts/font-metrics.mjs';
import {compileTextComponents} from '../scripts/evaluate.mjs';

const bytes = readFileSync(new URL('./fixtures/paint-probe.otf',import.meta.url));
const resources = new Map([[0,{bytes,resourceId:'embedded-0',sourceAssetName:'Probe'}]]);

test('HarfBuzz uses the reference em and the same advances for intrinsic layout and draw plans',()=>{
  const metrics = createFontMetrics(resources,[],hb)(0);
  const plan = metrics.plan('AAA');
  assert.equal(plan.paths.length,1);
  assert.deepEqual(plan.positions,[[0,1229,0,0,0],[0,1229,0,0,1],[0,1229,0,0,2]]);
  assert.equal(metrics.advance('AAA',20,0.5),3*1229/2048*20+1);
  assert.equal(metrics.advance('A',32,10),1229/64);
  assert.equal(metrics.advance('',24,2),0);
  assert.equal(metrics.plan('A\nA'),undefined);
  assert.equal(metrics.plan('A'.repeat(2049)),undefined);
  assert.equal(metrics.plan('😄'),undefined);
  assert.deepEqual(metrics.plan('AAA'),plan);
});

test('axis tags are decoded without treating width as weight and unsupported axes use the default face',()=>{
  const axis=(tag,axisValue)=>({sourceName:'TextStyleAxis',fields:{tag,axisValue}});
  const axes=styleAxes([axis(0x77647468,85),axis(undefined,600),axis(0x77676874,700),axis(1,8),axis(0x6f70737a,NaN)]);
  assert.deepEqual(axes,{wdth:85,wght:700});
  const metrics=createFontMetrics(resources,[],hb)(0);
  assert.equal(metrics.forAxes(axes),metrics);
});

test('only candidate text with embedded supported glyphs receives a plan and empty runs do not shift keys',()=>{
  const entry=(sourceName,componentIndex,fields)=>({sourceName,componentIndex,fields,scopeKey:'root',objectId:'t'+componentIndex});
  const hierarchy={entries:[entry('Text',1,{width:300,height:40}),
    entry('TextStylePaint',2,{parentId:1,fontAssetId:0,fontSize:20}),
    entry('TextValueRun',3,{parentId:1,styleId:2,text:''}),
    entry('TextValueRun',4,{parentId:1,styleId:2,text:'AA'}),
    entry('TextValueRun',5,{parentId:1,styleId:2,text:'😄'})]};
  const textPlans=new Map();
  const compiled=compileTextComponents(hierarchy,resources,{fonts:createFontMetrics(resources,[],hb),textPlans});
  assert.deepEqual(compiled,compileTextComponents(hierarchy,resources));
  assert.deepEqual(textPlans.get('t1').map(p=>[p.key,p.text,p.resource]),[[1,'AA','embedded-0']]);
  const warnings=[];
  const invalid=createFontMetrics(new Map([[0,{bytes:Uint8Array.of(1,2,3)}]]),warnings,hb);
  assert.equal(invalid(0),undefined);
  assert.equal(invalid(0),undefined);
  assert.equal(warnings.length,1);
});
