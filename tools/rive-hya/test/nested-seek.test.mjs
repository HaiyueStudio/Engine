import test from 'node:test';
import assert from 'node:assert/strict';
import {compileClip} from '../scripts/source-graph.mjs';
import {applySimpleLayoutTransforms, applySoloSelection, compileImageClipMasks, compileVectorComponents, lowerNestedPadding, lowerStatePaths, numberStateMachineAnimationName, vectorPath} from '../scripts/evaluate.mjs';

const node = (componentIndex,sourceName,fields={}) => ({componentIndex,sourceName,objectId:'n'+componentIndex,fields});
test('each Solo selection owns the full flex slot with independent fixed, intrinsic and fill sizes',()=>{
  const parent=node(1,'LayoutComponent',{width:480,height:320,styleId:2});
  const entries=[parent,node(2,'LayoutComponentStyle',{parentId:1,layoutAlignmentType:4}),
    node(3,'Solo',{parentId:1,activeComponentId:4}),
    node(4,'LayoutComponent',{parentId:3,styleId:5,width:200,height:100}),
    node(5,'LayoutComponentStyle',{parentId:4}),
    node(6,'LayoutComponent',{parentId:3,styleId:7,width:10,height:30}),
    node(7,'LayoutComponentStyle',{parentId:6,layoutWidthScaleType:1,layoutHeightScaleType:1}),
    node(8,'Image',{parentId:3,assetId:0,fit:1}),
    node(9,'LayoutParticipant',{parentId:8,layoutWidthScaleType:2,layoutHeightScaleType:2}),
    node(10,'NestedArtboardLeaf',{parentId:3,x:9,y:11,fit:1})];
  const hierarchy={entries,parentNodeByObjectId:new Map()};
  const box=id=>{const e=entries[id-1],f=e.fields;return [f.x,f.y,(e.soloBox??f).width,(e.soloBox??f).height]};
  for(const width of [480,560,480]) {
    parent.fields.width=width;
    applySimpleLayoutTransforms(hierarchy,true,new Map([[0,{width:80,height:40}]]));
    assert.deepEqual(box(4),[width/2-100,110,200,100]);
    assert.deepEqual(box(6),[0,0,width,320]);
    assert.deepEqual(box(8),[width/2-40,140,80,40]);
    assert.deepEqual(box(10).slice(0,2),[9,11]);
  }
});

test('a transparent clipping donor retains its rounded silhouette and local transform',()=>{
  const entries=[node(0,'Artboard'),node(1,'Shape',{parentId:0,x:60,y:60,opacity:0}),
    node(2,'Rectangle',{parentId:1,width:120,height:120,cornerRadiusTL:10,linkCornerRadius:true}),
    node(3,'Image',{parentId:0}),node(4,'ClippingShape',{parentId:3,sourceId:1})];
  const hierarchy={entries,parentNodeByObjectId:new Map([['n1','n0']])};
  const {nodes}=compileImageClipMasks(hierarchy,true);
  assert.equal(nodes[0].parent,'n0');
  assert.deepEqual(nodes[0].transform.position,[60,60]);
  assert.equal(nodes[0].transform.opacity,undefined);
  assert.ok(nodes[0].components[0].commands.includes('C'));
});
test('a nested eye contour inherits its path transform in fills, clip masks and state samples', () => {
  const entries = [
    node(0,'Artboard'),node(1,'Shape',{parentId:0}),
    node(2,'PointsPath',{parentId:1,x:10,scaleX:2}),
    node(3,'StraightVertex',{parentId:2,x:0,y:0}), node(4,'StraightVertex',{parentId:2,x:1,y:0}),
    node(5,'PointsPath',{parentId:2,x:-3,y:2}),
    node(6,'StraightVertex',{parentId:5,x:0,y:0}), node(7,'StraightVertex',{parentId:5,x:2,y:0}),
    node(8,'Fill',{parentId:1}), node(9,'SolidColor',{parentId:8,colorValue:[1,1,1,1]}),
    node(10,'Shape',{parentId:0}), node(11,'ClippingShape',{parentId:10,sourceId:1}),
  ];
  const hierarchy = {entries,parentNodeByObjectId:new Map()};
  const components = compileVectorComponents(hierarchy,true);
  const fill = components.get('n1')[0];
  const mask = compileImageClipMasks(hierarchy,true).nodes[0].components[0];
  assert.equal(fill.commands,'MLLMLL');
  assert.deepEqual(fill.values,[10,0,11,0,12,0,4,2,6,2,8,2]);
  assert.equal(mask.commands,fill.commands);
  assert.deepEqual(mask.values,fill.values);
  const move = {target:entries[7],property:'x',keys:[{time:0,value:2,interpolationType:1},{time:1,value:4}]};
  const clip = {curves:[move],duration:1,fps:2};
  lowerStatePaths([clip],new Map(entries.map(n=>[n.componentIndex,n])),components);
  assert.deepEqual(clip.paths[0].keys.at(-1).value,[10,0,11,0,12,0,4,2,8,2,12,2]);
});
test('a clip includes descendant shapes in the source coordinate system, without adding them to its fill', () => {
  const entries=[node(0,'Artboard'),node(1,'Shape',{parentId:0,x:100}),
    node(2,'Rectangle',{parentId:1,width:8,height:4,x:2}),node(3,'Fill',{parentId:1}),
    node(4,'SolidColor',{parentId:3,colorValue:[1,1,1,1]}),
    node(5,'Node',{parentId:2,x:3,scaleX:2}),node(6,'Shape',{parentId:5,x:4}),
    node(7,'PointsPath',{parentId:6}),node(8,'StraightVertex',{parentId:7,x:0,y:0}),
    node(9,'StraightVertex',{parentId:7,x:1,y:2}),
    node(10,'Shape',{parentId:0}),node(11,'ClippingShape',{parentId:10,sourceId:1})];
  const hierarchy={entries,parentNodeByObjectId:new Map()};
  const fill=compileVectorComponents(hierarchy,true).get('n1')[0];
  const mask=compileImageClipMasks(hierarchy,true).nodes[0].components[0];
  assert.equal(fill.commands,'MLLLZ');
  assert.equal(mask.commands,'MLLLZMLL');
  assert.deepEqual(mask.values,[...fill.values,13,0,14,1,15,2]);
});

test('nonlinear state paths get independent quarter-frame samples while held intervals stay held', () => {
  const shape=node(0,'Shape'),path=node(1,'PointsPath',{parentId:0});
  const verts=[node(2,'StraightVertex',{parentId:1,x:0,y:0}),node(3,'StraightVertex',{parentId:1,x:10,y:0})];
  const entries=[shape,path,...verts],slots=new Map(entries.map(n=>[n.componentIndex,n]));
  const components=new Map([['n0',[{...vectorPath(path,verts),stroke:{}}]]]);
  const keys=[{time:0,value:0,interpolationType:2,easing:[0.42,0,0.58,1]},
    {time:1,value:10,interpolationType:0},{time:2,value:20}];
  const clip={curves:[{target:verts[1],property:'y',keys}],duration:2,fps:1};
  lowerStatePaths([clip],slots,components);
  const samples=clip.paths[0].keys;
  assert.deepEqual(samples.map(k=>k.time),[0,.25,.5,.75,1,2]);
  assert.ok(samples[1].value[3]>1 && samples[1].value[3]<1.5);
  assert.equal(samples[4].interpolation.kind,'hold');
});

test('state-local path samples keep fill and stroke synchronized and retain unmapped topology changes', () => {
  const shape = node(0,'Shape'), path = node(1,'PointsPath',{parentId:0,isClosed:true});
  const vertices = [[0,0],[10,0],[5,5]].map(([x,y],i) => node(i+2,'StraightVertex',{parentId:1,x,y}));
  const slots = new Map([shape,path,...vertices].map(n => [n.componentIndex,n]));
  const base = vectorPath(path,vertices);
  const paints = [{...base,fill:{}},{...base,stroke:{}}];
  const components = new Map([['n0',paints]]);
  const move = {target:vertices[2],property:'y',keys:[{time:0,value:5,interpolationType:1},{time:1,value:15}]};
  const rotation = {target:shape,property:'rotation',keys:[{time:0,value:1}]};
  const clip = {curves:[move,rotation],duration:1,fps:10};
  lowerStatePaths([clip],slots,components);
  assert.deepEqual(clip.curves,[rotation]);
  assert.equal(clip.paths.length,1);
  assert.deepEqual(clip.paths[0].paints,paints);
  assert.equal(clip.paths[0].keys[5].value[5],10);
  assert.equal(clip.paths[0].keys.at(-1).value[5],15);
  assert.equal(base.values[5],5);
  const channels = new Map();
  const {tracks} = compileClip({...clip,curves:[]},'face',channels,{},assert.fail);
  assert.deepEqual([...channels.values()].map(c=>[c.target,c.path,c.valueSize,c.family]),[
    ['n0','components.0.vector.morph',8,'paint-path'],
    ['n0','components.1.vector.morph',8,'paint-path'],
  ]);
  assert.equal(tracks[0].keys,tracks[1].keys);
  assert.deepEqual(tracks[0].keys[5].value,[0,0,10,0,5,10,0,0]);
  const oversized = {curves:[move],duration:120,fps:60};
  lowerStatePaths([oversized],slots,components);
  assert.equal(oversized.paths,undefined);
  assert.deepEqual(oversized.curves,[move]);
  const radius = {...move,property:'radius',keys:[{time:0,value:0,interpolationType:1},{time:1,value:2}]};
  const changing = {curves:[radius],duration:1,fps:10};
  lowerStatePaths([changing],slots,components);
  assert.equal(changing.paths,undefined);
  assert.deepEqual(changing.curves,[radius]);
});

test('a held horizontal coordinate preserves the easing of a blinking eyelid', () => {
  const target = {...node(0,'Shape'),transformTarget:true};
  const easing = [.3,0,.7,1];
  const curves = ['x','y'].map(property => ({target,property,keys:[
    {time:0,value:1,interpolationType:property==='x'?0:2,easing},
    {time:1,value:property==='x'?1:0},
  ]}));
  const clip = compileClip({duration:1,curves},'blink',new Map(),{
    coreTrackProperty:()=> 'scale',coreTrackBase:()=>[1,1],coreTrackValue:(_,time)=>[1,1-time],
  },()=>assert.fail('a constant axis should not conflict'));
  assert.deepEqual(clip.tracks[0].keys[0].interpolation,{kind:'cubic-ease',controls:easing});
});

test('nested number resolves only enabled AnyState equality with a single condition', () => {
  const row = (sourceName, fields={}) => ({visit:{sourceName},fields});
  const rows = [row('StateMachine'),row('StateMachineNumber'),row('StateMachineLayer'),
    row('AnimationState',{animationId:1}),row('AnyState'),row('StateTransition',{stateToId:0}),
    row('TransitionNumberCondition',{inputId:0,value:8})];
  const resolve = () => numberStateMachineAnimationName(rows,[{name:'A'},{name:'B'}],0,0,8);
  assert.equal(resolve(),'B');
  rows[5].fields.flags=1;
  assert.equal(resolve(),undefined);
  rows[5].fields.flags=0;
  rows[6].fields.opValue=4;
  assert.equal(resolve(),undefined);
  rows[6].fields.opValue=0;
  rows.push(row('TransitionBoolCondition',{inputId:1}));
  assert.equal(resolve(),undefined);
});

test('Solo retains exactly the initial and sampled nested branches with disjoint visibility', () => {
  const entries = [node(0,'Solo',{activeComponentId:2}),node(1,'NestedArtboard',{parentId:0}),
    node(2,'NestedArtboard',{parentId:0}),node(3,'NestedArtboard',{parentId:0}),
    node(4,'NestedStateMachine',{parentId:1})];
  applySoloSelection({entries},[{targetIndex:0,property:'activeComponentId',value:3}]);
  assert.equal(entries[1].nodeEligible,false);
  assert.equal(entries[4].nodeEligible,false);
  assert.equal(entries[2].visibleOnAnimationSeek,false);
  assert.equal(entries[3].visibleOnAnimationSeek,true);
  const invalid = [node(0,'Solo',{activeComponentId:1}),node(1,'NestedArtboard',{parentId:0}),
    node(2,'NestedArtboard',{parentId:0})];
  applySoloSelection({entries:invalid},[{targetIndex:0,property:'activeComponentId',value:9}]);
  assert.equal(invalid[1].visibleOnAnimationSeek,undefined);
  assert.equal(invalid[2].nodeEligible,false);
});

test('keyed layout size uses the measured box channel and preserves the source key interpolation', () => {
  const target = {...node(0,'LayoutComponent',{width:95}),keyedLayoutSize:true,flowParticipant:true};
  const channels = new Map();
  const curve={target,property:'width',keys:[{time:0,value:95,interpolationType:0},{time:1,value:200}]};
  const {tracks}=compileClip({duration:1,curves:[curve]},'resize',channels,{},assert.fail,new Map());
  assert.deepEqual([...channels.values()].map(c=>[c.target,c.path,c.defaultValue]),[[target.objectId,'layout.width',95]]);
  assert.deepEqual(tracks[0].keys,[{time:0,value:95,interpolation:{kind:'hold'}},{time:1,value:200}]);
});

test('contained leaf mixes point padding as edge sums and rejects partial or changing styles', () => {
  const entries = [node(0,'LayoutComponent',{styleId:1}),
    node(1,'LayoutComponentStyle',{flexDirectionValue:0,layoutAlignmentType:4}),
    node(2,'LayoutComponent',{parentId:0,styleId:3,width:707,height:716}),
    node(3,'LayoutComponentStyle',{parentId:2,layoutWidthScaleType:1,layoutHeightScaleType:1}),
    node(4,'NestedArtboardLeaf',{parentId:2,fit:1})];
  const slots = new Map(entries.map(n=>[n.componentIndex,n]));
  const root = node(5,'Artboard',{width:500,height:500});
  const hierarchy = {entries:[...entries,root],parentNodeByObjectId:new Map([['n5','n4']])};
  const curves = ['Left','Right','Top','Bottom'].map(side=>{
    const property = 'padding'+side;
    entries[3].fields[property+'UnitsValue']=1;
    return {target:entries[3],property,keys:[{time:0,value:500},{time:1,value:500}]};
  });
  const partial = {curves:curves.slice(1)};
  const changing = {curves:[...curves.slice(1),{...curves[0],keys:[{time:0,value:0},{time:1,value:500}]}]};
  lowerNestedPadding([partial,changing],slots,hierarchy);
  assert.equal(root.paddingFit,undefined);
  assert.equal(partial.curves.length,3);
  assert.equal(changing.curves.length,4);
  const clip = {curves};
  lowerNestedPadding([clip],slots,hierarchy);
  assert.deepEqual(root.paddingFit,[707,716,500,500,.5,.5,0,.5]);
  assert.deepEqual(clip.curves.map(c=>[c.target.objectId,c.property,c.keys[0].value]),[['n5','x',1000],['n5','y',1000]]);
});

test('number-driven Solo compiles duplicate aliases and keeps unreferenced branches disabled',()=>{
  const solo=node(0,'Solo',{activeComponentId:2});
  const children=[1,2,3,4].map(i=>node(i,'NestedArtboard',{parentId:0}));
  const pose=value=>[{targetIndex:0,property:'activeComponentId',value}];
  applySoloSelection({entries:[solo,...children]},pose(3),[1,2,3,2].map((id,i)=>({value:i,pose:pose(id)})));
  assert.deepEqual(children.map(n=>n.soloValues),[[0],[1,3],[2],undefined]);
  assert.equal(children[3].nodeEligible,false);
  assert.deepEqual(children.slice(0,3).map(n=>n.visibleOnEntry),[false,true,false]);
  assert.deepEqual(children.slice(0,3).map(n=>n.visibleOnAnimationSeek),[false,false,true]);
  const target={nestedBranches:children.slice(0,3).map(n=>({id:n.objectId,values:n.soloValues}))};
  const curve={target,property:'nestedValue',keys:[{time:0,value:3}]};
  const clip=compileClip({duration:1,curves:[curve]},'aliases',new Map(),{},assert.fail,new Map());
  assert.deepEqual(clip.tracks.map(t=>t.keys[0].value),[false,true,false]);
});

test('keyed Solo keeps nested layouts and their descendants available for every switch',()=>{
  const solo={...node(0,'Solo',{activeComponentId:2}),soloKeys:new Set([2,4])};
  const entries=[solo,node(1,'FocusData',{parentId:0}),node(2,'NestedArtboardLayout',{parentId:0}),
    node(3,'NestedStateMachine',{parentId:2}),node(4,'NestedArtboard',{parentId:0}),
    node(5,'NestedStateMachine',{parentId:4}),node(6,'Shape',{parentId:0}),
    node(7,'LayerMask',{parentId:0}),node(8,'ClippingShape',{parentId:0}),node(9,'IKConstraint',{parentId:0})];
  applySoloSelection({entries});
  for (const id of [1,7,8,9]) assert.notEqual(entries[id].nodeEligible,false);
  assert.deepEqual(solo.soloBranches.map(b=>[b.id,b.initial]),[['n2',true],['n4',false]]);
  for(const id of [2,3,4,5]) assert.notEqual(entries[id].nodeEligible,false);
  assert.equal(entries[6].nodeEligible,false);
  const curve={target:solo,property:'activeComponentId',keys:[2,4,2].map((value,time)=>({time,value}))};
  const channels=new Map();
  const clip=compileClip({duration:2,curves:[curve]},'pages',channels,{},assert.fail,new Map());
  assert.deepEqual(clip.tracks.map(t=>t.keys.map(k=>k.value)),[[true,false,true],[false,true,false]]);
});

test('shape Solo keyframes activate exactly one contour at each authored instant',()=>{
  const solo={...node(0,'Solo',{activeComponentId:1}),soloKeys:new Set([1,2,3])};
  const entries=[solo,...[1,2,3].map(i=>node(i,'Shape',{parentId:0}))];
  applySoloSelection({entries});
  const curve={target:solo,property:'activeComponentId',keys:[1,3,2,1].map((value,i)=>({time:i/3,value}))};
  const clip=compileClip({duration:1,curves:[curve]},'expression',new Map(),{},assert.fail,new Map());
  assert.deepEqual(clip.tracks.map(t=>t.keys.map(k=>+k.value)),[[1,0,0,1],[0,0,1,0],[0,1,0,0]]);
});

test('different transform clocks preserve held X and eased Y without baking intermediate frames',()=>{
  const target={...node(1,'Shape'),transformTarget:true,splitTransforms:new Set(['position'])};
  const easing=[.35,.1,.85,1];
  const curves=['x','y'].map((property,i)=>({target,property,keys:[
    {time:0,value:0,interpolationType:i?2:0,easing},{time:i ? .7 : 1,value:20}]}));
  const clip=compileClip({duration:1,curves},'motion',new Map(),{
    coreTrackProperty:()=> 'position',coreTrackBase:()=>[0,0],
    coreTrackValue:({curves},time)=>['x','y'].map(k=>curves.get(k)?.keys.find(v=>v.time===time)?.value??0)
  },assert.fail,new Map());
  assert.deepEqual(clip.tracks.map(t=>t.keys[0].interpolation),[{kind:'hold'},{kind:'cubic-ease',controls:easing}]);
  assert.deepEqual(clip.tracks.map(t=>t.keys.at(-1).value),[[20,0],[0,20]]);
  assert.deepEqual(clip.tracks.map(t=>t.keys.at(-1).time),[1,.7]);
});

test('weighted sibling strokes bind in path space and merge tendon indices atomically',async()=>{
  const {lowerWeightedPaths}=await import('../scripts/weighted-paths.mjs');
  const entries=[node(0,'Artboard'),node(1,'Shape',{parentId:0,x:5}),node(2,'Stroke',{parentId:1}),
    node(3,'RootBone',{parentId:0}),node(4,'RootBone',{parentId:0})];
  for(const [index,x] of [0,10].entries()) {
    const i=entries.length;
    entries.push(node(i,'PointsPath',{parentId:1,x}),node(i+1,'Skin',{parentId:i}),
      node(i+2,'Tendon',{parentId:i+1,boneId:3+index}),
      node(i+3,'StraightVertex',{parentId:i,x:0,y:0}),node(i+4,'Weight',{parentId:i+3}),
      node(i+5,'StraightVertex',{parentId:i,x:1,y:1}),node(i+6,'Weight',{parentId:i+5}));
  }
  const paint={commands:'MLML',values:[0,0,1,1,10,0,11,1],stroke:{color:[1,0,0,1]}};
  const warnings=[];
  const compile=()=>lowerWeightedPaths(entries,new Map([['n1',[paint]]]),warnings,v=>v.fields,new Map());
  const result=compile().get('n1');
  assert.deepEqual(result.bones,['n3','n4']);
  assert.equal(result.localSpace,true);
  assert.deepEqual(result.vertices.map(row=>row[0].slice(0,3)),[[1,0,0],[1,1,1],[2,0,0],[2,1,1]]);
  assert.deepEqual(warnings,[]);
  entries.at(-1).fields.values=4;
  assert.equal(compile().size,0);
  assert.equal(warnings.length,2);
});
