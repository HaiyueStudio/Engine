// Behavioural comparison on the original Rive file and the installed HYA package.
// Keep the two renderer histories separate when deciding which branch is active.
import {captureSDK} from './sdk.js';
import {captureOfficial} from './official.mjs';
rive.RuntimeLoader.setWasmUrl('./rive.wasm');
rive.RuntimeLoader.setWasmFallbackUrl(null);
const samples = [
  ['solo_index_test','Main','State Machine 1',['index'],
    [null,1,2,3,-1,-0.5,-0.49,0.5,1.5,0,2,99,1,-2,2,0].map(index=>index===null?{}:{index})],
  ['solo_nested_layout_switch','Main','State Machine 1',['index'],[{}, {index:1},{index:0}]],
  ['collapsable_data_binding','Main','State Machine 1',['soloIndex'],[{}, {soloIndex:1},{soloIndex:0}]],
  ['collapsed_nested_databind','host','SM',['neckY','deepY','feed','echo','soloIndex'],
    Array.from({length:30},(_,i)=>({0:{feed:55},10:{soloIndex:1},20:{soloIndex:0}}[i]??{}))],
  ['data_bind_solo','values-to-solos','State Machine 1',['num','str'],Array.from({length:11},()=>({}))],
  ['layout_solos','Main','State Machine 1',['states'],Array.from({length:12},(_,i)=>({states:i%11}))],
];
function measure(bytes,w,h,kind,format='straight-rgba') {
  if(w!==256 || h!==256 || bytes.length!==4*w*h) throw Error('Invalid readback');
  const rgba = new Uint8Array(bytes);
  for(let i=0;i<bytes.length;i+=4) {
    const alpha = format==='straight-rgba'?bytes[i+3]/255:1;
    for(let c=0;c<3;c++) rgba[i+c]=Math.round(bytes[i+(format.startsWith('bgra')?2-c:c)]*alpha);
  }
  return rgba;
}
async function hash(data) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),v=>v.toString(16).padStart(2,'0')).join('');
}
const rows={};
for(const [directory,artboard,stateMachine,fields,commands] of samples) {
  const entry=rows[directory]={};
  try {
    const steps=commands.map((values,i)=>({id:String(i),values,input:[],actions:[],viewport:[256,256],dpr:1,
      dt:directory==='collapsed_nested_databind'?0.016:!i?0:directory==='data_bind_solo'?0.1:1/60}));
    const asset={directory,id:directory,selection:{artboard,stateMachine},properties:fields,inspect:true};
    const sdk=await captureSDK(asset,steps,measure);
    if(sdk.error||sdk.errors.length||sdk.leases||sdk.cacheEntries||sdk.observations.length!==steps.length)
      throw Error(JSON.stringify([sdk.error,sdk.errors,sdk.leases,sdk.cacheEntries]));
    const enumCase=directory==='layout_solos';
    const officialSteps=enumCase?steps.map(step=>({...step,values:{},actions:[
      {id:step.id,kind:'data-mutation',payload:{path:'states',value:step.values.states}}]})):steps;
    const ref=await captureOfficial({...asset,properties:fields.filter(k=>k!=='str'&&k!=='states')},officialSteps,measure);
    if(ref.error||ref.errors.length||ref.observations.length!==steps.length)
      throw Error(JSON.stringify([ref.error,ref.errors]));
    const frames=entry.frames=[];
    for (const [i,r] of ref.observations.entries()) {
      const h=sdk.observations[i];
      const riveValues={...r.values};
      if (fields.includes('str')) riveValues.str=r.model?.str;
      if (enumCase) {
        if(r.actions[0]?.outcome!=='written') throw Error('Rive enum write unavailable');
        riveValues.states=r.actions[0].value;
      }
      let max=0,failedPixels=0;
      for(let j=0;j<h.image.length;j+=4) {
        let delta=0;
        for(let k=j;k<j+4;k++) delta=Math.max(delta,Math.abs(h.image[k]-r.image[k]));
        if(delta>2)failedPixels++;
        max=Math.max(max,delta);
      }
      const rive=await hash(r.image), hya=await hash(h.image);
      const first=(field,value)=>{const match=frames.findIndex(f=>f[field]===value);return match===-1?i:match};
      frames.push({step:i,dt:steps[i].dt,input:steps[i].values,riveValues,hyaValues:h.values,
        differentValues:fields.filter(k=>riveValues[k]!==undefined && (typeof riveValues[k]==='number'?
          Math.abs(riveValues[k]-h.values[k])>1e-5:riveValues[k]!==h.values[k])),
        unavailable:fields.filter(k=>riveValues[k]===undefined||h.values[k]===undefined),
        rivePose:first('rive',rive),hyaPose:first('hya',hya),failedPixels,max,rive,hya});
    }
  } catch(error) {entry.error=error.message.slice(0,420);}
}
const output=document.querySelector('#result');
output.textContent=JSON.stringify({rows});
output.dataset.status='captured';
