import assert from 'node:assert/strict';
import test from 'node:test';
import {applySimpleLayoutTransforms, needsStrokeCoverage, layoutDivider, compileVectorComponents} from '../scripts/evaluate.mjs';

test('zero-axis gradient dividers retain the centered stroke and authored ramp',()=>{
  const gradient={kind:'linear-gradient',start:[0,0],end:[40,0],stops:[0,0,0,0,0,1,0,1,0,1]};
  const stroke={lineJoin:'miter',width:2,miterLimit:4,gradient};
  const source={commands:'MLLLZ',type:'org.haiyue.vector-shape@1',stroke};
  const result=layoutDivider({width:40},source);
  assert.deepEqual(result.values,[-1,-1,41,-1,41,1,-1,1]);
  assert.deepEqual(result.fill,{...gradient,opacity:1});
  assert.equal(result.stroke,undefined);
  assert.deepEqual(layoutDivider({height:40,width:0},source).values,[-1,-1,1,-1,1,41,-1,41]);
  for(const fields of [{width:40,height:1},{width:0,height:0}])
    assert.equal(layoutDivider(fields,source),undefined);
  for(const patch of [{gradient:undefined},{dash:[2,2]},{widthTrack:{}},{lineJoin:'round'},{transformMode:'fixed'}])
    assert.equal(layoutDivider({width:40},{...source,stroke:{...stroke,...patch}}),undefined);
});

test('fixed thin segments keep their width under scaling and animation',()=>{
  const line=(scaleX,changing=false,candidate=true)=>{
    const entries=[
      ['Node',{scaleX,rotation:0.4}],
      ['Shape',{parentId:1}],
      ['PointsPath',{parentId:2,isClosed:false}],
      ['StraightVertex',{parentId:3,x:0,y:1}],
      ['StraightVertex',{parentId:3,x:24,y:1}],
      ['Stroke',{parentId:2,thickness:0.5,transformAffectsStroke:false,cap:1,join:1}],
      ['SolidColor',{parentId:6,colorValue:[0,1,0,1]}],
    ].map(([sourceName,fields],i)=>({sourceName,fields,scopeKey:'panel',componentIndex:i+1,objectId:'n'+(i+1)}));
    const components=compileVectorComponents({entries},candidate,new Map(),new Set(),true,new Set(changing?['n1']:[])).get('n2');
    assert.equal(components[0].stroke.width,0.5);
    return needsStrokeCoverage(entries[1],components);
  };
  assert.equal(line(1),true);
  assert.equal(line(-1),true);
  assert.equal(line(1.5),false);
  assert.equal(line(1,true),false);
  assert.equal(line(1,false,false),false);
});

function nestedRow({widthMode=2, heightMode=2, candidate=true}={}) {
  const entries = [];
  const add = (scopeKey, componentIndex, sourceName, fields) => {
    const entry = {scopeKey, componentIndex, objectId:scopeKey+componentIndex, sourceName, fields,
      instanceDepth:scopeKey === 'outer' ? 0 : 1, transformTarget:true};
    entries.push(entry);
    return entry;
  };
  const parent = add('outer', 1, 'LayoutComponent', {width:400,height:80,styleId:2});
  add('outer', 2, 'LayoutComponentStyle', {layoutAlignmentType:3});
  const host = add('outer', 3, 'NestedArtboardLayout', {parentId:1,width:60,height:42,
    instanceWidthScaleType:widthMode, instanceHeightScaleType:heightMode});
  const root = add('inner', 0, 'Artboard', {width:60,height:42,styleId:1});
  add('inner', 1, 'LayoutComponentStyle', {intrinsicallySizedValue:true,layoutWidthScaleType:2,layoutHeightScaleType:2});
  const row = add('inner', 2, 'LayoutComponent', {parentId:0,width:60,height:69,styleId:3});
  add('inner', 3, 'LayoutComponentStyle', {intrinsicallySizedValue:true,layoutWidthScaleType:2,layoutHeightScaleType:2,gapHorizontal:6});
  add('inner', 4, 'LayoutComponent', {parentId:2,width:40,height:32});
  add('inner', 5, 'LayoutComponent', {parentId:2,width:50,height:14});
  add('inner', 6, 'LayoutComponent', {parentId:2,width:300,height:250,styleId:7});
  add('inner', 7, 'LayoutComponentStyle', {positionTypeValue:2});
  const parentNodeByObjectId = new Map([[root.objectId,host.objectId],[host.objectId,parent.objectId]]);
  applySimpleLayoutTransforms({entries,parentNodeByObjectId},candidate);
  return {host:host.fields, root:root.fields, row:row.fields};
}

test('absolute trailing insets use the resolved fill box and ignore a stale untyped leading inset', () => {
  for (const [width,height] of [[95,95],[200,170]]) {
    const entries=[];
    const add=(sourceName,fields)=>{
      const componentIndex=entries.length;
      entries.push({objectId:String(componentIndex),scopeKey:'root',componentIndex,sourceName,fields,transformTarget:true});
      return fields;
    };
    add('Artboard',{width,height,styleId:1});
    add('LayoutComponentStyle',{paddingLeft:9,paddingRight:9,paddingTop:9,paddingBottom:9,
      paddingLeftUnitsValue:1,paddingRightUnitsValue:1,paddingTopUnitsValue:1,paddingBottomUnitsValue:1});
    const parent=add('LayoutComponent',{parentId:0,width:95,height:95,styleId:3});
    add('LayoutComponentStyle',{layoutWidthScaleType:1,layoutHeightScaleType:1});
    const child=add('LayoutComponent',{parentId:2,width:5,height:7,styleId:5});
    add('LayoutComponentStyle',{positionTypeValue:2,positionLeft:69,positionRight:3,positionRightUnitsValue:1,
      positionBottom:10,positionBottomUnitsValue:2});
    applySimpleLayoutTransforms({entries});
    assert.deepEqual([parent.width,parent.height],[width-18,height-18]);
    assert.equal(child.x,parent.width-5-3);
    assert.equal(child.y,parent.height-7-parent.height*0.1);
  }
});

test('nested layout measures hug axes before centering and clamps against the measured root', () => {
  const {host, root, row} = nestedRow();
  assert.deepEqual([host.width, host.height, host.y], [96,32,24]);
  assert.deepEqual([root.width, root.height, row.width, row.height], [96,32,96,32]);
  const fixed = nestedRow({heightMode:0}).host;
  assert.deepEqual([fixed.width, fixed.height, fixed.y], [96,42,19]);
  assert.equal(nestedRow({widthMode:0}).host.width, 60);
  assert.equal(nestedRow({candidate:false}).host.height, 42);
});

test('static line segments and layout borders use coverage without changing unsupported stroke paths', () => {
  const shape = {sourceName:'Shape'};
  const line = {commands:'MLML', stroke:{width:0.5,lineCap:'round',lineJoin:'round'}};
  const border = {commands:'MLLLZ',stroke:{width:1,lineJoin:'miter'}};
  assert.equal(needsStrokeCoverage(shape,[line]), true);
  assert.equal(needsStrokeCoverage({sourceName:'LayoutComponent'},[border]), true);
  assert.equal(needsStrokeCoverage(shape,[border]), false);
  for (const lineJoin of ['round','miter','bevel']) {
    const curve = {commands:'MCLQZ',stroke:{width:2,lineJoin}};
    assert.equal(needsStrokeCoverage(shape,[curve]),true);
    assert.equal(needsStrokeCoverage(shape,[{...curve,commands:'MCCCCZML'}]),true);
    assert.equal(needsStrokeCoverage(shape,[{...curve,commands:'MCCCCZMCL'}]),false);
    assert.equal(needsStrokeCoverage(shape,[{...curve,fill:{kind:'solid'}}]),false);
    assert.equal(needsStrokeCoverage(shape,[{...curve,commands:'MCLQ'}]),false);
    assert.equal(needsStrokeCoverage({...shape,animatedPose:true},[curve]),false);
  }
  assert.equal(needsStrokeCoverage(shape,[line,line]), false);
  assert.equal(needsStrokeCoverage(shape,[line],{kind:'mask'}), false);
  for (const extra of [{widthTrack:{}},{transformMode:'fixed'},{dash:[2,3]},{gradient:{}}])
    assert.equal(needsStrokeCoverage(shape,[{...line,stroke:{...line.stroke,...extra}}]), false);
  for (const extra of [{morph:{}},{feather:{}},{modifiers:[{}]},{commands:'MLL'}])
    assert.equal(needsStrokeCoverage(shape,[{...line,...extra}]), false);
});
