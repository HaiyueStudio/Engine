import {test} from 'node:test';
import assert from 'node:assert/strict';
import {lowerConvertedText,textConverter} from '../scripts/converted-text.mjs';

const row=(name,fields={})=>({visit:{sourceName:'DataConverter'+name},fields});
const item=converterId=>row('GroupItem',{converterId});
test('an existing collection counter retains sole ownership of its text destination',()=>{
  const owner={visit:{neutralObjectId:'run',sourceName:'TextValueRun'},fields:{}};
  const binding={visit:{neutralObjectId:'bind',sourceName:'DataBindContext'},
    fields:{converterId:0,propertyKey:268,sourcePathIds:{type:'bytes',base64:'AAA='}}};
  const text={objectId:'label',sourceObjectId:'label',componentIndex:0,fields:{}};
  const run={objectId:'run',sourceObjectId:'run',sourceName:'TextValueRun',fields:{parentId:0,text:'0'}};
  const slots=new Map([[0,text],[1,run]]);
  const context={modelId:0,propertyNames:['value']};
  const previous={direction:'read',target:'label',targetPath:['components','0','text','value']};
  const document={models:[{id:'M',properties:[{id:'value',kind:'string'}]}],
    instances:[{id:'I',model:'M',values:{value:'0'}}],converters:[],bindings:[previous]};
  const state={artifacts:[{id:'data',capability:'data-binding',document}],coverageByObjectId:new Map(),featureLedger:[]};
  const lower=()=>lowerConvertedText([row('ToString'),owner,binding],
    {bindingScopes:[{prefix:'',slots,context}]},new Map([['label',{}]]),state);
  lower();
  assert.deepEqual(document.bindings,[previous]);
  assert.equal(state.coverageByObjectId.has('bind'),false);
  document.bindings.length=0;
  lower();
  assert.equal(document.bindings[0]?.id,'bind');
  assert.equal(state.coverageByObjectId.has('bind'),true);
});
const number=row('ToString',{flags:3});
const length=row('ListToLength');
test('typed text conversion follows converter indices, preserving group order and numeric rounding',()=>{
  const compile=textConverter([number,length,row('Group'),item(1),item(0),row('Group'),item(2)]);
  assert.deepEqual(compile(0,'number'),[{op:'custom',protocol:'org.haiyue.formula-f32',port:'format',arguments:{decimals:0}}]);
  assert.deepEqual(compile(3,'list'),[{op:'list-length'},{op:'to-string',decimals:0}]);
  assert.equal(compile(1,'list'),undefined);
  assert.equal(compile(2,'number'),undefined);
  assert.deepEqual(compile(0,'string'),[{op:'to-string'}]);
});
test('boolean text uses Rive digits and list lengths support authored decimal precision',()=>{
  const compile=textConverter([row('BooleanNegate'),row('ToString',{flags:1,decimals:2}),
    length,row('Group'),item(0),item(1),row('Group'),item(2),item(1)]);
  assert.deepEqual(compile(3,'boolean'),[{op:'boolean-not'},{op:'to-number'},{op:'to-string'}]);
  assert.deepEqual(compile(4,'list'),[{op:'list-length'},{op:'to-string',decimals:2}]);
  assert.deepEqual(textConverter([row('ToString')])(0,'integer'),[{op:'to-string',decimals:6}]);
  assert.deepEqual(textConverter([row('ToString',{flags:7})])(0,'integer'),[
    {op:'to-string',decimals:0},{op:'custom',protocol:'org.haiyue.text-filter',port:'thousands',arguments:{}}
  ]);
});
test('cyclic, missing, unsupported and lossy formatter chains never publish partial text',()=>{
  for(const group of [[item(2)],[item(1),item(3)],[item(1),item(99)],[item(0),item(1)],[]]) {
    const compile=textConverter([number,length,row('Group'),...group,row('Interpolator')]);
    assert.equal(compile(2,'list'),undefined);
  }
  for (const fields of [{flags:8},{flags:-1},{flags:3,decimals:21}])
    assert.equal(textConverter([row('ToString',fields)])(0,'number'),undefined);
  assert.deepEqual(textConverter([row('ToString',{flags:3,decimals:2})])(0,'number'),
    [{op:'custom',protocol:'org.haiyue.formula-f32',port:'format',arguments:{decimals:2}},{op:'remove-trailing-zeros'}]);
});

test('index formula defaults an omitted token to one and requires a string conversion',()=>{
  const token=(name,fields={})=>({visit:{sourceName:'FormulaToken'+name},fields});
  const compile=textConverter([row('Formula'),token('Input'),token('Operation',{operationType:2}),
    token('Value',{operationValue:100}),token('Operation'),token('Value'),row('ToString',{flags:3}),
    row('Group'),item(0),item(1)]);
  assert.equal(compile(0,'integer'),undefined);
  const chain=compile(2,'integer');
  assert.deepEqual(chain[0].tokens.map(t=>t.value),['input',100,'*',1,'+']);
  assert.deepEqual(chain[1],{op:'to-string',decimals:0});
});
