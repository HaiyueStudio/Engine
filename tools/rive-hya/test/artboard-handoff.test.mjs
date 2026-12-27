import test from 'node:test';
import assert from 'node:assert/strict';
import {createHyaData} from '@haiyue/extensions/hya-data';
import {convert} from '../scripts/conversion.mjs';
import {copyModelValues} from '../editor-kit/artboard-data.mjs';
import {liveList} from './fixtures/live-list.mjs';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../dist/convert/index.js';

async function board(order) {
  const converted=await convert(liveList(order),{artboard:'Stage'},'NOASSERTION','2.57.1','candidate');
  const files=decodeRiveHyaArchive(converted.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  const document=JSON.parse(new TextDecoder().decode(files.find(file=>file.path==='composition.json').bytes));
  const model=document.parts.find(part=>part.id==='data-binding').document;
  // Standalone HyaData accepts only the empty part namespace.
  document.parts.find(part=>part.id==='data-binding').id='';
  return {document,data:createHyaData(model)};
}
test('switching authored list order uses source identities and keeps the two models independent',async t=>{
  const a=await board([0,1]),b=await board([1,0]);
  t.after(()=>{a.data.dispose();b.data.dispose()});
  const list=['items'],owner='Default';
  const [first,second]=a.data.read(owner,list);
  const [nextSecond,nextFirst]=b.data.read(owner,list);
  const transfer=()=>{a.data.advance(0);copyModelValues(a,b);b.data.advance(0)};
  a.data.run(tx=>{tx.set(first,['alpha'],.123);tx.set(second,['alpha'],.5)});
  transfer();
  assert.deepEqual(b.data.read(owner,list),[nextFirst,nextSecond]);
  assert.equal(b.data.read(nextFirst,['alpha']),.123);
  a.data.run(tx=>{tx.move(owner,list,0,1);tx.set(first,['alpha'],.234)});
  assert.equal(b.data.read(nextFirst,['alpha']),.123);
  transfer();
  assert.deepEqual(b.data.read(owner,list),[nextSecond,nextFirst]);
  assert.equal(b.data.read(nextFirst,['alpha']),.234);
  a.data.run(tx=>tx.remove(owner,list,0));
  transfer();
  assert.deepEqual(b.data.read(owner,list),[nextFirst]);
  a.data.run(tx=>tx.remove(owner,list,0));
  transfer();
  assert.deepEqual(b.data.read(owner,list),[]);
});
test('an invalid target graph cannot partially publish an artboard handoff',async t=>{
  const a=await board([0,1]),b=await board([1,0]);
  t.after(()=>{a.data.dispose();b.data.dispose()});
  const key=b.document.parts.find(p=>p.id==='core').document.nodes[0].extensions.artboardIdentities;
  key[2].key=key[1].key;
  assert.throws(()=>copyModelValues(a,b),/Ambiguous/);
  assert.deepEqual(b.data.read('Default',['items']),['nested-instance-1','nested-instance-2']);
});

test('only a stateful root bridges different model names and cannot copy a pulse or a changed enum domain',()=>{
  function player(name,domain){
    const instance={id:name,model:name,scope:'default'};
    const properties=['enum','number','trigger','string'].map(kind=>({id:kind,kind,...(kind==='enum'&&{enum:'domain'})}));
    const document={instances:[instance],models:[{id:name,defaultInstance:name,properties}],enums:[{id:'domain',values:domain}]};
    const writes=[];
    return {writes,document:{parts:[{id:'data',extension:'org.haiyue.data-binding@1',document}]},data:{
      read:(ref,[key])=>{assert.equal(ref.id,name);assert.notEqual(key,'trigger');return {enum:0,number:12,string:'changed'}[key]},
      run:fn=>fn({set:(ref,[key],value)=>writes.push([ref.id,key,value])})
    }};
  }
  const a=player('source',[{key:'cold',value:0}]),b=player('target',[{key:'hot',value:0}]);
  copyModelValues(a,b);
  assert.deepEqual(b.writes,[]);
  copyModelValues(a,b,true);
  assert.deepEqual(b.writes,[['target','number',12],['target','string','changed']]);
});
