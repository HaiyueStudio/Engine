import {openLiveSession,runLiveCanvas} from './live-script-session.mjs';
const status=document.querySelector('output'),canvas=document.querySelector('canvas');
const controller=new AbortController();
addEventListener('pagehide',()=>controller.abort(),{once:true});
const fail=error=>{status.textContent=String(error);};
try {
  rive.RuntimeLoader.setWasmUrl('./rive.wasm');
  rive.RuntimeLoader.setWasmFallbackUrl(null);
  const [runtime,config,bytes]=await Promise.all([
    rive.RuntimeLoader.awaitInstance(),
    fetch('selection.json').then(r=>r.json()),
    fetch('source.riv').then(r=>r.arrayBuffer()),
  ]);
  const session=await openLiveSession(runtime,canvas,new Uint8Array(bytes),config);
  runLiveCanvas(canvas,session,controller.signal,fail);
  status.textContent=config.artboard+' · '+config.stateMachine+' · 实时原稿';
} catch(error) {fail(error);}
