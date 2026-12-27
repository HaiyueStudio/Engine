import {captureSDK} from './sdk.js';
import {captureOfficial} from './official.mjs';
import {createArtboardSlot} from './slot.mjs';
import {createPackageResources} from './package-resources.mjs';
const result=document.querySelector('#result'),failures=[],checks={};
rive.RuntimeLoader.setWasmUrl('./rive.wasm');
rive.RuntimeLoader.setWasmFallbackUrl(null);
async function test(id,fn){
 try {checks[id]=await fn();}catch(e){failures.push([id,String(e.stack??e).slice(0,800)])}
}
const assert=(value,msg)=>{if(!value)throw Error(msg)};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function commit(p) {
 const frame=p.advance({sequence:p.lastFrame.sequence+1,deltaSeconds:0,viewport:[96,96],dpr:1});
 assert(frame.ready,'uncommitted writes');
}
let leases=0;
const delivery={resources:{dataPort:{async acquire(kind,key){
 const id=key.split('/')[0],composition=await (await fetch(id+'/composition.json')).json();
 leases++;
 const manifest=await (await fetch(id+'/manifest.json')).json();
 const resources=createPackageResources(manifest,composition.parts.find(p=>p.id==='core').document,new URL(id+'/',location.href));
 return {value:{composition,resources},release(){leases--;assert(!resources.stats.leases,'resource leak')}};
}}}};
async function slotTest(id,fn){
 await test(id,async()=>{
 const create=()=>createArtboardSlot(delivery,{viewport:[96,96],mode:'evaluate',frameTrace:true,host:{
 capabilities:new Set(['org.haiyue.animation-core@1','org.haiyue.vector-shape@1','org.haiyue.animation-state-machine@2','org.haiyue.data-binding@1','org.haiyue.interaction@1','org.haiyue.layout-2d@1']),
 invalidate(){},diagnostic(){} }});
 const slot=create(), child=create();
 try{return await fn(slot,child)}finally{child.dispose();slot.dispose();assert(leases===0,'lease leak')}
 });
}
function write(p,key,value) {
 const root=p.document.parts.find(d=>d.id==='data-binding').document.models[0].defaultInstance;
 p.data.run(tx=>tx.set(root,[key],value));commit(p);
}
await slotTest('external-model',async (parent,child)=>{
 const id='databind_external_artboard_main',host=await parent.replace(id);
 write(host,'ab','databind_external_artboard_child');
 const external=await child.sync(host,'ab');
 write(external,'label','foreign label');
 write(host,'child',null);
 assert(await child.sync(host,'ab')===external,'lost external model after unlink');
 const next=await parent.replace(id+'/other');
 write(next,'child','nested-instance-1');
 assert(await child.sync(next,'ab')===external && external.data.read('Instance',['label'])==='foreign label','host stole foreign model');
 assert(next.data.read('Instance',['child','label'])==='local','foreign write leaked to local child');
 write(next,'ab','');await child.sync(next,'ab');
 assert(!child.player&&external.status==='disposed','stale external model');
 return true;
});
await slotTest('stateful-swap',async (parent,child)=>{
 const host=await parent.replace('stateful_artboard_swap');
 const mount=id=>{write(host,'buttonArtboard',id);return child.sync(host,'buttonArtboard')};
 const a=await mount('Button');
 write(a,'label','Changed');write(a,'count',42);write(a,'clicked',true);
 write(a,'tint',[.25,.5,1,1]);write(a,'mood',2);
 const b=await mount('StrokedButton');
 const read=(p,k)=>p.data.read(p.document.parts.find(d=>d.id==='data-binding').document.models[0].defaultInstance,[k]);
 assert(read(b,'count')===42&&read(b,'label')==='Changed'&&read(b,'clicked')===true,'stateful root not transferred');
 assert(read(b,'mood')===2&&same(read(b,'tint'),[.25,.5,1,1])&&read(b,'strokeWidth')===0,'incompatible defaults');
 write(b,'strokeWidth',3);write(b,'count',53);
 const c=await mount('Button');
 assert(read(c,'count')===53&&read(c,'label')==='Changed'&&a.status==='disposed'&&b.status==='disposed','stateful round trip');
 return true;
});
await slotTest('authored-and-live',async slot=>{
 const first=await slot.replace('forward'),data=first.data;
 const list=['items'],items=data.read('Default',list);
 data.run(tx=>{tx.set(items[0],['alpha'],.456);tx.move('Default',list,0,1);
 tx.insert('Default',list,1,{alpha:.875,tint:[1,1,0,1]})});
 commit(first);
 const values=d=>d.read('Default',list).map(item=>d.read(item,['alpha']));
 const before=values(data),next=await slot.replace('reverse');
 const after=values(next.data);
 assert(same(before,after)&&after[1]===.875&&after[2]===.456,JSON.stringify({before,after}));
 assert(next.data.read('Default',list)[0]==='nested-instance-1','B was rebound by offset');
 assert(same(values((await slot.replace('forward')).data),before),'round trip changed data');
 return after;
});
await slotTest('nested',async slot=>{
 const id='virtualized_artboard_databound_children',a=await slot.replace(id);
 const advance=(p,dt)=>p.advance({sequence:p.lastFrame.sequence+1,deltaSeconds:dt,viewport:[500,250],dpr:1});
 advance(a,.125);advance(a,.125);
 const before=a.lastFrame.trace.machines;
 const b=await slot.replace(id+'/other');
 const after=b.lastFrame.trace.machines;
 assert(before[0].layers.length>1 && same(before,after),JSON.stringify([before,after]));
 return before[0].layers;
});
await slotTest('live-list-reuse',async slot=>{
 const id='list_row_reuse',a=await slot.replace(id);
 const items=a.data.read('Default',['items']),hosts=a.data.read('Default',['hosts']);
 const tag=a.data.read(hosts[0],['tags'])[0];
 a.data.run(tx=>{tx.set(tag,['n'],41);tx.set(items[0],['flag'],true);tx.move('Default',['items'],0,1);tx.move('Default',['hosts'],0,1)});
 commit(a);
 const b=await slot.replace(id+'/other');
 assert(b.data.read('Default',['items',1,'flag'])===true && b.data.read('Default',['hosts',1,'tags',0,'n'])===41,'nested list data lost');
 return true;
});
await slotTest('recycled-transition',async slot=>{
 const a=await slot.replace('list_row_reuse');
 const model=a.document.parts.find(p=>p.id==='data-binding').document;
 const port=model.bindings.find(b=>b.source.path.at(-1).endsWith('::hovered')).source;
 const step=dt=>a.advance({sequence:a.lastFrame.sequence+1,deltaSeconds:dt,viewport:[200,400],dpr:1});
 a.data.run(tx=>tx.set(port.instance,port.path,true));step(.1);
 const progress=a.lastFrame.trace.machines[0].layers[1].transitionProgress;
 assert(progress>0&&progress<1,'row was not mixing '+JSON.stringify(a.lastFrame.trace.machines));
 a.data.run(tx=>{tx.remove('Default',['items'],0);tx.insert('Default',['items'],0,{n:4,flag:false})});
 step(.016);step(.016);
 assert(!a.data.read(port.instance,port.path)&&a.lastFrame.trace.machines[0].layers[1].transitionId===null,'row inherited hover');
 return {progress,reset:true};
});
await slotTest('handoff',async slot=>{
 const a=await slot.replace('a');
 const state=a.document.parts.find(p=>p.id==='data-binding').document;
 const port=state.bindings.find(p=>p.source.path.at(-1)==='slot-level');
 if(port)a.data.run(tx=>tx.set(port.source.instance,port.source.path,8));
 const advance=(p,dt)=>p.advance({sequence:p.lastFrame.sequence+1,deltaSeconds:dt,viewport:[96,96],dpr:1});
 advance(a,.13);advance(a,.07);
 const before=a.lastFrame.trace.machines;
 let rejected=false;
 try{await a.seekFrom(a)}catch{rejected=true}
 assert(rejected,'self handoff accepted');
 const b=await slot.replace('b');
 assert(before[0].layers.some(l=>l.transitionProgress>0&&l.transitionProgress<1),'expected a live transition '+JSON.stringify(before));
 assert(same(before,b.lastFrame.trace.machines),'machine handoff '+JSON.stringify([before,b.lastFrame.trace.machines]));
 advance(b,.1);
 assert(b.lastFrame.trace.machines[0].layers[0].transitionProgress>before[0].layers[0].transitionProgress,'mix did not resume');
 return {port:!!port,before};
});
for(const [directory,artboard,stateMachine] of [['list_row_reuse','Main','Main Machine'],['virtualized_artboard_databound_children','Main','State Machine 1']]){
 await test(directory,async()=>{
 const list=directory==='list_row_reuse';
 const asset={id:directory,directory,properties:[],selection:{artboard,stateMachine},...(list&&{scalarProbe:{listPath:['items'],fields:{flag:'boolean',n:'number'}}})};
 if(!list)asset.artboardField='ab';
 const steps=(list?[null,{row:0,field:'flag',value:true},{swap:true},{retained:true,field:'flag',value:false},{swap:true},
   {replaceRows:[1,2]},null,{retained:true,field:'n',value:6},null,{row:0,field:'n',value:7},null]
   :[undefined,undefined,3,1,undefined,undefined,undefined,undefined,undefined,undefined,undefined])
   .map((op,i)=>({id:String(i),dt:!list&&i>=4?.1:1/60,...(list?{scalarEdit:op}:{portraitEdit:op})}));
 const measure=(bytes,w,h,kind,format)=>{
 const copy=new Uint8Array(bytes);
 if(format?.startsWith('bgra'))for(let i=0;i<copy.length;i+=4){const temp=copy[i];copy[i]=copy[i+2];copy[i+2]=temp}
 return copy;
 };
 const ref=await captureOfficial(asset,steps,measure),sdk=await captureSDK(asset,steps,measure);
 assert(!ref.error&&!sdk.error&&!sdk.errors.length&&!ref.errors.length,JSON.stringify([ref.error,sdk.error,ref.errors,sdk.errors]));
 assert(sdk.observations.length===steps.length&&ref.observations.length===steps.length,'missing frames');
 return ref.observations.map((frame,i)=>{
 const actual=sdk.observations[i];assert(same(frame.scalarRows,actual.scalarRows),'wrong row data '+JSON.stringify([i,frame.scalarRows,actual.scalarRows]));
 let max=0,failed=0,first;assert(frame.image.length===actual.image.length,'wrong dimensions');
 for(let j=0;j<frame.image.length;j++){
 const delta=Math.abs(frame.image[j]-actual.image[j]);max=Math.max(max,delta);
 if(delta>2){failed++;first??=[j,frame.image[j],actual.image[j]]}
 }
 if(failed)failures.push([directory,i,max,failed,first]);
 return {max,failed,rows:actual.scalarRows};
 });
 });
}
result.textContent=JSON.stringify({checks,failures});result.dataset.status='captured';
