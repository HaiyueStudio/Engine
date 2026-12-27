import {DataBindingRuntime} from './DataBindingRuntime.js';
import {createHyaData} from './public-data.js';
import {createArtboardSlot} from './artboard-slot.mjs';
import {createShaderSchedule} from './shader-schedule.mjs';
import {sceneShaderProbe} from './scene-shader-probe.mjs';
import {openHyaDelivery} from './delivery.mjs';
const output=document.querySelector('#result');
const check=(value,message)=>{if(!value) throw Error(message);};
let file,board,machine,vm,loader;
try {
  rive.RuntimeLoader.setWasmUrl('./rive.wasm');
  const rt=await rive.RuntimeLoader.awaitInstance();
  loader=new rt.CustomFileAssetLoader({loadContents(){return false;}});
  file=await rt.load(new Uint8Array(await (await fetch('./named.riv')).arrayBuffer()),loader,false);
  board=file.artboardByName('Converter');
  vm=file.defaultArtboardViewModel(board).defaultInstance();
  machine=new rt.StateMachineInstance(board.stateMachineByIndex(0),board);
  machine.bindViewModelInstance(vm);
  const inputs=['H#e%l&l*o','____one two three___','  **This uses a string converter@@. ','It strips special characters like *&^%$#@!)()',
    'a  b\tc\nd_42-é中','',Array.from({length:95},(_,i)=>String.fromCharCode(i+32)).join('')];
  const archive=await openHyaDelivery(new Uint8Array(await (await fetch('./converted.hya')).arrayBuffer()));
  const data=archive.composition.parts.find(p=>p.id==='data-binding').document;
  const hya=new DataBindingRuntime(data);
  const bindings=data.bindings.filter(b=>b.converter);
  check(bindings.length===4,'Expected four converted text bindings');
  const values=[];
  for(let n=0;n<inputs.length;n++){
    const tx=hya.beginTransaction();
    for(const binding of bindings){
      const {instance,path}=binding.source;
      vm.string(path[0]).value=inputs[n];hya.set(instance,path,inputs[n],tx);
    }
    hya.commit(tx);
    machine.advanceAndApply(1/60);
    board.advance(1/60);
    const expected=Array.from({length:4},(_,i)=>board.textRun('Probe'+i).text);
    const actual=bindings.map(b=>hya.readBinding(b.id));
    check(actual.every((v,i)=>v===expected[i]),'Script binding difference at '+n+': '+JSON.stringify([actual,expected]));
    values.push(expected[0]);
  }
  hya.dispose();
  const resourceChecks=await qualifyResources(rt,loader);
  output.textContent=JSON.stringify({inputs,values,pairs:bindings.length*inputs.length,resourceChecks});output.dataset.status='passed';
} catch(error){output.textContent=String(error.stack??error);output.dataset.status='failed';}
finally{machine?.delete();board?.delete();file?.unref();loader?.delete();}

async function qualifyResources(rt,loader){
  const bytes=async path=>new Uint8Array(await (await fetch(path)).arrayBuffer());
  const external={bytes:await bytes('board.hya'),...await (await fetch('board.json')).json()};
  const artboards=new Map([['swatch',external],['bad',{...external,sha256:'0'.repeat(64)}]]);
  for (const id of ['original','revised']) artboards.set(id,{bytes:await bytes(id+'.hya'),...await (await fetch(id+'.json')).json()});
  const delivery=await openHyaDelivery(await bytes('resources.hya'),{artboards});
  const {core,resources}=delivery,{signal}=new AbortController();
  const id=mime=>core.resources.find(r=>r.mimeType===mime).id;
  const manifest=await delivery.readManifest(id('application/vnd.rive.manifest'),signal);
  check(manifest.names.get(9)==='map' && manifest.paths.get(8).join(',')==='9,7','Manifest lookup');
  const doc=delivery.composition.parts.find(p=>p.id==='data-binding').document;
  const data=new DataBindingRuntime(doc,{resourcePort:resources.dataPort});
  const blob=data.read(doc.instances[0].id,['payload']),font=data.read(doc.instances[0].id,['face']);
  const publicData=createHyaData(doc,delivery.dataOptions);
  try {
    await publicData.replaceResource('held','blob',blob);
    check(resources.stats.leases===1,'Public data client did not retain its lease');
    await publicData.replaceResource('held','font',font);
    await publicData.replaceResource('child','artboard','swatch');
  } finally {publicData.dispose();}
  check(resources.stats.leases===0,'Public data client leaked its lease');
  const first=await data.replaceResource('slot','blob',blob);
  check(first.join(',')==='0,1,0,0,4','Blob identity or MIME changed');
  first.fill(0);
  const secondBlob=core.resources.find(r=>r.mimeType==='application/octet-stream' && r.id!==blob).id;
  const second=await data.replaceResource('slot','blob',secondBlob);
  check(second.join(',')==='7,8','Blob replacement');
  const face=await data.replaceResource('slot','font',font);
  const loadedFace=await new FontFace('P3 fixture',face).load();
  check(loadedFace.status==='loaded','Font did not decode');
  const restored=await data.replaceResource('slot','blob',blob);
  check(restored[1]===1,'Edited lease corrupted the package');
  const child=await data.replaceResource('other','artboard','swatch');
  check(child.core.canvas.width===8 && child.core.canvas.height===8,'External board');
  let rejected=false;
  try{await data.replaceResource('other','artboard','bad');}catch{rejected=true;}
  check(rejected && data.resourceOwner.value('other')===child,'Failed replacement lost the committed artboard');
  data.dispose();
  check(resources.cacheEntries===0 && resources.stats.leases===0,'Leaked asset');
  const lifetime=new AbortController();
  const slot=createArtboardSlot(delivery,{viewport:[8,8],mode:'evaluate',signal:lifetime.signal,
    host:{capabilities:new Set(['org.haiyue.animation-core@1','org.haiyue.vector-shape@1','org.haiyue.animation-state-machine@2','org.haiyue.data-binding@1','org.haiyue.interaction@1']),invalidate(){},diagnostic(){}}});
  const firstPlayer=await slot.replace('original');
  const dataPart=firstPlayer.document.parts.find(p=>p.id==='data-binding');
  const ref={part:dataPart.id,id:dataPart.document.instances[0].id};
  firstPlayer.data.run(tx=>tx.set(ref,['score'],.625));
  firstPlayer.seek(.375);
  firstPlayer.pause();
  const originalTime=firstPlayer.lastFrame.time;
  check(originalTime>0,'External player seek did not advance');
  let failed=false;
  try {await slot.replace('bad');} catch {failed=true;}
  check(failed && slot.player===firstPlayer && firstPlayer.status==='paused','Failed migration lost the active player');
  const stale=slot.replace('revised').then(()=>false,()=>true);
  check(await slot.replace('original')===firstPlayer && await stale,'Superseded swap changed the active board');
  const secondPlayer=await slot.replace('revised');
  check(firstPlayer.status==='disposed' && secondPlayer.status==='paused' && secondPlayer.lastFrame.time===originalTime,'Playback migration');
  check(secondPlayer.data.read(ref,['score'])===.625,'Compatible model value was lost');
  const migrated={time:secondPlayer.lastFrame.time,mode:secondPlayer.status,score:secondPlayer.data.read(ref,['score'])};
  slot.setRate(2);
  secondPlayer.resume();
  const running=await slot.replace('original');
  const before=running.lastFrame.time;
  check(running.status==='running' && before===originalTime,'Running transport migration');
  const after=running.advance({sequence:running.lastFrame.sequence+1,deltaSeconds:.0625,viewport:[8,8],dpr:1});
  check(after.ready && Math.abs(after.time-before-.125)<1e-6,'External board playback rate changed');
  running.stop();
  const stopped=await slot.replace('revised');
  check(stopped.status==='stopped' && stopped.lastFrame.time===0,'Stopped transport migration');
  lifetime.abort();
  check(stopped.status==='disposed','External player still active');

  const canvas=document.createElement('canvas');canvas.width=canvas.height=8;
  const read=document.createElement('canvas');read.width=read.height=8;
  const file=await rt.load(await bytes('swatch.riv'),loader,false),board=file.artboardByIndex(0),renderer=rt.makeRenderer(canvas,false);
  let reference;
  try{
    board.advance(0);renderer.clear();renderer.save();
    renderer.align(rt.Fit.contain,rt.Alignment.center,{minX:0,minY:0,maxX:8,maxY:8},board.bounds);
    board.draw(renderer);renderer.restore();renderer.flush();rt.resolveAnimationFrame();
    const ctx=read.getContext('2d');ctx.drawImage(canvas,0,0);reference=ctx.getImageData(0,0,8,8).data;
  }finally{renderer.delete();board.delete();file.unref();}
  check(reference[3]===255,'Empty reference');
  const adapter=await navigator.gpu.requestAdapter();
  const device=await adapter.requestDevice();
  try{
    const src=device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
    const underlay=device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
    const dst=device.createTexture({size:[8,8],format:'rgba8unorm',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC});
    device.queue.writeTexture({texture:src},new Uint8Array([64,128,192,255]),{bytesPerRow:4},[1,1]);
    device.queue.writeTexture({texture:underlay},new Uint8Array([220,0,35,255]),{bytesPerRow:4},[1,1]);
    const draws=[underlay,src].map(texture=>({asset:id('application/vnd.rive.rstb'),vertexCount:3,
      bindings:[{group:0,binding:0,resource:texture.createView()},{group:0,binding:1,resource:device.createSampler()}]}));
    const schedule=await createShaderSchedule(delivery,device,draws,{format:'rgba8unorm'},signal);
    const reverse=await createShaderSchedule(delivery,device,draws.toReversed(),{format:'rgba8unorm'},signal);
    const buffer=device.createBuffer({size:8*256,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    const encoder=device.createCommandEncoder(),pass=encoder.beginRenderPass({colorAttachments:[{view:dst.createView(),loadOp:'clear',storeOp:'store',clearValue:[0,0,0,0]}]});
    schedule.record(pass);pass.end();
    encoder.copyTextureToBuffer({texture:dst},{buffer,bytesPerRow:256},[8,8]);device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const result=new Uint8Array(buffer.getMappedRange());let max=0;
    for(let y=0;y<8;y++) for(let x=0;x<32;x++) max=Math.max(max,Math.abs(result[256*y+x]-reference[32*y+x]));
    buffer.unmap();
    check(max<=2,'WGSL pixel delta '+max);
    const next=device.createCommandEncoder(), reversed=next.beginRenderPass({colorAttachments:[{view:dst.createView(),loadOp:'clear',storeOp:'store',clearValue:[0,0,0,0]}]});
    reverse.record(reversed);reversed.end();
    next.copyTextureToBuffer({texture:dst},{buffer,bytesPerRow:256},[8,8]);device.queue.submit([next.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const reversedPixels=new Uint8Array(buffer.getMappedRange());
    for(let y=0;y<8;y++) for(let x=0;x<8;x++)
      check([220,0,35,255].every((v,c)=>reversedPixels[y*256+x*4+c]===v),'Reversed shader draw order');
    buffer.unmap();buffer.destroy();underlay.destroy();src.destroy();dst.destroy();
    check(resources.stats.leases===0 && resources.cacheEntries===0,'Shader lease leaked');
    const scene=await sceneShaderProbe(delivery,id('application/vnd.rive.rstb'));
    return {publicDataApi:true,fontDecoded:true,blobReplacedAndRestored:true,externalArtboard:true,migrated,runningRate:2,stopped:true,scene,failedSwapRolledBack:true,
      supersededSwapCancelled:true,manifestNamesAndPaths:true,shaderDraws:draws.length,reversedPixels:64,pixels:64,maxChannelDeltaBytes:max,leases:0};
  }finally{device.destroy();}
}
