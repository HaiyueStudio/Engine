import {openLiveSession} from './live-script-session.mjs';
import {openLiveDelivery,openLiveTexture} from './kit/delivery.mjs';
import {runLiveCanvas} from './kit/scripts/live-script-session.mjs';
import {captureSDK} from './sdk.js';

const viewport=[512,288];
const selection={artboard:'Inventory',stateMachine:'State Machine 1'};
const menu=['propertyOfMenuGrid','enumCategory'];
const list=['propertyOfItemGrid','itemList'];
const timeline=[];
const pointer=(kind,x,y)=>({kind:'pointer-'+kind,point:[x*512/960,y*288/540],button:0,pointerId:1,consumed:false});
function add(name,...input) {
  timeline.push({id:name,dt:timeline.length?1/12:0,input,viewport});
}
for(let i=0;i<10;i++) add('init-'+i);
add('hover',pointer('move',130,175));
for(let i=1;i<=11;i++) add('detail-'+i);
add('leave',pointer('move',350,100));
add('grab',pointer('down',130,175));
add('move',pointer('move',300,280));
add('equip',pointer('move',459,401),pointer('up',459,401));
for(let i=0;i<9;i++) {
  const y=160+i*30.5;
  add('menu-'+i,pointer('move',84,y),pointer('down',84,y));
  add('select-'+i,pointer('up',84,y));
  add('category-'+i);
}
add('return',pointer('move',84,191),pointer('down',84,191),pointer('up',84,191));
add('restored');

function surface() {
  const canvas=document.createElement('canvas');
  [canvas.width,canvas.height]=viewport;
  return canvas;
}
function liveModel(session) {
  const grid=session.list(list),items=[];
  for(let i=0;i<grid.size;i++){
    const item=grid.item(i);
    try {items.push([item.read('string',['itemCategory']),item.read('enum',['itemSizeProperty']),item.read('boolean',['isDeactivate'])]);}
    finally {item.dispose();}
  }
  return [session.read('enum',menu),items];
}
function nativeModel(data,root) {
  const ids=data.read(root,list);
  return [data.read(root,menu),ids.map(id=>['itemCategory','itemSizeProperty','isDeactivate'].map(k=>data.read(id,[k])))];
}
async function sample(open) {
  const canvas=surface(),ctx=surface().getContext('2d',{willReadFrequently:true});
  const player=await open(canvas);
  try {
    return timeline.map(step=>{
      for (const input of step.input) player.pointer(input.kind,...input.point,input.pointerId);
      player.advance(step.dt);
      ctx.clearRect(0,0,...viewport);
      ctx.drawImage(canvas,0,0);
      return {pixels:ctx.getImageData(0,0,...viewport).data,model:liveModel(player)};
    });
  } finally {player.dispose();}
}
function difference(reference,actual) {
  if (actual.length!==reference.length) throw Error('Different frame dimensions');
  let count=0;
  for(let i=0;i<actual.length;i+=4) {
    if(reference[i]!==actual[i] || reference[i+1]!==actual[i+1] ||
       reference[i+2]!==actual[i+2] || reference[i+3]!==actual[i+3]) count++;
  }
  return count;
}
async function verifyTextures(runtime,archive,reference) {
  const adapter=await navigator.gpu.requestAdapter();
  const device=await adapter.requestDevice();
  const [width,height]=viewport;
  const errors=[],differences=[];
  device.addEventListener('uncapturederror',event=>errors.push(event.error.message));
  let buffer,session;
  try {
    session=await openLiveTexture(runtime,device,archive,width,height);
    const bytesPerRow=width*4;
    buffer=device.createBuffer({size:bytesPerRow*height,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    for(const [i,step] of timeline.entries()) {
      for(const event of step.input) session.pointer(event.kind,...event.point,event.pointerId);
      session.advance(step.dt);
      const encoder=device.createCommandEncoder();
      encoder.copyTextureToBuffer({texture:session.texture},{buffer,bytesPerRow},[width,height]);
      device.queue.submit([encoder.finish()]);
      await buffer.mapAsync(GPUMapMode.READ);
      try {differences.push(difference(reference[i].pixels,new Uint8Array(buffer.getMappedRange())));}
      finally {buffer.unmap();}
    }
    if (errors.length) throw Error(errors.join(', '));
    return differences;
  } finally {
    session?.dispose();
    buffer?.destroy();
    device.destroy();
  }
}
async function checkLifecycle(runtime,archive) {
  const canvas=surface(), controller=new AbortController();
  canvas.style.cssText='width:512px;height:288px';
  document.body.append(canvas);
  const errors=[];
  let player;
  try {
    player=await openLiveDelivery(runtime,canvas,archive);
    const close=runLiveCanvas(canvas,player,controller.signal,e=>errors.push(String(e)));
    for(let i=0;i<11;i++) await new Promise(requestAnimationFrame);
    const count=player.list(list).size;
    if (errors.length || count!==12) throw Error('Frame clock failed '+JSON.stringify(errors));
    controller.abort();
    close();
    let disposed=false;
    try {player.advance(0);} catch(error) {disposed=error.message==='Script session closed';}
    if (!disposed) throw Error('Canvas abort did not close the script session');
    return {count,disposed};
  } finally { controller.abort();player?.dispose();canvas.remove(); }
}
export async function compareLiveDelivery() {
  rive.RuntimeLoader.setWasmUrl('./rive.wasm');
  rive.RuntimeLoader.setWasmFallbackUrl(null);
  const runtime=await rive.RuntimeLoader.awaitInstance();
  const bytes=async path=>new Uint8Array(await (await fetch(path)).arrayBuffer());
  const source=await bytes('source.riv'),archive=await bytes('hosted.hyapkg');
  const raw=await sample(canvas=>openLiveSession(runtime,canvas,source,selection));
  const hosted=await sample(canvas=>openLiveDelivery(runtime,canvas,archive));
  const textures=await verifyTextures(runtime,archive,raw);
  const lifecycle=await checkLifecycle(runtime,archive);
  let index=0;
  const samples=[];
  const native=await captureSDK({directory:'Inventory',fidelityProbe:true,properties:[],observeInventory:(data,root)=>({
    model:nativeModel(data,root),detail:data.read('item-info-4-visual',['visible']),
    hovered:data.read('pool-item-0',['itemHover']),
  })},
    timeline,(pixels,w,h,kind,format)=>{
      const rgba=new Uint8ClampedArray(pixels);
      if (format.startsWith('bgra')) for(let i=0;i<rgba.length;i+=4) {
        const b=rgba[i]; rgba[i]=rgba[i+2]; rgba[i+2]=b;
      }
      const reference=raw[index].pixels;
      if (timeline[index].id==='detail-10') {
        const canvas=surface(),ctx=canvas.getContext('2d');
        for(const image of [reference,rgba]) {
          ctx.putImageData(new ImageData(image,w,h),0,0);
          samples.push(canvas.toDataURL());
        }
      }
      index++;
      return difference(reference,rgba);
    });
  if(native.errors.length || native.leases || native.cacheEntries || index!==timeline.length)
    throw Error('Invalid native capture '+JSON.stringify(native.errors));
  const frames=timeline.map(({id},i)=>{
    const {model,pixels}=raw[i], observation=native.observations[i];
    if(!pixels.some((v,k)=>k%4===3 && v)) throw Error('Empty reference frame '+id);
    return {id,category:model[0],count:model[1].length,
      hostedDifferent:difference(pixels,hosted[i].pixels),textureDifferent:textures[i],nativeDifferent:observation.image,
      modelMatch:JSON.stringify(model)===JSON.stringify(hosted[i].model),
      nativeModelMatch:JSON.stringify(model)===JSON.stringify(observation.inventory.model),
      detail:observation.inventory.detail,hovered:observation.inventory.hovered,
      nativeCategory:observation.inventory.model[0],nativeCount:observation.inventory.model[1].length};
  });
  const categories=frames.filter(f=>f.id.startsWith('category-'));
  const byName=id=>frames.find(f=>f.id===id);
  if(!byName('hover').hovered || byName('detail-8').detail || !byName('detail-9').detail ||
    byName('leave').detail || byName('leave').hovered) throw Error('Incorrect item detail lifecycle');
  if(!raw.at(-1).model[1][0][2]) throw Error('Equipped item was not retained through filtering');
  if(new Set(categories.map(f=>f.category)).size!==9 || Math.max(...categories.map(f=>f.count))!==165)
    throw Error('Incomplete category trace');
  return {viewport,frames,samples,lifecycle};
}
