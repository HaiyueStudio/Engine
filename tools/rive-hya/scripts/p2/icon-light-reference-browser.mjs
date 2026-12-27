import {captureOfficial} from './official.mjs';
const result=document.querySelector('#result');
try {
  rive.RuntimeLoader.setWasmUrl('./rive.wasm');
  rive.RuntimeLoader.setWasmFallbackUrl(null);
  const boards={};
  const measure=async rgba=>({painted:rgba.reduce((n,v,i)=>n+Number(i%4===3 && v!==0),0),
    hash:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',rgba)),b=>b.toString(16).padStart(2,'0')).join('')});
  for(const name of ['Icon Weapon','Icon Shield','Icon Tool','Icon QuickUse']) {
    const asset={directory:'.',selection:{artboard:name,stateMachine:'State Machine 1'},inspect:true,properties:['iconLight']};
    const steps=[0,1,2,3,0].flatMap((v,i)=>[{id:'set-'+i,values:{iconLight:v},dt:1/60},{id:'settle-'+i,dt:1/3}]);
    const replay=await captureOfficial(asset,steps,measure);
    if(!replay.observations)throw Error(JSON.stringify(replay));
    boards[name]=steps.filter((_,i)=>i%2===1).map((_,i)=>{
      const a=replay.observations[2*i],b=replay.observations[2*i+1];
      return {value:b.values.iconLight,states:[...a.states,...b.states],paint:b.image};
    });
  }
  result.textContent=JSON.stringify({boards});result.dataset.status='captured';
} catch(error){result.textContent=String(error.stack??error);result.dataset.status='failed';}
