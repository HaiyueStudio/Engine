import {captureSDK,openSDKSurface} from './sdk.js';
const output=document.querySelector('#result');
const rows=[];
let surface;
try {
  const entries=await (await fetch('./'+location.pathname.split('/').at(-1).slice(0,-5)+'.json')).json();
  surface=await openSDKSurface();
  const measure=async(bytes,w,h)=>{
    if(bytes.length!==w*h*4) throw Error('Incomplete RGBA readback');
    return {length:bytes.length};
  };
  measure.sharedTarget=surface;
  for(const directory of entries) {
    try {
      const steps=[0,1/60].map((dt,i)=>({id:String(i),dt,viewport:[128,128],dpr:1,actions:[],values:{}}));
      const result=await captureSDK({directory,id:directory,properties:[]},steps,measure);
      const {leases,errors,cacheEntries,observations}=result;
      rows.push({directory,frames:observations.length,leases,cacheEntries,errors,
        ...(result.error && {error:result.error}),
        passed:observations.length===steps.length&&leases===0&&cacheEntries===0&&!errors.length&&!result.error});
    } catch(error) {
      rows.push({directory,passed:false,error:error.message+(error.nodeId?' ('+error.nodeId+')':''),
        stack:error.stack?.slice(0,1800),cause:error.cause?.message});
    }
  }
} finally {surface?.dispose();}
output.textContent=JSON.stringify({rows});
output.dataset.status='captured';
