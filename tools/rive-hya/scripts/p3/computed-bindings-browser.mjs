import {captureSDK} from './sdk.js';
import {DataBindingRuntime} from './DataBindingRuntime.js';
const output=document.querySelector('#result');
const results={formulas:0,totals:0,values:[],differences:[]};
try {
  results.playback={};
  for(const directory of ['stateful_multi_property','data_binding_test','data_viz_demo','data_converter_to_number']) {
    results.playback[directory]=await captureSDK({directory,properties:[],async evaluateBindings(player,data,viewport) {
      const id=data.instances[0].id, chart=directory==='data_viz_demo', values=[];
      for(let i=0;i<3;i++) {
        if(chart && i) player.data.run(writer=>writer.set(id,['item1','value'],i===1?25:75));
        const request={sequence:i+1,viewport,dpr:1,deltaSeconds:1/60,input:[]};
        const end=performance.now()+10000;
        while(!player.advance(request).ready) {
          if(performance.now()>end) throw Error('Pending '+directory);
          await new Promise(r=>setTimeout(r,10));
        }
        values.push(chart?player.data.read(id,['totalValueItems']):true);
      }
      return values;
    }},[],{});
  }
  // Validate HYA-specific mount addresses independently from the two
  // side-by-side runtime comparisons below.
  const load=async name=>(await fetch('./'+name+'.json')).json();
  const mounts=await load('stateful_multi_property');
  const owner=new DataBindingRuntime(mounts);
  const changes={btn1Clip:true,btn2Clip:false,btn1Label:'left',btn2Label:'right',
    btn1Count:13,btn2Count:17,btn1Tint:[1,0,0,1],btn2Tint:[0,0,1,1],btn1Display:1,btn2Display:0};
  owner.runTransaction(tx=>{
    for(const [key,value] of Object.entries(changes)) owner.set(mounts.instances[0].id,[key],value,tx);
  });
  owner.advance();
  results.ports=0;
  const targets=[...new Set(mounts.bindings.filter(b=>b.targetPath[0]==='componentProperty').map(b=>b.target))];
  for(const b of mounts.bindings) {
    const key=b.source.path[0], value=owner.readBinding(b.id);
    const mount=b.targetPath[0]==='componentProperty' ? targets.indexOf(b.target) :
      targets.findIndex(t=>b.target.split('::')[0]===t.split('::')[0]);
    if(!key.startsWith('btn'+(mount+1)) || JSON.stringify(changes[key])!==JSON.stringify(value))
      results.differences.push({key,mount,value});
    results.ports++;
  }
  owner.dispose();
  const labels=await load('data_converter_to_number');
  const formatted=new DataBindingRuntime(labels);
  const labelChanges={bool:true,num:42,col:[1,0,0,1],str:'25.75 units',enu:1};
  formatted.runTransaction(tx=>{
    for(const [key,value] of Object.entries(labelChanges)) formatted.set(labels.instances[0].id,[key],value,tx);
  });
  formatted.advance();
  const expectedValues={bool:'1',num:'42',col:'4294901760',str:'25.75',enu:'1'};
  results.prefixes=0;
  for(const b of labels.bindings.filter(b=>b.converter)) {
    const key=b.source.path[0], value=formatted.readBinding(b.id);
    if(!value.endsWith(': '+expectedValues[key])) results.differences.push({key,value});
    results.prefixes++;
  }
  formatted.dispose();
  rive.RuntimeLoader.setWasmUrl('./rive.wasm');
  const rt=await rive.RuntimeLoader.awaitInstance();
  for(const name of ['data_binding_test','data_viz_demo']) {
    const data=await (await fetch('./'+name+'.json')).json();
    const hya=new DataBindingRuntime(data,{frameConverters:true});
    const loader=new rt.CustomFileAssetLoader({loadContents(){return false;}});
    const file=await rt.load(new Uint8Array(await (await fetch('./'+name+'.riv')).arrayBuffer()),loader,false);
    const board=file.artboardByIndex(0);
    const vm=file.defaultArtboardViewModel(board).defaultInstance();
    const machine=new rt.StateMachineInstance(board.stateMachineByIndex(0),board);
    machine.bindViewModelInstance(vm);
    try {
      const formula=name==='data_binding_test';
      const path=formula?['formula_input']:['item1','value'];
      for(const input of formula?[1.1,2,3]:[25,75,12]) {
        vm.number(path.join('/')).value=input;
        hya.runTransaction(tx=>hya.set(data.instances[0].id,path,input,tx));
        for(let n=0;n<(formula?2:64);n++) {
          machine.advanceAndApply(1/60);
          board.advance(1/60);
          hya.advance(1/60);
        }
        if(formula) {
          for(const [index,binding] of data.bindings.entries()) {
            const run=board.textRun('result-run-'+(index+1));
            const expected=run?.text,actual=hya.readBinding(binding.id);
            if(expected!==actual) results.differences.push({index,input,expected,actual});
            results.formulas++;
          }
        } else {
          for(const key of ['totalValueItems','totalPercentageItems',...Array.from({length:6},(_,i)=>'item'+(i+1)+'/percentage')]) {
            const expected=vm.number(key).value,actual=hya.read(data.instances[0].id,key.split('/'));
            if(expected!==actual) results.differences.push({key,input,expected,actual});
          }
          results.values.push(hya.read(data.instances[0].id,['totalValueItems']));
          results.totals++;
        }
      }
    } finally {
      hya.dispose();machine.delete();board.delete();file.unref();loader.delete();
    }
  }
} catch(e) {results.error=String(e.stack??e);}
output.textContent=JSON.stringify(results);
output.dataset.status='captured';
