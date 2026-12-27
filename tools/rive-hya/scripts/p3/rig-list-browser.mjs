import {captureSDK} from './sdk.js';
import {createHyaScriptHost,createScriptDrawing,createScriptRunner} from './script-runner.mjs';
const output=document.querySelector('#result'),rows={};
for(const directory of ['vertical','horizontal']){
  const vertical=directory==='vertical';
  const viewport=vertical?[96,160]:[320,44];
  const row=['rows'];
  const edits=[null,
    'script',
    (tx,id)=>tx.move(id,row,0,1),
    (tx,id)=>tx.set(id,['rows',0,'reach'],48),
    (tx,id)=>tx.set(id,['rows',0,'ink'],[1,0,1,1]),
    (tx,id)=>tx.set(id,['rows',0,'size'],11),
    (tx,id)=>tx.set(id,['rows',0,'label'],'A'),
    (tx,id)=>tx.insert(id,row,1,{reach:20,label:'A',ink:[0,1,1,1],size:14}),
    (tx,id)=>tx.remove(id,row,1),
    (tx,id)=>{tx.move(id,row,1,0);tx.set(id,['gap'],4);},
    (tx,id)=>{for(const [k,v] of Object.entries({reach:28,label:'AA',ink:[0,0,1,1],size:16}))tx.set(id,['rows',1,k],v);},
  ];
  const canvas=new OffscreenCanvas(80,24);
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const reach={read:['rows',0,'reach']};
  let draw;
  function run(data,id) {
    const host=createHyaScriptHost(data,id);
    const gap={read:['gap']};
    draw=createScriptDrawing([
      {type:'rect',values:[gap,0,reach,8],color:{read:['rows',0,'ink']}},
      {type:'ellipse',values:[reach,16,3,3],color:[0,1,0,1]},
      {type:'polygon',values:[60,8,76,8,68,24],color:[1,1,1,1],when:{op:'>',left:reach,right:30}},
    ],host);
    const runner=createScriptRunner([{op:'if',test:{op:'<',left:gap,right:6},
      then:[{op:'compute',path:['gap'],value:{op:'+',left:gap,right:6}}]}],host);
    runner.advance(0);
    runner.dispose();
  }
  const steps=edits.map((edit,i)=>({id:String(i),dt:i?1/60:0,dpr:1,viewport,values:{},actions:[],
    ...(edit&&{edit:edit==='script'?run:(data,id)=>data.run(tx=>edit(tx,id))})}));
  const frames=[];
  async function measure(raw,w,h,kind,format=''){
    const points=[],ink={};
    for(let i=0;i<raw.length;i+=4){
      if(raw[i+3]<128)continue;
      const [r,g,b]=format.startsWith('bgra')?[raw[i+2],raw[i+1],raw[i]]:[raw[i],raw[i+1],raw[i+2]];
      const key=Number(r>100)*4+Number(g>100)*2+Number(b>100);
      if(key===2)points.push([i/4%w,Math.floor(i/4/w)]);
      else ink[key]=(ink[key]??0)+1;
    }
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),b=>b.toString(16).padStart(2,'0')).join('');
    // The tip of each FK chain is a 6x6 green square.
    const tips=points.filter(([x,y])=>!points.some(([a,b])=>a===x-1&&b===y||a===x&&b===y-1));
    let overlay;
    if(draw) {
      ctx.clearRect(0,0,80,24);
      const count=draw(ctx);
      const pixel=(x,y)=>[...ctx.getImageData(x,y,1,1).data];
      overlay={count,bar:pixel(11,4),edge:pixel(6,4),circle:pixel(tips[0][0]-1,16),flag:pixel(68,12)};
    }
    frames.push({hash,ink,tips,pixels:points.length,overlay});
  }
  try{
    const {leases,cacheEntries,errors,error}=await captureSDK({directory,id:directory,properties:[]},steps,measure);
    rows[directory]={leases,cacheEntries,errors,error,frames};
  }catch(e){rows[directory]={error:String(e.stack??e),frames};}
}
output.textContent=JSON.stringify({rows});
output.dataset.status='captured';
