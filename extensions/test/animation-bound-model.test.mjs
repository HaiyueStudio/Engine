import assert from 'node:assert/strict';
import test from 'node:test';
import {loadStateMachineV2Modules} from './state-machine-v2-parity-fixture.mjs';
import {dataBindingFixture,loadG07Modules} from './data-binding-parity-fixture.mjs';

test('a bound duration preserves progress, rolls back a pending mix and can complete immediately',async()=>{
  const {runtime}=await loadStateMachineV2Modules();
  const clips=['a','b'].map(id=>({id,duration:1,tracks:[]}));
  const states=clips.map(({id})=>({id,motion:{kind:'clip',clip:id,playback:'one-shot',speed:1}}));
  const transitions=[
    {id:'initial',from:'@entry',to:'a',duration:0,conditionGroups:[]},
    {id:'blend',from:'a',to:'b',duration:0,conditionGroups:[]},
  ];
  const layer={id:'layer',order:0,states,transitions};
  const inputs=[{id:'delay',type:'number',defaultValue:100}];
  const document={channels:[],clips,stateMachines:[{id:'M',layers:[layer],inputs}]};
  const timing={layer:'layer',transition:'blend',input:'delay',scale:0.001};
  const create=durationInputs=>new runtime.HyaStateMachineRuntimeV2(document,'M',{durationInputs});
  for(const invalid of [[timing,timing],[{...timing,input:'missing'}],[{...timing,scale:-1}]])
    assert.throws(()=>create(invalid),{code:'E_STATE_MACHINE_RUNTIME_INPUT'});
  const player=create([timing]);
  try {
    player.update(.05);
    assert.equal(player.trace.layers[0].transitionProgress,.5);
    player.setNumber('delay',400);
    const staged=player.prepareFrame(.1);
    assert(Math.abs(player.trace.layers[0].transitionProgress-.75)<1e-8);
    player.rollbackPreparedFrame(staged);
    player.update(.1);
    assert(Math.abs(player.trace.layers[0].transitionProgress-.75)<1e-8);
    player.setNumber('delay',0);
    player.update(0);
    const end=player.trace.layers[0];
    assert.equal(end.stateId,'b');
    assert.equal(end.transitionId,null);
  } finally {player.dispose();}
});

test('list changes follow committed structure once per advance and per source instance',async()=>{
  const {runtime}=await loadG07Modules();
  const document=dataBindingFixture();
  document.bindings=['root-local','root-global'].map(instance=>({
    id:instance,source:{instance,mode:'explicit',path:['items']},
    target:'machine',targetPath:['changed'],direction:'read'
  }));
  const model=new runtime.DataBindingRuntime(document,{frameConverters:true});
  const check=expected=>{
    const batch=model.advance(0,'prepare');
    for(let i=0;i<2;i++){
      assert.equal(model.readBindingFrame('root-local',[],0),expected);
      assert.equal(model.readBindingFrame('root-global',[],0),false);
    }
    model.publishPreparedAdvance(batch);
  };
  const change=(op,args,expected,rollback=false)=>{
    const transaction=model.beginTransaction();
    model[op]('root-local',['items'],...args,transaction);
    if(rollback) model.rollback(transaction);
    else model.commit(transaction);
    check(expected);
    check(false);
  };
  try {
    check(false);
    change('listInsert',[1,'item-2'],true);
    change('listMove',[1,1],false);
    change('listMove',[1,0],false,true);
    change('listMove',[1,0],true);
    change('listRemove',[0],true);
  } finally {model.dispose();}
});
