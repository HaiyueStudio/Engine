import test from 'node:test';
import assert from 'node:assert/strict';
import {importAnimationSource} from './helpers/private-animation-source.mjs';
const {DataBindingRuntime} = await importAnimationSource('animation/interaction/DataBindingRuntime.ts');

function fixture() {
  const bindings = [
    {id:'list',source:{mode:'explicit',instance:'owner',path:['rows']}},
    ...['slot-a','slot-b'].map(id=>({id,source:{mode:'explicit',instance:id,path:['value']},direction:'two-way'})),
  ];
  return new DataBindingRuntime({
    enums:[],converters:[],propertyGroups:[],components:[],bindings,
    models:[{id:'row',properties:[{id:'value',kind:'number',defaultValue:4},{id:'ping',kind:'trigger'}]},
      {id:'owner',properties:[{id:'rows',kind:'list',item:{kind:'model',model:'row'}},
        {id:'held',kind:'model',model:'row',nullable:true}]}],
    instances:[{id:'owner',model:'owner',scope:'default',values:{rows:[]}},
      ...['slot-a','slot-b'].map(id=>({id,model:'row',scope:'local',values:{value:7}}))],
  },{listTemplates:[{binding:'list',slots:['slot-a','slot-b']}]});
}

test('new rows own their values, follow reorder, and expire on last reference',()=>{
  const data=fixture();
  try {
    const run=fn=>data.runTransaction(fn), rows=()=>data.read('owner',['rows']);
    run(t=>{data.listInsert('owner',['rows'],0,{},t);data.listInsert('owner',['rows'],0,{value:8},t);});
    const [eight,four]=rows();
    assert.notEqual(eight,four);
    assert.equal(data.readBinding('slot-a'),8);
    assert.equal(data.readBinding('slot-b'),4);
    run(t=>{data.listMove('owner',['rows'],0,1,t);data.writeBinding('slot-a',12,t);});
    assert.equal(data.read(four,['value']),12);
    assert.equal(data.read(eight,['value']),8);
    run(t=>{data.set('owner',['held'],four,t);data.listRemove('owner',['rows'],0,t);});
    assert.equal(data.readBinding('slot-a'),8);
    assert.equal(data.read('owner',['held','value']),12);
    run(t=>{data.trigger(four,['ping'],t);data.set('owner',['held'],null,t);});
    data.advance(0);
    assert.equal(data.hasLiveRow(four),false);
    for (let n=0;n<32;n++) run(t=>{
      data.listInsert('owner',['rows'],1,{value:n},t);
      data.listRemove('owner',['rows'],1,t);
    });
    assert.equal(data.stats.instances,4);
  } finally {data.dispose();}
});

test('rejected row creation rolls back values, identities, and capacity',()=>{
  const data=fixture(), rows=()=>data.read('owner',['rows']);
  try {
    for (const invalid of [{value:'wrong'},{typo:3}]) {
      assert.throws(()=>data.runTransaction(t=>{
        data.listInsert('owner',['rows'],0,{},t);data.listInsert('owner',['rows'],1,invalid,t);
      }));
      assert.deepEqual(rows(),[]);
      assert.equal(data.stats.instances,3);
    }
    assert.throws(()=>data.runTransaction(t=>{
      for(let i=0;i<3;i++)data.listInsert('owner',['rows'],i,{value:i},t);
    }),/capacity/);
    assert.deepEqual(rows(),[]);
    const frame=data.captureFrame();
    data.runTransaction(t=>data.listInsert('owner',['rows'],0,{},t));
    const id=rows()[0];
    data.restoreFrame(frame);
    assert.deepEqual(rows(),[]);
    assert.equal(data.hasLiveRow(id),false);
  } finally {data.dispose();}
});
