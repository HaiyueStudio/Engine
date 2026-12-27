import test from 'node:test';
import assert from 'node:assert/strict';
import {lowerJoystickAnimationRemaps,lowerSpatialConstraints,curveAt,createShapePathSampler,
  sliceImageMesh,staticStrokeEffect,riveVectorBlendMode} from '../scripts/evaluate.mjs';
import {arithmeticTokens} from '../scripts/integer-formula.mjs';
import {layoutChannelName} from '../scripts/flow-layout.mjs';

const item=(componentIndex,sourceName,fields)=>({componentIndex,scopeKey:'board',objectId:'o'+componentIndex,sourceName,fields});
const curve=(target,property,...values)=>({target,property,keys:values.map((value,i)=>({
  time:i/(values.length-1),frame:i*60/(values.length-1),value,interpolationType:1}))});
const clip=(...curves)=>({curves,duration:1,fps:60});
const slots=rows=>new Map(rows.map(n=>[n.componentIndex,n]));
test('the two joystick axes sample separate timelines and preserve interior authored knots',()=>{
  const driver=item(1,'Joystick',{xId:1,yId:2,joystickFlags:2}), node={transformTarget:true};
  const a=clip(curve(driver,'x',-1,1),curve(driver,'y',-1,1));
  lowerJoystickAnimationRemaps([a,clip(curve(node,'x',10,22,12)),clip(curve(node,'y',2,7))]);
  const sample=(p,t)=>curveAt(a.curves.find(c=>c.target===node&&c.property===p),t);
  assert.deepEqual([sample('x',0),sample('x',.5),sample('x',1),sample('y',0),sample('y',1)],[10,22,12,7,2]);
});
test('dynamic distance composes the target world transform then writes owner-local keys',()=>{
  const group=item(1,'Node',{parentId:0,x:100,scaleX:2}),target=item(2,'Node',{parentId:0,x:100}),
    owner={...item(3,'Node',{parentId:1,x:25}),transformTarget:true},
    constraint=item(4,'DistanceConstraint',{parentId:3,targetId:2,modeValue:2});
  const a=clip(curve(constraint,'distance',10,30),curve(target,'x',100,110));
  lowerSpatialConstraints([a],slots([group,target,owner,constraint]));
  const x=a.curves.find(c=>c.target===owner && c.property==='x');
  assert.deepEqual([curveAt(x,0),curveAt(x,.5),curveAt(x,1)],[5,12.5,20]);
  assert.equal(owner.fields.x,25);
});
test('path distance, animated geometry and orientation are sampled together',()=>{
  const shape=item(1,'Shape',{parentId:0,x:20}), rect=item(2,'Rectangle',{parentId:1,width:20,height:20}),
    owner={...item(3,'Node',{parentId:0}),transformTarget:true},follow=item(4,'FollowPathConstraint',{parentId:3,targetId:1});
  const a=clip(curve(follow,'distance',0,1),curve(rect,'width',20,40));
  lowerSpatialConstraints([a],slots([shape,rect,owner,follow]));
  const read=(p,t)=>curveAt(a.curves.find(c=>c.target===owner && c.property===p),t);
  assert.ok(Math.abs(read('x',0)-20)===10);
  assert.ok(Math.abs(read('x',1)-20)===20);
  assert.ok(Math.abs(read('rotation',0)-read('rotation',.6))>1);
  assert.equal(rect.fields.width,20);
});
test('compound clip resamples both contour geometry and descendant transforms without mutating sources',()=>{
  const root=item(1,'Node',{}),shape=item(2,'Shape',{parentId:1}),rect=item(3,'Rectangle',{parentId:2,width:20,height:20}),
    hole=item(4,'Rectangle',{parentId:2,width:2,height:2});
  const animation=clip(curve(hole,'width',2,6),curve(shape,'x',0,10));
  const sample=createShapePathSampler(root,[root,shape,rect,hole],[{animation,start:0,end:1}],{clockwise:false});
  const a=sample(0),b=sample(1);
  assert.equal(a.commands.split('M').length,3);
  assert.equal(a.commands,b.commands);
  assert.equal(b.values[0]-a.values[0],10);
  assert.notDeepEqual(b.values.slice(-8),a.values.slice(-8).map((n,i)=>n+(i%2?0:10)));
  assert.deepEqual(sample(0),a);
});
test('tile crop preserves UV proportions, hidden patches and unsliced vertical extent',()=>{
  const cuts=[item(1,'AxisX',{offset:2}),item(2,'AxisX',{offset:8}),
    item(3,'NSlicerTileMode',{patchIndex:1,style:1}),item(4,'NSlicerTileMode',{patchIndex:2,style:2})];
  const mesh=sliceImageMesh({scaleX:2,scaleY:2,originX:0,originY:0},10,10,cuts);
  assert.equal(mesh.indices.length,6*(1+3*2));
  assert.equal(Math.max(...mesh.positions.filter((_,i)=>i%2)),10);
  assert.equal(Math.max(...mesh.positions.filter((_,i)=>!(i%2))),9);
  assert.ok(Math.abs(mesh.uvs.at(-4)-.6)<1e-6);
  assert.throws(()=>sliceImageMesh({scaleX:1e6},10,10,cuts),/budget/);
});
test('trim before dash preserves offsets and validates mode, units and inverse operation domains',()=>{
  const trim=item(1,'TrimPath',{start:.2,end:.8,modeValue:1}),dash=item(2,'DashPath',{offset:3});
  const style=staticStrokeEffect([trim,dash],new Map([['board\x002',[item(3,'Dash',{length:2}),item(4,'Dash',{length:4})]]]));
  assert.deepEqual(style.dash,[2,4]);assert.equal(style.dashOffset,3);assert.equal(style.modifiers[0].end,.8);
  assert.deepEqual(riveVectorBlendMode(24),{blendMode:'multiplicative'});
  assert.deepEqual(riveVectorBlendMode(14),{blendMode:'screen'});
  assert.deepEqual(riveVectorBlendMode(15),{});
  assert.equal(arithmeticTokens(2,['input'],0,true),undefined);
  assert.equal(layoutChannelName('paddingRight',{paddingRightUnitsValue:2}),'percent.paddingRight');
  assert.equal(layoutChannelName('gridColumnSpan'),'gridColumnSpan');
});

test('vector slice guides and destination width animate together without leaking secondary samples',()=>{
  const slice=item(1,'NSlicedNode',{parentId:0,width:200,height:100,initialWidth:100,initialHeight:100}),
    left=item(2,'AxisX',{parentId:1,offset:10}),right=item(3,'AxisX',{parentId:1,offset:90}),
    shape=item(4,'Shape',{parentId:1}),rect=item(5,'Rectangle',{parentId:4,width:10,height:20,x:20,y:40});
  const animation=clip(curve(left,'offset',10,20),curve(slice,'width',200,250));
  const sample=createShapePathSampler(shape,[slice,left,right,shape,rect],[{start:0,end:1,animation}]);
  const xs=t=>sample(t).values.filter((_,i)=>i%2===0);
  assert.equal(Math.min(...xs(0)),21.25);
  assert.equal(Math.min(...xs(1)),15);
  assert.ok(Math.abs(Math.max(...xs(1))-(20+5*220/70))<.001);
  assert.equal(Math.min(...xs(0)),21.25);
  assert.equal(slice.fields.width,200);assert.equal(left.fields.offset,10);
});

test('nested affine groups invert in reverse order and reject cycles and singular factors',async()=>{
  const {numberChain}=await import('../scripts/nested-bindings.mjs');
  const row=(index,sourceName,fields={})=>({index,visit:{sourceName},fields});
  const group=row(0,'DataConverterGroup'),op=(i,t,v)=>row(i,'DataConverterOperationValue',{operationType:t,operationValue:v});
  const records=[group,row(1,'DataConverterGroupItem',{converterId:1}),row(2,'DataConverterGroupItem',{converterId:2}),
    op(3,2,3),op(4,0,4)];
  const build=()=>numberChain(records,[group,records[3],records[4]],0);
  assert.deepEqual(build().forward,['input',3,'*',4,'+']);
  assert.deepEqual(build().inverse,['input',4,'-',3,'/']);
  assert.equal(build().restore(19),5);
  records[3].fields.operationValue=0;assert.equal(build(),undefined);
  records[1].fields.converterId=0;assert.equal(build(),undefined);
});

test('dynamic trim, dash and grid placement emit distinct scalar channels on their owning nodes',async()=>{
  const {compileClip}=await import('../scripts/source-graph.mjs');
  const owner=item(1,'Shape',{}),box={...item(2,'LayoutComponent',{}),flowParticipant:true};
  const effect=(field,source,property)=>({...curve(item(3,source,{}),property,.2,.8),
    paint:{owner,index:1,kind:'stroke',field,base:.2}});
  const channels=new Map();
  const result=compileClip(clip(effect('trim.start','TrimPath','start'),effect('dash.0','Dash','length'),
    effect('dashOffset','DashPath','offset'),{...curve(item(4,'GridItemPlacement',{}),'gridRow',1,2),layoutOwner:box},
    {...curve({...item(5,'GridTrack',{trackValue:32}),gridTrackKey:'track.columns.0'},'trackValue',32,44),layoutOwner:box},
    {...curve(item(6,'LayoutComponentStyle',{paddingRightUnitsValue:2}),'paddingRight',0,25),layoutOwner:box}),
    'clip',channels,{},assert.fail);
  assert.deepEqual([...channels.values()].map(c=>[c.target,c.path,c.valueKind]),[
    ['o1','components.1.paint.stroke.trim.start','number'],['o1','components.1.paint.stroke.dash.0','number'],
    ['o1','components.1.paint.stroke.dashOffset','number'],['o2','layout.gridRow','number'],
    ['o2','layout.track.columns.0','number'],['o2','layout.percent.paddingRight','number']]);
  assert.equal(result.tracks.length,6);
  assert.ok(result.tracks.every(t=>t.keys[0].interpolation.kind==='linear'));
});

test('official motion evidence anchors the moving fixtures to the current candidate',async()=>{
  const {readFileSync}=await import('node:fs');
  const read=name=>JSON.parse(readFileSync(new URL('./evidence/'+name+'.json',import.meta.url)));
  const motion=read('spatial-motion');
  assert.equal(motion.player,read('model-routes').preview);
  assert.equal(motion.sourceDigest,read('model-coverage').sourceDigest);
  assert.deepEqual(motion.cases.map(c=>[c.id,c.frames]).sort(),[
    ['animated-masks',10],['dual-axis',18],['spatial-motion-distance',18],['spatial-motion-follow',18],
    ['timed-child-bool',20],['timed-child-number',20],['dual-collision',18],
    ['mesh-space-sliced',10],['mesh-space-cross-parent',10],['percent-layout',10],['grid-layout',10],
    ...[15,16,17,18,19,20,21,22,23,25,26,27,28].map(mode=>['paint-mix-'+mode,10])].sort());
  assert(motion.cases.every(c=>c.maxDelta>=0 && c.maxDelta<=2 &&
    [c.source,c.archive,c.raw].every(hash=>/^[0-9a-f]{64}$/.test(hash))));
});

test('Y wins a shared channel even when keyed before X',()=>{
  const driver=item(1,'Joystick',{xId:1,yId:2,joystickFlags:2}),node={transformTarget:true};
  const both=clip(curve(driver,'y',-1,1),curve(driver,'x',-1,1));
  lowerJoystickAnimationRemaps([both,clip(curve(node,'x',5,10)),clip(curve(node,'x',20,40))]);
  const written=both.curves.filter(c=>c.target===node && c.property==='x');
  assert.equal(written.length,1);
  assert.deepEqual([curveAt(written[0],0),curveAt(written[0],1)],[40,20]);
});

test('nonlinear reversals and custom formulas follow official reverseConvert order',async()=>{
  const {numberChain}=await import('../scripts/nested-bindings.mjs');
  const row=(index,sourceName,fields={})=>({index,visit:{sourceName},fields});
  const operation=(operationType,operationValue=1)=>{
    const rows=[row(0,'DataConverterOperationValue',{operationType,operationValue})];
    return numberChain(rows,rows,0);
  };
  assert.equal(operation(6,2).restore(9),3);
  assert.equal(operation(5).restore(3),9);
  assert.equal(operation(10).restore(1),Math.fround(Math.PI/2));
  assert.equal(operation(7).restore(-1),undefined);
  assert.equal(operation(16).restore(1.25),1.25);
  const records=[row(0,'DataConverterFormula'),row(1,'FormulaTokenFunction',{functionType:5}),
    row(2,'FormulaTokenInput'),row(3,'FormulaTokenOperation'),row(4,'FormulaTokenValue',{operationValue:3}),
    row(5,'FormulaTokenParenthesisClose')];
  const formula=numberChain(records,[records[0]],0);
  assert.deepEqual(formula.inverse,['input',3,'+','f5:1']);
  assert.deepEqual(formula.forward,formula.inverse);assert.equal(formula.restore(13),4);
});

test('serialized grid tracks and signed placement keyframes reach the production layout owner',async()=>{
  const {gridProbe}=await import('./fixtures/flow-probe.mjs');
  const {convert}=await import('../scripts/conversion.mjs');
  const {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS}=await import('../dist/convert/index.js');
  const out=await convert(gridProbe(),{artboard:'Panel',stateMachine:'Pose'},'MIT','2.57.1','candidate');
  const files=decodeRiveHyaArchive(out.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  const doc=JSON.parse(new TextDecoder().decode(files.find(f=>f.path==='composition.json').bytes));
  const grids=[],tracks=[];
  const visit=value=>{
    if(value && typeof value==='object'){
      if(value.dynamicGrid)grids.push(value.dynamicGrid);
      if(value.channel && Array.isArray(value.keys))tracks.push(value);
      for(const child of Object.values(value))visit(child);
    }
  };
  visit(doc);
  assert.deepEqual(grids,[{tracks:[[0,1,32],[1,1,40],[2,1,20]],cells:[[2,1,1,1]]}]);
  const samples=path=>tracks.find(t=>t.channel.endsWith(path)).keys.map(k=>k.value);
  assert.deepEqual(samples('layout.gridColumn'),[2,3,1]);
  assert.deepEqual(samples('layout.track.columns.0'),[32,64]);
});
