import test from 'node:test';
import assert from 'node:assert/strict';
import {converterTable,modelCallbacks} from '../scripts/live-conditions.mjs';

const row=(sourceName,fields={})=>({visit:{sourceName,neutralObjectId:sourceName},fields});
test('the group depth budget is independent of source declaration order',()=>{
  for (const forward of [false,true]) {
    const records=[];
    for (let i=0;i<34;i++) {
      if (i===(forward?33:0)) records.push(row('DataConverterBooleanNegate'));
      else records.push(row('DataConverterGroup'),row('DataConverterGroupItem',{converterId:i+(forward?1:-1)}));
    }
    const result=converterTable(records);
    if (forward) result.reverse();
    assert.deepEqual(result,[...Array(32).fill('DataConverterBooleanNegate'),...Array(2).fill('DataConverterGroup')]);
  }
});
const table=converterTable([row('DataConverterBooleanNegate'),row('DataConverterGroup'),
  row('DataConverterGroupItem',{converterId:0}),row('DataConverterGroupItem',{converterId:0}),
  row('DataConverterGroup'),row('DataConverterGroupItem',{converterId:1}),row('DataConverterGroupItem',{converterId:0}),
  row('DataConverterGroup'),row('DataConverterGroupItem',{converterId:3})]);
test('grouped boolean inverse is applied exactly once on a listener destination',()=>{
  assert.deepEqual(table,['DataConverterBooleanNegate','BooleanIdentity','DataConverterBooleanNegate','DataConverterGroup']);
  const owner=row('BindablePropertyBoolean',{propertyValue:true});
  const action=row('ListenerViewModelChange'),source={document:{models:[{properties:[]}]},entries:[]};
  const bind=(flags,converterId)=>row('DataBindContext',{flags,converterId,propertyKey:634,sourcePathIds:flags?'out':'in'});
  const parse=rows=>modelCallbacks([owner,...rows,action],source,new Map(),true,
    property=>({kind:'boolean',property,declaration:{kind:'boolean'}}),[],true,table).get(action);
  assert.equal(parse([bind(1,0)]).value,false);
  assert.equal(parse([bind(1,1)]).value,true);
  assert.equal(parse([bind(1,3)]),undefined);
  for(const [read,write,negate] of [[1,2,true],[0,2,false],[1,1,false]]) {
    const copy=parse([bind(0,read),bind(1,write)]);
    assert.equal(!!copy.from.negate,negate);
    assert.equal(!!copy.to.negate,false);
    assert.equal(copy.to.property,'out');
  }
});
