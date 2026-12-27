import assert from 'node:assert/strict';
import test from 'node:test';
import {createHyaData} from '@haiyue/extensions/hya-data';
import {convert} from '../scripts/conversion.mjs';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../dist/convert/index.js';
import {riveWriter} from './fixtures/authored-control.mjs';

async function mixedList(shared = false) {
  const {record,bytes}=riveWriter();
  record('Backboard');
  for(const [id,name] of ['Thumb','Caption'].entries()){
    record('ViewModel',{name});
    record('ViewModelPropertyNumber',{name:'alpha'});
    if(shared && id===0) record('ViewModelPropertyList',{name:'children'});
    record('ViewModelInstance',{name,viewModelId:id});
    record('ViewModelInstanceNumber',{viewModelPropertyId:0,propertyValue:1});
    if(shared && id===0) record('ViewModelInstanceList',{viewModelPropertyId:1});
  }
  record('ViewModel',{name:'Root'});
  record('ViewModelPropertyList',{name:'items'});
  if(shared) record('ViewModelPropertyList',{name:'other'});
  record('ViewModelInstance',{name:'Default',viewModelId:2});
  record('ViewModelInstanceList',{viewModelPropertyId:0});
  if(shared) {
    for(const id of [0,1]) record('ViewModelInstanceListItem',{viewModelId:id,viewModelInstanceId:0});
    record('ViewModelInstanceList',{viewModelPropertyId:1});
    for(const id of [0,1]) record('ViewModelInstanceListItem',{viewModelId:id,viewModelInstanceId:0});
  }
  record('Artboard',{name:'Mixed',width:60,height:60,viewModelId:2,styleId:4});
  record('ArtboardComponentList',{parentId:0});
  record('DataBindContext',{propertyKey:800,sourcePathIds:[2,0]});
  for(const id of [0,1]) record('ArtboardListMapRule',{parentId:1,viewModelId:id,artboardId:id+1});
  record('LayoutComponentStyle',{parentId:0});
  for(const [id,name] of ['Thumb','Caption'].entries()){
    record('Artboard',{name,width:14,height:10+id*8,viewModelId:id,styleId:5});
    record('Shape',{parentId:0,x:5,y:5});
    record('DataBindContext',{propertyKey:18,sourcePathIds:[id,0]});
    record('Rectangle',{parentId:1,width:8,height:8});
    record('Fill',{parentId:1});
    record('SolidColor',{parentId:3,colorValue:id?0xffff0000:0xff0000ff});
    record('LayoutComponentStyle',{parentId:0});
  }
  return convert(Uint8Array.from(bytes),{artboard:'Mixed'},'MIT','2.57.1','candidate','webgl2',false,2);
}
test('mixed lists give a shared child separate typed row wrappers',async()=>{
  const result=await mixedList(true);
  const files=decodeRiveHyaArchive(result.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  const composition=files.find(f=>f.path==='composition.json');
  assert.ok(composition,JSON.stringify(result.report.diagnostics));
  const doc=JSON.parse(new TextDecoder().decode(composition.bytes)).parts.find(p=>p.id==='data-binding').document;
  const data=createHyaData(doc);
  try {
    const [a]=data.read('Default',['items']),[b]=data.read('Default',['other']);
    assert.notEqual(a,b);
    const shared=data.read(a,['type-0']);
    assert.equal(shared,data.read(b,['type-0']));
    data.run(w=>w.set(shared,['alpha'],.75));data.advance(0);
    assert.equal(data.read(b,['type-0','alpha']),.75);
  } finally {data.dispose();}
});
test('an empty authored list can insert two different templates, reorder them and recycle a row',async()=>{
  const result=await mixedList();
  const files=decodeRiveHyaArchive(result.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  const {parts}=JSON.parse(new TextDecoder().decode(files.find(f=>f.path==='composition.json').bytes));
  const core=parts.find(p=>p.id==='core').document;
  const host=core.nodes.find(n=>n.extensions?.listSlots).extensions;
  assert.equal(host.listCapacity,2);
  assert.deepEqual(host.listSlots.map(s=>s.template),['type-0','type-1','type-0','type-1']);
  const doc=parts.find(p=>p.id==='data-binding').document;
  const data=createHyaData(doc);
  try {
    const [a,b]=host.listSlots.map(s=>s.item);
    assert.notEqual(a,b);
    const wrappers=[a,b].map(id=>doc.instances.find(i=>i.id===id));
    assert.ok(wrappers[0].values['type-0'] && wrappers[1].values['type-1']);
    const mutate=fn=>{data.run(fn);data.advance(0);};
    assert.deepEqual(data.read('Default',['items']),[]);
    mutate(w=>{w.insert('Default',['items'],0,a);w.insert('Default',['items'],0,b);});
    assert.deepEqual(data.read('Default',['items']),[b,a]);
    mutate(w=>w.move('Default',['items'],0,1));
    mutate(w=>w.remove('Default',['items'],0));
    mutate(w=>w.insert('Default',['items'],1,a));
    assert.deepEqual(data.read('Default',['items']),[b,a]);
  } finally {data.dispose();}
});
