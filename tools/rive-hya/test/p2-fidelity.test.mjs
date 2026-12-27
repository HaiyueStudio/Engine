import { snapshotPixels } from '../scripts/p2/render-panels.mjs';
import { readFileSync } from 'node:fs';
import { createFontMetrics, glyphOutline } from '../scripts/font-metrics.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectFidelity, differencePanels } from '../scripts/p2/fidelity.mjs';
import { firstFrameTraceDifference } from '../scripts/p1/results.mjs';
import { addExternalStateInputs } from '../scripts/state-inputs.mjs';
import { compileVectorComponents, deformVectorPathThroughNSlice, textWrapMode, orderEntriesForRiveDrawStack,vectorPath,vectorPaint,paintSource,needsPaintDither } from '../scripts/evaluate.mjs';

test('candidate replay covers every synthetic paint-order frame and rejects an inverted overlap', () => {
  const report = JSON.parse(readFileSync(new URL('./evidence/p2-candidate-replay.json', import.meta.url)));
  const cases = new Map(report.cases.map(c => [c.id, c]));
  for (const [id,frames] of Object.entries({'signal-panel':10, 'direct-bindings':4, 'direct-bindings-runs':4,
    'probe-background-overlap':3, 'probe-glyph':3, 'probe-background':3})) {
    const c = cases.get(id);
    assert.equal(c?.status, 'passed', id);
    assert.equal(c.geometry, 'matched-visible-bounds-and-order', id);
    assert.equal(c.paintOrder.status, 'matched-observations', id);
    assert.equal(c.paintOrder.frames, frames, id);
    assert.equal(c.paintOrder.fullSurfaceFramesWithinBudget, frames, id);
  }
  for (const id of ['probe-clocks','probe-clocks-disjoint']) {
    const control = cases.get(id).overlapOrderNegativeControl;
    assert.equal(control.status, 'different');
    assert.equal(new Set(control.reference).size, 2);
    assert.deepEqual(control.reversedSdk, [...control.reference].reverse());
  }
});

test('a submitted fully transparent fill retains its author while hidden fills remain absent', () => {
  const color = [{sourceName:'SolidColor',fields:{colorValue:[1,0,0,0]}}];
  const fill = {sourceName:'Fill',fields:{}};
  assert.equal(vectorPaint(fill,color,new Map(),'Shape',true,false),null);
  assert.deepEqual(vectorPaint(fill,color,new Map(),'Shape',true,true).fill.color,[1,0,0,0]);
  assert.equal(vectorPaint({...fill,fields:{isVisible:false}},color,new Map(),'Shape',true,true),null);
});

test('Rive gradient modulation rounds stop alpha to ColorInt before interpolation, preserving straight RGB',()=>{
  for (const sourceName of ['LinearGradient','RadialGradient']) {
    const paint={sourceName,fields:{opacity:0.1}};
    const stops=[1,128/255,0].map((alpha,i)=>({sourceName:'GradientStop',
      fields:{position:i/2,colorValue:[0,1,137/255,alpha]}}));
    const candidate=paintSource(paint,stops,true).stops;
    assert.deepEqual(candidate,[0,0,1,137/255,26/255, 0.5,0,1,137/255,13/255, 1,0,1,137/255,0]);
    assert.equal(paintSource(paint,stops).stops[4],0.1);
  }
});

test('only translucent layered fills and layout backdrops opt into paint dithering',()=>{
  const shape={sourceName:'Shape'},layout={sourceName:'LayoutComponent'};
  const solid=a=>({fill:{kind:'solid',color:[1,1,1,a]}});
  const ramp={fill:{kind:'linear-gradient',stops:[0,0,0,0,0,1,0,1,0,0.05]}};
  assert.equal(needsPaintDither(shape,[solid(1),ramp]),true);
  assert.equal(needsPaintDither(layout,[solid(0.4)]),true);
  assert.equal(needsPaintDither(shape,[solid(0.4)]),false);
  assert.equal(needsPaintDither(layout,[solid(0)]),false);
  assert.equal(needsPaintDither(shape,[solid(1),{...ramp,feather:{inner:true}}]),false);
  assert.equal(needsPaintDither(shape,[solid(1),{...ramp,blendMode:'screen'}]),false);
  assert.equal(needsPaintDither(shape,undefined),false);
});

test('quadratic glyphs are elevated before scaling with native float controls and exact endpoints', () => {
  const path = [{type:'M',values:[0,0]}, {type:'Q',values:[1,0,1,3]},
    {type:'Q',values:[1,6,4,6]}, {type:'Z',values:[]}];
  assert.deepEqual(glyphOutline(path), [
    ['M',0,0], ['C',Math.fround(2/3),0,1,1,1,3], ['C',1,5,2,6,4,6], ['Z'],
  ]);
  assert.equal(path[1].type,'Q');
  assert.throws(() => glyphOutline(path.slice(1)), /contour start/);
});

test('nine-slice stretches gradient endpoints with their contour and keeps fixed borders', () => {
  function gradient(width) {
    const entries = [
      ['NSlicedNode', {initialWidth:100, initialHeight:100, width, height:100}],
      ['AxisX', {parentId:1, offset:10}], ['AxisX', {parentId:1, offset:90}],
      ['Shape', {parentId:1}], ['Rectangle', {parentId:4, width:100, height:100}],
      ['Fill', {parentId:4}],
      ['LinearGradient', {parentId:6, startX:5, startY:0, endX:90, endY:50}],
      ['GradientStop', {parentId:7, position:0, colorValue:[0,0,0,1]}],
      ['GradientStop', {parentId:7, position:1, colorValue:[0,1,0,1]}],
    ].map(([sourceName,fields],i) => ({sourceName,fields,scopeKey:'slot',
      componentIndex:i+1,objectId:'n'+i,sourceObjectId:'n'+i}));
    return compileVectorComponents({entries},true).get('n3')[0].fill;
  }
  assert.deepEqual(gradient(100).end,[90,50]);
  assert.deepEqual(gradient(200).start,[5,0]);
  assert.deepEqual(gradient(200).end,[190,50]);
});

test('static clockwise fills preserve the binary32 local contour used by the renderer', () => {
  const scale = 6.248161792755127;
  const end = 0.5305995345115662;
  const entries = [
    ['Shape',{scaleX:scale,scaleY:scale,x:8.003661155700684,y:26.571075439453125}],
    ['PointsPath',{parentId:1,isClosed:true}],
    ['StraightVertex',{parentId:2,x:0,y:0}], ['StraightVertex',{parentId:2,x:1,y:0.53}],
    ['StraightVertex',{parentId:2,x:0,y:end}],
    ['Fill',{parentId:1,fillRule:2}], ['SolidColor',{parentId:6,colorValue:[1,1,1,1]}],
    ['Stroke',{parentId:1,thickness:1}], ['SolidColor',{parentId:8,colorValue:[1,1,1,1]}],
  ].map(([sourceName,fields],i)=>({sourceName,fields,scopeKey:'icon',componentIndex:i+1,
    objectId:'n'+i,sourceObjectId:'n'+i}));
  const render=(changing=new Set())=>compileVectorComponents({entries},true,new Map(),new Set(),true,changing,false,false,true).get('n0');
  const [fill,stroke]=render();
  assert.equal(fill.values[5],0.5305995941162109);
  assert.equal(stroke.values[5],end);
  assert.equal(render(new Set(['n0']))[0].values[5],end);
});

test('static clockwise icon fills orient holes independently of strokes, reflections and ordinary fills', () => {
  function compile(fillRule, scaleX=1, isHole=true) {
    const entries=[];
    const add=(sourceName,fields)=>{
      const componentIndex=entries.length+1, objectId='part-'+componentIndex;
      entries.push({sourceName,fields,scopeKey:'icon',componentIndex,objectId,sourceObjectId:objectId});
      return componentIndex;
    };
    const root=add('Shape',{});
    for (const inner of [false,true]) {
      const parentId=add('PointsPath',{parentId:root,isClosed:true,pathFlags:2,
        isHole:inner && isHole,scaleX:inner?scaleX:1});
      for (const [x,y] of [[0,0],[0,4],[4,0]]) add('StraightVertex',{parentId,x,y});
    }
    for (const paint of ['Fill','Stroke']) {
      const parentId=add(paint,{parentId:root,fillRule,thickness:1});
      add('SolidColor',{parentId,colorValue:[0,1,0,1]});
    }
    return compileVectorComponents({entries},true,new Map(),new Set(),true).get('part-1');
  }
  const [fill,stroke]=compile(2);
  assert.deepEqual(fill.values.slice(2,6),[4,0,0,4]);
  assert.deepEqual(fill.values.slice(10,14),[0,4,4,0]);
  assert.deepEqual(stroke.values.slice(2,6),[0,4,4,0]);
  assert.deepEqual(compile(2,-1)[0].values.slice(10,14),[-4,0,0,4]);
  assert.deepEqual(compile(2,1,false)[0].values.slice(10,14),[4,0,0,4]);
  for(const rule of [0,1]) assert.deepEqual(compile(rule)[0].values,stroke.values);
});

test('a fill-only layout retains its exact fractional extent and opts into analytic coverage', () => {
  function compile(candidate, radius = 0, alpha = 1) {
    const entries = [
      ['LayoutComponent', {width: 188.8515625, height: 20.0703125, styleId: 2}],
      ['LayoutComponentStyle', {cornerRadiusTL: radius}],
      ['Fill', {parentId: 2}],
      ['SolidColor', {parentId: 3, colorValue: [0,1,0,alpha]}],
    ].map(([sourceName,fields],i)=>({sourceName,fields,scopeKey:'box',componentIndex:i+1,objectId:'box'+i}));
    const [shape] = compileVectorComponents({entries},candidate).get('box0');
    return {shape,aa:entries[0].solidLayoutRect};
  }
  const {shape,aa}=compile(true);
  assert.equal(aa,true);
  assert.deepEqual(shape.values,[0,0,188.8515625,0,188.8515625,20.0703125,0,20.0703125]);
  assert.equal(compile(true,0,0.25).aa,true);
  assert.ok(!compile(false).aa);
  assert.ok(!compile(true,4).aa);
});

test('layout AA preserves both edges of opaque miter frames and merges identical paints', () => {
  function compile({candidate=true, color=[0.1,0.1,0.1,1], stroke={}, bound=false, radius=0, animated=false}={}) {
    const entries = [];
    const add = (sourceName, fields) => {
      const componentIndex = entries.length + 1, objectId = 'node-' + componentIndex;
      entries.push({sourceName, fields, scopeKey:'row', componentIndex, objectId, sourceObjectId:objectId});
    };
    add('LayoutComponent', {width:196, height:26.4, styleId:2});
    entries[0].animatedPose = animated;
    add('LayoutComponentStyle', {cornerRadiusTL:radius});
    add('Fill', {parentId:2});
    add('SolidColor', {parentId:3, colorValue:color});
    add('Stroke', {parentId:2, thickness:0.5, ...stroke});
    add('SolidColor', {parentId:5, colorValue:[0.1,0.1,0.1,1]});
    const result = compileVectorComponents({entries}, candidate, new Map(), new Set(bound ? ['node-4'] : []));
    const {solidLayoutRect:aa, mergedStrokeWidth:merged, layoutStrokeCoverage:covered} = entries[0];
    return {shapes:result.get('node-1'), aa, merged, covered};
  }
  const {shapes, aa, merged} = compile();
  assert.equal(merged, 0.5);
  assert.equal(aa, true);
  assert.equal(shapes.length, 1);
  assert.deepEqual(shapes[0].values, [-0.25,-0.25,196.25,-0.25,196.25,26.65,-0.25,26.65]);
  const framed = compile({color:[0,0.5,0,1]});
  assert.equal(framed.aa, true);
  assert.equal(framed.merged, undefined);
  assert.equal(framed.covered,true);
  assert.deepEqual(framed.shapes[0].fill.color, [0,0.5,0,1]);
  assert.deepEqual(framed.shapes[1].stroke.color, shapes[0].fill.color);
  assert.equal(framed.shapes[1].stroke.width,0.5);
  assert.deepEqual(framed.shapes[0].values,framed.shapes[1].values);
  for (const options of [{candidate:false}, {bound:true}, {animated:true}, {radius:2},
    {color:[0.1,0.1,0.1,0.5]}, {stroke:{thickness:30}}, {stroke:{join:1}}, {stroke:{transformAffectsStroke:false}}]) {
    const separate = compile(options);
    assert.equal(separate.shapes.length, 2, JSON.stringify(options));
    assert.ok(!separate.aa);
    assert.equal(separate.merged, undefined);
  }
});

test('omitted path closure preserves an open stroke and authored corners clamp to half the short edge',()=>{
  const point=(x,y,radius=0)=>({sourceName:'StraightVertex',fields:{x,y,radius}});
  const vertices=[point(0,0),point(10,0,30),point(10,20)];
  const path=vectorPath({sourceName:'PointsPath',fields:{}},vertices);
  assert.equal(path.commands,'MLCL');
  assert.deepEqual(path.values.slice(0,4),[0,0,5,0]);
  assert.deepEqual(path.values.slice(-4),[10,5,10,20]);
  assert.ok(Math.abs(path.values[4]-7.76142)<.0001);
  const closed=vectorPath({sourceName:'PointsPath',fields:{isClosed:true}},vertices);
  assert.ok(closed.commands.endsWith('Z'));
  const concave=vectorPath({sourceName:'PointsPath',fields:{}},[point(0,0),point(10,0,-5),point(10,20)]);
  assert.ok(concave.values[5]>0);
  assert.ok(vectorPath({sourceName:'PointsPath',fields:{}},[point(0,0),point(0,0,5),point(0,10)]).values.every(Number.isFinite));
});

test('static inner glow converts artboard displacement through ancestors without scaling blur or translating it',()=>{
  const pose = (spaceValue, scaleX = 0.5, template = true) => {
    const entries = [
      ['Artboard',{width:100,height:100,scaleX:5}],
      ['Node',{parentId:1,rotation:Math.PI/2,x:27,y:44}],
      ['Shape',{parentId:2,scaleX,scaleY:-2,x:8,y:5}],
      ['Rectangle',{parentId:3,width:40,height:28,cornerRadiusTL:4}],
      ['Fill',{parentId:3,fillRule:2}],
      ['SolidColor',{parentId:5,colorValue:[0,1,0,0.5]}],
      ['Feather',{parentId:5,strength:6,inner:true,offsetX:4,offsetY:1,spaceValue}],
    ].map(([sourceName,fields],i)=>({sourceName,fields,objectId:'plate'+i,componentIndex:i+1,scopeKey:'slot'}));
    const changingAxes = new Set(template ? [] : ['plate1']);
    return compileVectorComponents({entries},true,new Map(),new Set(),template,changingAxes).get('plate2')[0].feather;
  };
  for(const value of [0,undefined]){
    const f=pose(value);
    assert.equal(f.space,'local');
    assert.deepEqual(f.radius,[6,6]);
    assert.ok(f.offset.every(v=>Math.abs(v-2)<1e-9));
  }
  assert.deepEqual(pose(1).offset,[4,1]);
  assert.deepEqual(pose(0,0).offset,[4,1]);
  assert.equal(pose(0,0.5,false).space,'world');
  assert.equal(pose(1,0.5,false).space,'local');
});

test('candidate preserves displaced zero-blur inner feather without changing ordinary fills',()=>{
  const fill={sourceName:'Fill',fields:{fillRule:2}};
  const paint=[{sourceName:'SolidColor',fields:{colorValue:[1,1,1,.5]}},
    {sourceName:'Feather',fields:{inner:true,strength:0,offsetY:3}}];
  const style=vectorPaint(fill,paint,new Map(),'Shape',true);
  assert.equal(style.feather.inner,true);
  assert.deepEqual(style.feather.offset,[0,3]);
  assert.ok(style.feather.radius.every(v=>v>0&&v<.01));
  assert.equal(style.fill.color[3],.5);
  assert.equal(vectorPaint(fill,paint,new Map(),'Shape',false).feather,undefined);
});
import { paintProbe, textProbe } from './fixtures/paint-probe.mjs';
import { convert, sha256 } from '../scripts/conversion.mjs';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../dist/convert/index.js';
import { AnimationExtensionRegistry, decodeAnimationBinary } from '@haiyue/animation-spec';

const step = { id: 'frame' };
test('trace comparison finds the first changed object in the correct frame and distinguishes missing data', () => {
  const paint = id => ({part:'layout',instance:'row[2]',node:id,visual:id+'/background'});
  const frames = ['entry','seek'].map(id => ({id,trace:{timelines:[],machines:[],instances:[],drawOrder:[paint('x'),paint('y')]}}));
  const other = structuredClone(frames);
  assert.equal(firstFrameTraceDifference(frames,other).status,'matched-observations');
  other[1].trace.drawOrder.reverse();
  assert.deepEqual(firstFrameTraceDifference(frames,other),{status:'different',frame:1,step:'seek',field:'drawOrder',index:0,expected:paint('x'),actual:paint('y')});
  delete other[1].trace;
  assert.equal(firstFrameTraceDifference(frames,other).status,'unobserved');
  assert.deepEqual(firstFrameTraceDifference(frames,frames.slice(0,1)),
    {status:'different',frame:1,field:'step',expected:'seek',actual:null});
  assert.equal(firstFrameTraceDifference([],[]).status,'unobserved');
});
function pair(pixels = Buffer.alloc(64 * 64 * 4, 255)) {
  const frame = {
    id: step.id,
    surface: [64, 64, 1],
    machine: null,
    image: { rgba: pixels.toString('base64'), inkBounds: [0, 0, 64, 64] },
  };
  const owner = { observations: [frame], leases: 0, cacheEntries: 0, errors: [] };
  return { observations: { official: [structuredClone(owner)], sdk: [structuredClone(owner)] } };
}
test('fidelity separates pixels from incomplete state, geometry and resource evidence', () => {
  const row = pair();
  assert.equal(inspectFidelity(row, [step], 1, true).result.status, 'passed');
  assert.equal(inspectFidelity(row, [step], 1).result.status, 'unobserved');
  const sdk = row.observations.sdk[0];
  sdk.observations[0].machine = 'machine';
  assert.equal(inspectFidelity(row, [step], 1, true).result.status, 'unobserved');
  sdk.cacheEntries = 1;
  assert.equal(inspectFidelity(row, [step], 1, true).result.resourcesClean, false);
  sdk.observations = [];
  assert.equal(inspectFidelity(row, [step], 1).result.pixelStatus, 'blocked');
  assert.throws(() => inspectFidelity(pair(Buffer.alloc(4)), [step], 1), /64x64/);
  assert.throws(() => inspectFidelity(pair(), [], 1), /nonempty/);
});
test('captures first failing frame, identical-size delta panels and viewport mismatch', () => {
  const row = pair();
  const sdk = row.observations.sdk[0].observations[0];
  sdk.image.rgba = Buffer.alloc(16384).toString('base64');
  let out = inspectFidelity(row, [step], 1, true);
  assert.equal(out.result.passed, 0);
  assert.equal(out.result.first.step, step.id);
  assert.ok(out.panels.subarray(0, 16).toString().startsWith('P6\n192 64\n'));
  assert.equal(differencePanels(Buffer.alloc(16384), Buffer.alloc(16384)).length, out.panels.length);
  sdk.surface = [128, 128, 2];
  assert.throws(() => inspectFidelity(row, [step], 1), /viewport/);
});
test('Rive text wrap defaults depend on sizing and layout ownership', () => {
  assert.equal(textWrapMode({}, false), 'none');
  assert.equal(textWrapMode({}, true), 'word');
  assert.equal(textWrapMode({ sizingValue: 2 }, false), 'word');
  assert.equal(textWrapMode({ sizingValue: 2, wrapValue: 1 }, true), 'none');
});
test('external scalar writes leave triggers and listener-owned inputs to the state machine', () => {
  const graph = {
    state: {
      stateMachines: [
        {
          id: 'M',
          inputs: [
            { id: 'amount', type: 'number', defaultValue: 3 },
            { id: 'enabled', type: 'boolean', defaultValue: true },
            { id: 'hover', type: 'boolean', defaultValue: false },
            { id: 'press', type: 'trigger' },
          ],
        },
      ],
    },
    interaction: { listeners: [{ actions: [{ kind: 'state-input', machine: 'M', input: 'hover' }] }] },
  };
  const doc = addExternalStateInputs(undefined, graph);
  assert.deepEqual(
    doc.bindings.map((b) => b.target),
    ['M/amount', 'M/enabled'],
  );
  assert.deepEqual(doc.instances[0].values, { amount: 3, enabled: true });
});
test('layout background keeps its nested host slot and malformed drawable ancestry is rejected', () => {
  const make = (objectId, sourceName, componentIndex, scopeKey = 'root') => ({
    objectId,
    sourceName,
    componentIndex,
    scopeKey,
  });
  const board = make('root', 'Artboard', 0),
    surface = make('surface', 'LayoutComponent', 1),
    above = make('above', 'Shape', 2),
    nested = make('child', 'NestedArtboard', 3),
    childBoard = make('childBoard', 'Artboard', 0, 'nested'),
    childPaint = make('childPaint', 'Shape', 1, 'nested');
  const rows = [board, surface, above, nested, childBoard, childPaint],
    order = new Set(['surface', 'above', 'childPaint']);
  const parents = new Map([
    ['nested', 'surface'],
    ['child', 'surface'],
    ['childBoard', 'child'],
    ['childPaint', 'childBoard'],
  ]);
  assert.deepEqual(
    orderEntriesForRiveDrawStack(rows, order, parents).map((r) => r.objectId),
    ['root', 'surface', 'child', 'childBoard', 'childPaint', 'above'],
  );
  const list = make('emptyList', 'ArtboardComponentList', 4);
  assert.deepEqual(orderEntriesForRiveDrawStack([...rows,list],order,parents,true).map(r=>r.objectId),
    ['root','emptyList','surface','child','childBoard','childPaint','above']);
  parents.set('surface', 'child');
  assert.throws(() => orderEntriesForRiveDrawStack(rows, order, parents), /Cycle/);
});
test('each independently authored paint and glyph repro converts deterministically', async () => {
  for (const [factory, artboard] of [
    [paintProbe, 'Paint probe'],
    [textProbe, 'Text probe'],
  ]) {
    const results = [];
    for (const on of [false, true]) {
      const raw = factory(on),
        a = await convert(raw, { artboard }, 'MIT'),
        b = await convert(raw, { artboard }, 'MIT');
      assert.deepEqual(a.report.diagnostics, []);
      assert.equal(sha256(a.packageBytes), sha256(b.packageBytes));
      results.push(sha256(raw));
    }
    assert.notEqual(...results);
  }
});

test('candidate converter applies the Rive GPU fill rule only to feathered paints', async () => {
  const extensions = new AnimationExtensionRegistry();
  extensions.register({ id: 'org.haiyue.vector-shape@1' });
  const plate = async (feather, rule, target = 'candidate') => {
    const {hyaBytes} = await convert(paintProbe(feather, 48, undefined, rule),
      {artboard:'Paint probe'}, 'MIT', undefined, target);
    const data = hyaBytes.buffer.slice(hyaBytes.byteOffset,hyaBytes.byteOffset+hyaBytes.byteLength);
    return decodeAnimationBinary(data,{extensions}).nodes.find(node=>node.name==='Plate');
  };
  for (const feather of [true,'outer']) {
    for (const rule of [undefined,0,1]) assert.equal((await plate(feather,rule)).components.length,0);
    const eligible = await plate(feather,2);
    assert.equal(eligible.extensions.riveFeather,true);
    assert.equal(eligible.components[0].feather.inner,feather === true);
    assert.equal((await plate(feather,undefined,'0.3.0')).components.length,1);
  }
  assert.equal((await plate(false,1)).components.length,1);
});

test('empty feather evidence requires both complete transparent surfaces', () => {
  const row=pair(Buffer.alloc(64*64*4));
  for(const owner of Object.values(row.observations)) owner[0].observations[0].image.inkBounds=null;
  row.fullPixels=[{matches:true,bothEmpty:false}];
  assert.equal(inspectFidelity(row,[step],1,true,true).result.status,'unobserved');
  row.fullPixels[0].bothEmpty=true;
  assert.equal(inspectFidelity(row,[step],1,true,true).result.geometry,'matched-empty-surfaces');
  assert.equal(inspectFidelity(row,[step],1,true,false).result.status,'unobserved');
});

test('intrinsic layout measures embedded glyph advances and reports unreadable font data once', () => {
  const warnings = [];
  const font = readFileSync(new URL('./fixtures/paint-probe.otf', import.meta.url));
  const measure = createFontMetrics(
    new Map([
      [0, { bytes: font }],
      [1, { bytes: Uint8Array.of(1, 2), neutralResourceObjectId: 'bad' }],
    ]),
    warnings,
  );
  assert.equal(measure(0).lineHeight(20), 20);
  assert.equal(measure(0).advance('AA', 20), 24);
  assert.equal(measure(0), measure(0));
  assert.equal(measure(1), undefined);
  assert.equal(measure(1), undefined);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].objectId, 'bad');
  assert.equal(measure(9), undefined);
});
test('external scalar projections preserve authored bindings and already occupied identifiers', () => {
  const data = {
    models: [{ id: 'rive-state-scalar-model-0' }],
    instances: [{ id: 'rive-state-scalar-inputs-0' }],
    bindings: [{ id: 'rive-state-scalar-0-0', target: 'M/author', targetPath: ['value'] }],
  };
  const graph = {
    state: {
      stateMachines: [
        { id: 'M', inputs: ['author', 'external'].map((id) => ({ id, type: 'number', defaultValue: 0 })) },
      ],
    },
  };
  addExternalStateInputs(data, graph);
  assert.deepEqual(
    data.bindings.map((b) => b.target),
    ['M/author', 'M/external'],
  );
  assert.equal(new Set(data.bindings.map((b) => b.id)).size, 2);
  assert.equal(data.models[1].defaultInstance, data.instances[1].id);
  addExternalStateInputs(data, graph);
  assert.equal(data.bindings.length, 2);
});

test('full-resolution panels compare premultiplied RGBA without modifying either readback', () => {
  const reference = Uint8Array.of(200, 100, 20, 128),
    native = Uint8Array.of(10, 50, 100, 128);
  const a = snapshotPixels(reference, 1, 1),
    b = snapshotPixels(native, 1, 1, 'bgra8unorm');
  assert.deepEqual(a, b);
  assert.deepEqual([...reference], [200, 100, 20, 128]);
  assert.deepEqual([...native], [10, 50, 100, 128]);
});
test('root overflow is diagnosed even when the visible gradients are otherwise identical', async () => {
  const implicit = await convert(paintProbe(false, 102), { artboard: 'Paint probe' }, 'MIT');
  const visible = await convert(paintProbe(false, 102, false), { artboard: 'Paint probe' }, 'MIT');
  const warnings = (r) => r.report.diagnostics.filter((d) => d.message.includes('unclipped contain'));
  assert.equal(warnings(implicit).length, 0);
  assert.equal(warnings(visible).length, 1);
});

function composition(result) {
  const entry=decodeRiveHyaArchive(result.packageBytes,RIVE_CONVERSION_HARD_LIMITS).find(f=>f.path==='composition.json');
  return JSON.parse(new TextDecoder().decode(entry.bytes));
}

test('candidate keeps the reference backend in its conversion identity and preserves an inert artboard machine', async () => {
  const input=textProbe(true), selection={artboard:'Text probe',stateMachine:'Auto Generated State Machine'};
  const gl=await convert(input,selection,'MIT','2.57.1','candidate');
  const gpu=await convert(input,selection,'MIT','2.57.1','candidate','webgpu');
  assert.notEqual(sha256(gl.packageBytes),sha256(gpu.packageBytes));
  for(const [result,mode] of [[gl,true],[gpu,'msaa4']]) {
    const doc=composition(result),core=doc.parts.find(p=>p.id==='core').document;
    assert.equal(core.nodes.find(n=>n.name==='Label').extensions.outlineCoverage,mode);
    const {channels,clips,stateMachines}=doc.parts.find(p=>p.id==='state-machine').document;
    assert.equal(stateMachines[0].id,selection.stateMachine);
    assert.deepEqual(channels,[]);assert.deepEqual(clips[0].tracks,[]);assert.equal(clips[0].duration,0);
  }
  assert.throws(()=>convert(input,selection,'MIT','2.40.0','candidate','webgpu'),/WebGPU/);
  assert.throws(()=>convert(input,selection,'MIT','2.57.1','0.3.0','webgpu'),/WebGPU/);
  await assert.rejects(()=>convert(input,{...selection,stateMachine:'Missing'},'MIT','2.57.1','candidate'),/Unknown state machine/);
});

test('only an explicitly unclipped root expands the candidate contain viewport', async()=>{
  for(const clip of [undefined,true,false]){
    const result=await convert(paintProbe(false,102,clip),{artboard:'Paint probe'},'MIT','2.40.0','candidate');
    const {nodes}=composition(result).parts.find(p=>p.id==='core').document;
    assert.deepEqual(nodes.filter(n=>n.extensions?.artboardPresentation).map(n=>n.extensions.artboardPresentation),
      clip===false?['unclipped-contain']:[]);
  }
});

test('Rive rounds corner anchors and cubic controls in local space before mapping to the shape', () => {
  const vertices = [
    [47.741119384765625, -64.939208984375],
    [151.93435668945312, -64.90795135498047, 12],
    [151.96560668945312, -4.500006675720215],
  ].map(([x, y, radius]) => ({sourceName:'StraightVertex', fields:{x,y,radius}}));
  const path = vectorPath({sourceName:'PointsPath', fields:{x:-43.541778564453125, y:0.7379201650619507}}, vertices);
  assert.deepEqual(path.values.slice(2,6).map(Math.fround),
    [96.392578125, -64.17362976074219, 103.02383422851562, -64.17163848876953]);
});

test('nine-slice maps both the fixed border and stretched interior through the float world path', () => {
  const entries = [
    ['NSlicedNode', {x:1024, initialWidth:100, initialHeight:100, width:180, height:100}],
    ['AxisX', {parentId:1, offset:10}], ['AxisX', {parentId:1, offset:90}],
    ['Shape', {parentId:1, x:4}],
  ].map(([sourceName, fields], i) => ({sourceName, fields, scopeKey:'panel', componentIndex:i+1, objectId:'n'+i}));
  const path = {commands:'MLL', values:[0.1,0, 36.1,2, 90.1,8]};
  const result = deformVectorPathThroughNSlice({entries}, entries[3], path);
  const border = Math.fround(1028.1) - 1028;
  const interior = Math.fround(1064.1) - 1024;
  assert.deepEqual(result.values, [border,0, 10 + (interior - 10)*2 - 4,2, 170 + border,8]);
  assert.deepEqual(path.values, [0.1,0, 36.1,2, 90.1,8]);
});
