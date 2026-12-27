import {createHyaPlayer} from '@haiyue/extensions/hya-player';
import {createBrowserHyaAudioHost} from '@haiyue/extensions/hya-audio';
import {createPackageResources} from '../../consumer/package-resources.mjs';
const output=document.querySelector('#result'),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// Put the probe in the output path. A real-time silent sink also advances
// the rendering clock on machines without an active system playback device.
const ctx=new AudioContext({sampleRate:48000,sinkId:{type:'none'}});
const meter=ctx.createAnalyser();
meter.fftSize=1024;
meter.connect(ctx.destination);
const gain=ctx.createGain.bind(ctx);
ctx.createGain=()=>{
  const node=gain(), connect=node.connect.bind(node);
  node.connect=(to,...args)=>{
    if(to!==ctx.destination) return connect(to,...args);
    connect(meter,...args);
    return to;
  };
  return node;
};
let player;
const checks={},starts=[],releases=[],events=[],diagnostics=[];
function check(name,ok){checks[name]=ok;if(!ok)throw Error(name);}
try {
  const manifest=await(await fetch('manifest.json')).json(),doc=await(await fetch(manifest.composition)).json();
  const resources=createPackageResources(manifest,doc.parts.find(p=>p.id==='core').document,location.href);
  const native=await createBrowserHyaAudioHost(ctx);
  const audio={...native,get state(){return native.state;},schedule(request){
    const voice=native.schedule(request);starts.push({token:request.token,offset:request.offsetFrame,gain:request.gain});
    return {...voice,release(){releases.push(request.token);voice.release();}};
  }};
  player=await createHyaPlayer(doc,{mode:'evaluate',viewport:[100,100],host:{resources:resources.port,audio,
    capabilities:new Set(doc.parts.map(p=>p.extension)),invalidate(){},diagnostic:e=>diagnostics.push(e.message)}});
  await player.unlockAudio();let seq=0;
  async function step(dt,input){const f=player.advance({sequence:++seq,deltaSeconds:dt,viewport:[100,100],dpr:1,...(input?{input}:{})});
    events.push(...f.events.map(e=>({name:e.payload?.name,properties:e.payload?.properties})));await wait(35);return f;}
  await step(.1);check('beforeKey',starts.length===0);
  await step(.15);check('firstCrossing',starts.length===1);
  function outputPeak(){
    const samples=new Float32Array(meter.fftSize);meter.getFloatTimeDomainData(samples);
    return Math.max(...samples.map(Math.abs));
  }
  async function waitForSignal(present){
    for(let i=0;i<20;i++){if((outputPeak()>.01)===present)return true;await wait(20);}
    return false;
  }
  check('nonzeroOutput',await waitForSignal(true));const peak=outputPeak();
  await step(.25);check('payload',events.some(e=>e.name==='beat' && e.properties.score===7));
  await step(.75);check('secondLoop',starts.length===2);
  player.pause();await step(0);const pauseStarts=starts.length;await step(.45);check('pausedNoRetrigger',starts.length===pauseStarts);
  check('silentWhilePaused',await waitForSignal(false));
  player.resume();await step(0);check('resumedTransport',player.status==='running');
  check('resumedAtOffset',starts.slice(pauseStarts).some(s=>s.offset>0) && await waitForSignal(true));
  const beforeSeek=events.length;player.seek(.7);await step(0);check('silentSeek',events.length===beforeSeek);
  await step(.55);check('afterSeek',events.filter(e=>e.name==='tone').length===3);
  const beforePointer=starts.length;await step(0,[{kind:'pointer-down',point:[10,10],pointerId:1,button:0,consumed:false}]);
  check('pointerCue',starts.length===beforePointer+1);
  player.dispose();await wait(40);
  check('allVoicesReleased',starts.length===releases.length && starts.every(s=>releases.includes(s.token)));
  check('silentAfterDispose',await waitForSignal(false));
  check('assetsReleased',resources.stats.leases===0 && resources.cacheEntries===0);
  check('clean',diagnostics.length===0);
  output.textContent=JSON.stringify({checks,starts,releases,events,peak,diagnostics});output.dataset.status='passed';
}catch(e){output.textContent=JSON.stringify({error:String(e.stack??e),checks,starts,releases,events,diagnostics,clock:ctx.currentTime,contextState:ctx.state});output.dataset.status='failed';}
finally{player?.dispose();meter.disconnect();await ctx.close();}
