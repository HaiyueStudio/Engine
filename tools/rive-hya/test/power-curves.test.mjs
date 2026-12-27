import test from 'node:test';
import assert from 'node:assert/strict';
import {riveWriter} from './fixtures/authored-control.mjs';
import {readFrozenRiv} from '../dist/import/read-riv.js';
import {RIVE_IMPORT_HARD_LIMITS} from '../dist/import/index.js';
import {scriptPrograms} from '../scripts/live-conditions.mjs';
import {preparePowerCurves,lowerPowerBindings} from '../scripts/power-curves.mjs';

function parse(build) {
  const {record,bytes}=riveWriter();
  record('Backboard');
  build(record);
  return readFrozenRiv(Uint8Array.from(bytes),RIVE_IMPORT_HARD_LIMITS,{});
}

test('file-level interpolator inputs stop at a foreign record and reserve no board slot',()=>{
  const number=record=>record('ScriptInputNumber',{name:'power',propertyValue:1});
  const start=record=>record('ScriptedInterpolator',{scriptAssetId:0});
  parse(record=>{
    start(record);number(record);
    record('DataBindContext',{sourcePathIds:[0,1],propertyKey:243});
    number(record);
    record('Artboard',{width:100,height:100});
    record('Node',{parentId:0});record('Node',{parentId:1});
  });
  assert.throws(()=>parse(number),/outside an artboard/);
  assert.throws(()=>parse(record=>{start(record);record('ViewModel',{name:'VM'});number(record);}),/outside an artboard/);
});

test('local keyframe interpolators reserve CoreContext ids but cannot parent nodes',()=>{
  for(const name of ['ScriptedInterpolator','CubicEaseInterpolator','ElasticInterpolator']) {
    const hierarchy=(record,parentId)=>{
      record('Artboard',{width:100,height:100});
      record(name);record('Node',{parentId:0});record('Node',{parentId});
    };
    parse(record=>hierarchy(record,2));
    assert.throws(()=>parse(record=>hierarchy(record,1)),e=>e.code==='E_RIVE_REFERENCE_INVALID');
  }
});

function rows(...specs){
  return specs.map(([sourceName,fields={}],index)=>({index,visit:{sourceName,neutralObjectId:'r'+index},fields}));
}
test('author names, method mask and a Luau prefix cannot grant interpolation',async()=>{
  const records=rows(['ScriptAsset',{name:'powered',serializedImplementedMethods:512}],
    ['FileAssetContents',{bytes:{base64:Buffer.from([0,7,3,10,5,112,111,119,101,114]).toString('base64')}}]);
  assert.equal((await scriptPrograms(records)).size,0);
});

test('file interpolation id, local slot and parameter owner remain independent',()=>{
  const records=rows(['ScriptAsset'],['CubicEaseInterpolator'],['ScriptedInterpolator'],
    ['ScriptInputNumber',{name:'power',propertyValue:2}],
    ['DataConverterRangeMapper',{interpolationType:5,interpolatorId:1,minInput:0,maxInput:100,minOutput:0,maxOutput:100}],
    ['Artboard'],['ScriptedInterpolator'],['ScriptInputNumber',{name:'power',propertyValue:3}],
    ['Node'],['DataBindContext',{converterId:0,propertyKey:14,sourcePathIds:{type:'bytes',base64:'AAA='}}]);
  const entries=[5,6,7,8].map((i,componentIndex)=>({componentIndex,instanceDepth:0,objectId:'r'+i,
    sourceObjectId:'r'+i,fields:records[i].fields,transformTarget:i===8}));
  const hierarchy={entries,artboardObjectId:'r5',viewModels:{
    contextForArtboard:()=>({modelId:0,propertyNames:['x']}),instancesForModel:()=>[]}};
  hierarchy.powerCurves=preparePowerCurves(records,new Map([[0,{kind:'power-expression',power:'power'}]]),hierarchy);
  const source={document:{components:[],models:[{id:'m',properties:[{id:'x',kind:'number'}]}],bindings:[],instances:[]}};
  lowerPowerBindings(records,hierarchy,new Map(entries.entries()),source,new Set());
  assert.equal(entries[1].powerExpression.power,3);
  assert.equal(entries[3].powerCurve.power,2);
  assert.equal(entries[3].powerCurve.axis,1);
  assert.deepEqual(source.document.bindings[0].source.path,['x']);
});
