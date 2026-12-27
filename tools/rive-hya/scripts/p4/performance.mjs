import { frameTiming } from './timing.mjs';
const result=document.querySelector('#result');
try {
  const params=new URLSearchParams(location.search), id=params.get('case'), owner=params.get('owner');
  if(!/^official-[a-z0-9-]+$/.test(id) || !['official','sdk'].includes(owner)) throw Error('Invalid performance selection');
  const asset=await (await fetch('cases/'+id+'/asset.json')).json(),plan=asset.measurement;
  const viewport=asset.steps[0].viewport,dpr=asset.steps[0].dpr;
  // Isolated startup diagnostic. Normal gate captures always run the entire workload.
  const startup=params.get('startup');
  if(startup && !['single','witness'].includes(startup)) throw Error('Invalid startup diagnostic');
  const steps=Array.from({length:startup ? 1 : plan.warmupIterations+plan.frameSampleCount},(_,i)=>({id:String(i),dt:i?1/60:0,viewport,dpr,values:{}}));
  const start=performance.now(),timing=frameTiming(plan,start);
  const measure=Object.assign(()=>{throw Error('Pixel readback during performance capture');},{timing});
  const marks={};
  if(startup) {
    measure.singlePlayer=startup==='single';
    measure.startupMark=label=>{marks[label]=performance.now()-start;};
  }
  let value;
  if(owner==='official') {
    const restore = timing.captureWebglContext();
    try {
      await new Promise((ok,fail)=>{const s=document.createElement('script');s.src='rive.js';s.onload=ok;s.onerror=fail;document.head.append(s);});
      rive.RuntimeLoader.setWasmUrl('./rive.wasm'); rive.RuntimeLoader.setWasmFallbackUrl(null);
      value=await (await import('./official.mjs')).captureOfficial(asset,steps,measure);
    } finally { restore(); }
  } else value=await (await import('./sdk.js')).captureSDK(asset,steps,measure);
  const network=performance.getEntriesByType('resource').filter(e=>e.startTime>=start).map(e=>({
    path:new URL(e.name).pathname,encodedBytes:e.encodedBodySize,transferBytes:e.transferSize,durationMs:e.duration
  }));
  result.textContent=JSON.stringify({owner,...(startup && {startup,marks}),...timing.result(),network,errors:value.errors,leases:value.leases,cacheEntries:value.cacheEntries,error:value.error ?? value.failure});
  result.dataset.status='captured';
} catch(e){result.textContent=String(e.stack??e);result.dataset.status='failed';}
