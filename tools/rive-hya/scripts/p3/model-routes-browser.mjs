import {captureSDK} from './sdk.js';
const output=document.querySelector('#result');
const results={};
try {
  for (const directory of await (await fetch('./cases.json')).json()) {
    const composition=await (await fetch(directory+'/composition.json')).json();
    const state=composition.parts.find(p=>p.document.stateMachines)?.document;
    results[directory]=await captureSDK({directory,properties:[],async evaluateBindings(player,data,viewport){
      const id=data?.instances[0]?.id;
      const frames=[];
      const step=async(deltaSeconds=0,input=[])=>{
        const request={sequence:frames.length+1,viewport,dpr:1,deltaSeconds,input};
        let frame;
        const deadline=performance.now()+10000;
        while(!(frame=player.advance(request)).ready) {
          if(performance.now()>=deadline) throw Error('unexpected pending '+directory);
          await new Promise(resolve=>setTimeout(resolve,10));
        }
        const rows=directory==='Rows'||directory==='Mixed'?player.data.read(id,['items']).map(ref=>{
          const type=directory==='Mixed'?['type-1','type-2'].find(t=>player.data.read(ref,[t])):null;
          return player.data.read(ref,[...(type?[type]:[]),'details','Number']);
        }):undefined;
        const extra={};
        if(directory==='Rotation') {
          extra.rotation=player.data.read(id,['rotation']);
          extra.center=['xPos','yPos'].map(p=>player.data.read(id,[p]));
        }
        if(directory==='Globals') extra.colors=data.bindings.filter(b=>b.source.path[0]==='backgroundColor')
          .map(b=>player.data.readBinding(b.id));
        if(directory==='ExitPulse') extra.labels=[['propVm2','str'],['propVm2','propVm1','str']].map(p=>player.data.read(id,p));
        if(directory==='LastRow') extra.indices=data.bindings.filter(b=>b.id.endsWith('::model-link-0'))
          .map(b=>player.data.readBinding(b.id));
        if(directory.endsWith('First')) extra.xy=['x','y'].map(k=>player.data.read(id,[k]));
        if(directory.endsWith('Timing')) extra.mix=frame.trace.machines.flatMap(m=>m.layers.map(l=>l.transitionProgress));
        if(directory==='Increment') extra.amount=player.data.read(id,['num']);
        if(directory==='Cascade') extra.amount=['num1','num2','num3'].map(k=>player.data.read(id,[k]));
        if(directory==='Stateful') extra.amount=player.data.read(id,['boundNum']);
        if(directory==='Named') extra.color=player.data.read(id,['sleeves_db_clr']);
        if(directory==='Watch') extra.events=frame.events.map(e=>e.payload?.name);
        if(directory==='TriggerWatch') extra.labels=['str1','str2'].map(k=>player.data.read(id,['vm1',k]));
        frames.push({...extra,rows,...(directory==='Copy'?{label:player.data.read(id,['result']),fill:player.data.read(id,['fill'])}:{}),...(directory==='Click'?{clicked:player.data.read(id,['rows',0,'clicked'])}:{}),states:frame.trace.machines.flatMap(m=>m.layers.map(l=>{
          const layer=state.stateMachines.find(s=>s.id===m.machine).layers.find(x=>x.id===l.layerId);
          return layer.states.find(s=>s.id===l.stateId)?.motion?.clip??null;
        })),...(directory==='StateEnter'||directory==='TransitionEnd'?{ready:player.data.read(id,['ready'])}:{})});
      };
      await step();
      if(directory==='Rotation') {
        for(let i=0;i<2;i++){
          // Hit positions are outputs of the committed pose. Advance to
          // publish the initial center and the rotated center before reuse.
          await step(.016);
          await step(.016);
          const point=frames.at(-1).center;
          for(const kind of ['pointer-down','pointer-up'])
            await step(.016,[{kind,point,pointerId:1,button:0,consumed:false}]);
        }
      } else if(directory==='LastRow'){
        for(const [from,to] of [[0,2],[2,0]]) {
          player.data.run(w=>w.move(id,['lis'],from,to));
          await step(.016);
        }
      } else if(directory==='Globals'){
        const global=data.instances.find(i=>i.scope==='global' && 'backgroundColor' in i.values);
        for(const color of [[1,0,0,1],global.values.backgroundColor]){
          player.data.run(w=>w.set(global.id,['backgroundColor'],color));
          await step(.016);
        }
      } else if(directory==='ExitPulse'){
        for(let i=0;i<12;i++) await step(.2);
      } else if(directory==='Increment'||directory==='Cascade'){
        for(let i=0;i<2;i++) {player.data.run(w=>w.trigger(id,['tri']));await step(.016);await step(.016);}
      } else if(directory==='Stateful') {
        for(const point of [[175,175],[450,450],[175,175]]) for(const kind of ['pointer-down','pointer-up'])
          await step(.016,[{kind,point,pointerId:1,button:0,consumed:false}]);
      } else if(directory.endsWith('First')) {
        player.data.run(w=>w.set(id,['x'],111));await step(.016);
        const binding=data.bindings.find(b=>b.source.path[0]==='y' && b.direction==='two-way');
        player.data.run(w=>w.setBinding(binding.id,222));await step(.016);
      } else if(directory.endsWith('Timing')) {
        await step(.05);
        const path=directory==='ListTiming'?['listProperty',0,'delay']:['icon1','delay'];
        player.data.run(w=>w.set(id,path,400));await step(.1);await step(.1);
        player.data.run(w=>w.set(id,path,0));await step(.016);
      } else if(directory==='Watch') {
        player.data.run(w=>w.trigger(id,['go']));await step(.016);await step(.016);
        player.data.run(w=>w.trigger(id,['go']));await step(.016);
      } else if(directory==='TriggerWatch') {
        for(const kind of ['pointer-down','pointer-up']) await step(.016,[{kind,point:[25,25],pointerId:1,button:0,consumed:false}]);
        await step(.016);
      } else if(directory==='Self') {
        player.data.run(w=>w.trigger(id,['tri']));
        await step(.016);await step(.016);
        player.data.run(w=>w.set(id,['num'],1));await step(.016);
        player.data.run(w=>{w.trigger(id,['tri']);w.set(id,['num'],2);});await step(.016);
        player.data.run(w=>w.set(id,['num'],2));await step(.016);
        player.data.run(w=>{w.set(id,['bol'],true);w.set(id,['str'],'next');w.set(id,['col'],[1,0,0,1]);});await step(.016);
        await step(.016);
        player.data.run(w=>w.insert(id,['lis'],0,'first'));await step(.016);await step(.016);
        player.data.run(w=>w.remove(id,['lis'],0));await step(.016);
      } else if(directory==='Named') {
        const custom=data.bindings.find(b=>b.targetPath[0]==='customProperty');
        player.data.run(w=>w.setBinding(custom.id,[1,0,0,1]));
        player.data.run(w=>w.set(id,['costume_db_bool'],true));await step(.016);await step(.016);
        player.data.run(w=>w.set(id,['expression_db_num'],2));await step(.016);await step(.016);
        player.data.run(w=>w.set(id,['costume_db_bool'],false));await step(.016);await step(.016);
      } else if (directory==='Click'||directory==='Copy') {
        for(const kind of ['pointer-down','pointer-up']) await step(.016,[{kind,point:[15,15],pointerId:1,button:0,consumed:false}]);
      } else if(directory==='Mixed' || directory==='Rows'){
        const row=(type,Number)=>{
          const fields={details:{Number,Color:[1,0,0,1],String:'test'}};
          return directory==='Mixed'?{template:'type-'+type,fields}:fields;
        };
        for(const apply of [
          w=>{w.insert(id,['items'],0,row(1,7));w.insert(id,['items'],1,row(2,12));},
          w=>w.move(id,['items'],0,1),
          w=>w.set(id,['items',0],row(1,8)),
          w=>w.remove(id,['items'],0),
          w=>w.insert(id,['items'],1,row(2,10))
        ]) {player.data.run(apply);await step(.016);}
      } else if(directory!=='Cycle'){
        player.data.run(w=>directory==='Early'?w.set(id,['armed'],true):w.trigger(id,['go']));
        await step(.016);
        await step(.016);
        if(directory==='Pair') player.data.run(w=>w.trigger(id,['other']));
        await step(.1);
      }
      return frames;
    }},[],{});
  }
} catch(e) {results.error=String(e.stack??e);}
output.textContent=JSON.stringify(results);
output.dataset.status='captured';
