import {openHyaDelivery} from './package/delivery.mjs';
import {createGpuCanvas,playHyaDelivery} from './playback.mjs';
const check=(ok,message)=>{if(!ok)throw Error(message);};
const bytes=async path=>new Uint8Array(await (await fetch(path)).arrayBuffer());
const output=document.querySelector('#result');
const errors=[],rows=[];
const size=256,length=size*size*4;
const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const commands=await (await fetch('commands.json')).json();

// Independent, literal replay of the reference host calls. No candidate
// schedules, translated geometry, uniform packing or draw ordering shared.
async function oracle(device,grid,own) {
  const code=await(await fetch((grid?'grid':'texture')+'.wgsl')).text();
  const module=device.createShaderModule({code});
  const pipeline=await device.createRenderPipelineAsync({layout:'auto',
    vertex:{module,entryPoint:'vs_main',buffers:grid?[{arrayStride:12,attributes:[
      {shaderLocation:0,offset:0,format:'float32x2'},{shaderLocation:1,offset:8,format:'float32'}]}]:[]},
    fragment:{module,entryPoint:'fs_main',targets:[{format:'rgba8unorm'}]}});
  const makeGroup=entries=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries});
  const dst=own(device.createTexture({size:[size,size],format:'rgba8unorm',usage:GPUTextureUsage.COPY_SRC|GPUTextureUsage.RENDER_ATTACHMENT}));
  let entries,vertex,stream,uniforms;
  if(grid){
    stream=await bytes('vertices.bin');
    vertex=own(device.createBuffer({size:73728,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.VERTEX}));
    uniforms=Array.from({length:16},()=>own(device.createBuffer({size:32,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.UNIFORM})));
    entries=uniforms.map(buffer=>makeGroup([{binding:0,resource:{buffer}}]));
  }else{
    const picture=await createImageBitmap(await(await fetch('picture.png')).blob(),{colorSpaceConversion:'none'});
    const src=own(device.createTexture({size:[size,size],format:'rgba8unorm',
      usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_DST}));
    device.queue.copyExternalImageToTexture({source:picture},{texture:src},[size,size]);
    picture.close();
    entries=[makeGroup([{binding:0,resource:src.createView()},{binding:1,resource:device.createSampler()}])];
  }
  return {dst,record(encoder,plan,index){
    if(!plan)return;
    const pass=encoder.beginRenderPass({colorAttachments:[{view:dst.createView(),clearValue:plan.clear,loadOp:'clear',storeOp:'store'}]});
    pass.setPipeline(pipeline);
    if(grid){
      device.queue.writeBuffer(vertex,0,stream,73728*index,73728);
      pass.setVertexBuffer(0,vertex);
    }
    for(const [i,draw] of plan.draws.entries()){
      if(grid)device.queue.writeBuffer(uniforms[i],0,new Float32Array(draw.uniform));
      pass.setBindGroup(0,entries[i]);
      pass.draw(draw.count,1,draw.first);
    }
    pass.end();
  }};
}
async function scene(pkg,id,reference) {
  const canvas=document.createElement('canvas');
  document.body.append(canvas);
  const ctl=new AbortController();
  try{
    const stop=await playHyaDelivery(canvas,pkg,ctl.signal,message=>errors.push(String(message)));
    const surface=document.createElement('canvas');
    surface.width=canvas.width;surface.height=canvas.height;
    const ctx=surface.getContext('2d',{willReadFrequently:true});
    let visible=0;
    const side=id==='nested'?Math.floor(canvas.width*256/800):canvas.width;
    for(let i=0;i<8;i++){
      await frame();
      ctx.drawImage(canvas,0,0);
      const data=ctx.getImageData(0,0,side,side).data;
      let matches=0;
      for(let p=0;p<data.length;p+=4) {
        if(id==='grid' ? data[p+2]===51&&Math.abs(data[p]-26)<=1&&Math.abs(data[p+1]-26)<=1 :
          [0,1,2,3].every(c=>Math.abs(data[p+c]-reference[c])<=2))matches++;
      }
      if(matches>side*side*(id==='grid'?0.2:0.98))visible++;
    }
    check(visible>=2,'Scene did not present '+id+' pixels: '+visible);
    ctl.abort();stop();
    return visible;
  }finally{ctl.abort();canvas.remove();}
}
async function compare(device,id) {
  const pkg=await bytes(id+'.hya'),delivery=await openHyaDelivery(pkg);
  check(delivery.gpuCanvas,'Canvas missing from '+id);
  const ctl=new AbortController(),owned=[],own=r=>{owned.push(r);return r;};
  const actual=await createGpuCanvas(delivery,device,ctl.signal);
  const row={id,frames:0,max:0,failed:0,firstFailure:null,changed:0,nonBlack:0};
  try {
    const ref=await oracle(device,id==='grid',own);
    const readback=own(device.createBuffer({size:length*2,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
    let last;
    for(const [i,cmd] of commands[id].entries()) {
      actual.advance(cmd.delta);
      const encoder=device.createCommandEncoder();
      ref.record(encoder,cmd.pass,i);
      for(const [index,texture] of [ref.dst,actual.texture].entries())
        encoder.copyTextureToBuffer({texture},{buffer:readback,bytesPerRow:size*4,offset:length*index},[size,size]);
      device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      const data=new Uint8Array(readback.getMappedRange());
      let changed=false;
      for(let k=0;k<length;k++){
        const delta=Math.abs(data[k]-data[k+length]);
        if(delta>row.max)row.max=delta;
        if(delta>2){row.failed++;row.firstFailure??={frame:i,k,reference:data[k],actual:data[k+length]};}
        if(last&&last[k]!==data[k])changed=true;
        if(!i&&k%4!==3&&data[k])row.nonBlack++;
      }
      if(changed)row.changed++;
      last=data.slice(0,length);
      readback.unmap();row.frames++;
    }
    check(row.nonBlack>0&&(id==='grid'?row.changed===row.frames-1:!row.changed),'Unexpected frame activity '+id);
    ctl.abort();actual.dispose();
    try{actual.advance(0);}catch(error){row.released=error.name==='AbortError';}
    check(!delivery.resources.stats.leases&&!delivery.resources.cacheEntries,'Leaked lease');
    row.visibleFrames=await scene(pkg,id,last);
    row.scene=row.visibleFrames>=2;
    rows.push(row);
  }finally{ctl.abort();actual.dispose();for(const r of owned)r.destroy();}
}
try{
  const device=await(await navigator.gpu.requestAdapter()).requestDevice();
  device.addEventListener('uncapturederror',event=>errors.push(event.error.message));
  try{for(const id of ['grid','texture','nested'])await compare(device,id);}
  finally{device.destroy();}
  output.textContent=JSON.stringify({rows,errors});output.dataset.status='passed';
}catch(error){output.textContent=String(error.stack??error);output.dataset.status='failed';}
