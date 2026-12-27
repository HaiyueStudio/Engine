import {createShaderSchedule} from './shader-schedule.mjs';
import {decodeRiveWgsl} from './consumer/rive-assets.mjs';

const size=256,drawCount=16,grid=32,cell=2/grid;
const f=Math.fround;

// Preserve the source's f32 arithmetic at the shader boundary. Adjacent
// triangles must share exactly the same endpoints, even after long playback.
export function gridFrame(time,vertices,uniforms) {
  const phase=f(time*3);
  let at=0;
  function point(x,y,shade) {
    vertices[at++]=x;
    vertices[at++]=y;
    vertices[at++]=shade;
  }
  for(let y=0;y<grid;y++) for(let x=0;x<grid;x++) {
    const wave=f(Math.sin(f(phase+f((x+y)*f(0.3)))));
    const grow=f(f(0.3)+f(f(0.2)*wave));
    const inset=cell*f(0.5-grow),width=cell*grow*2;
    const left=f(-1+x*cell+inset),top=f(-1+y*cell+inset);
    const right=f(left+width),bottom=f(top+width);
    const shade=0.25+0.75*(x+y*grid)/(grid*grid);
    point(left,top,shade);point(right,top,shade);point(right,bottom,shade);
    point(left,top,shade);point(right,bottom,shade);point(left,bottom,shade);
  }
  for(let i=0;i<drawCount;i++) {
    const t=i/drawCount,p=i*8;
    uniforms[p]=f(0.4)+f(f(0.6)*t);
    uniforms[p+1]=0.5+0.5*f(Math.sin(f(f(time*6)+f(t*f(6.28)))));
    uniforms[p+2]=1-t;
    uniforms[p+3]=1;
    uniforms[p+4]=f(0.02)*f(Math.sin(f(f(time*f(4.2))+f(i*f(0.07)))));
  }
}

// One persistent target, one pipeline and one buffer pool per player.
// There is no Wasm execution or external resource loading in this path.
export async function createGpuCanvas(delivery,device,signal) {
  signal.throwIfAborted();
  const input=delivery.gpuCanvas;
  if(!input||!['grid','sample'].includes(input.kind))throw Error('Missing GPU canvas program');
  const dynamic=input.kind==='grid',format='rgba8unorm';
  const owned=[];
  let disposed=false,time=0,rendered=false;
  function dispose(){
    if(disposed)return;
    disposed=true;
    signal.removeEventListener('abort',dispose);
    for(const resource of owned.splice(0))resource.destroy();
  }
  function own(resource){owned.push(resource);return resource;}
  function buffer(size,usage){return own(device.createBuffer({size,usage:usage|GPUBufferUsage.COPY_DST}));}
  try {
    const texture=own(device.createTexture({size:[size,size],format,
      usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC}));
    const view=texture.createView(),draws=[];
    let upload;
    if(dynamic) {
      const vertices=new Float32Array(grid*grid*6*3),uniforms=new Float32Array(drawCount*8);
      const vertex=buffer(vertices.byteLength,GPUBufferUsage.VERTEX);
      const stride=Math.ceil(32/device.limits.minUniformBufferOffsetAlignment)*device.limits.minUniformBufferOffsetAlignment;
      const uniform=buffer(stride*drawCount,GPUBufferUsage.UNIFORM);
      const vertexBuffers=[{buffer:vertex,layout:{arrayStride:12,attributes:[
        {shaderLocation:0,offset:0,format:'float32x2'},{shaderLocation:1,offset:8,format:'float32'}]}}];
      const vertexCount=grid*grid*6/drawCount;
      for(let i=0;i<drawCount;i++)draws.push({asset:'canvas',vertexBuffers,vertexCount,firstVertex:i*vertexCount,
        bindings:[{group:0,binding:0,resource:{buffer:uniform,offset:i*stride,size:32}}]});
      upload=()=>{
        gridFrame(time,vertices,uniforms);
        device.queue.writeBuffer(vertex,0,vertices);
        for(let i=0;i<drawCount;i++)device.queue.writeBuffer(uniform,i*stride,uniforms,i*8,8);
      };
    } else {
      const bitmap=await createImageBitmap(new Blob([input.image],{type:'image/png'}),{colorSpaceConversion:'none'});
      try {
        signal.throwIfAborted();
        const src=own(device.createTexture({size:[bitmap.width,bitmap.height],format,
          usage:GPUTextureUsage.COPY_DST|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT}));
        device.queue.copyExternalImageToTexture({source:bitmap},{texture:src},[bitmap.width,bitmap.height]);
        draws.push({asset:'canvas',vertexCount:3,bindings:[
          {group:0,binding:0,resource:src.createView()},{group:0,binding:1,resource:device.createSampler()}]});
      } finally {bitmap.close();}
    }
    const {code,entries,pairs}=decodeRiveWgsl(input.shader);
    const module=device.createShaderModule({code});
    const schedule=await createShaderSchedule({createShaderModule:()=>({module,entries,pairs})},device,draws,{format},signal);
    signal.throwIfAborted();
    signal.addEventListener('abort',dispose,{once:true});
    return {texture,dispose,advance(deltaSeconds){
      signal.throwIfAborted();
      if(disposed)throw Error('GPU canvas disposed');
      if(!Number.isFinite(deltaSeconds)||deltaSeconds<0||!Number.isFinite(f(time+f(deltaSeconds))))throw RangeError('Invalid GPU canvas time');
      if(rendered&&(!dynamic||deltaSeconds===0))return;
      time=f(time+f(deltaSeconds));
      upload?.();
      const encoder=device.createCommandEncoder();
      const pass=encoder.beginRenderPass({colorAttachments:[{view,loadOp:'clear',storeOp:'store',
        clearValue:dynamic?[0.1,0.1,0.2,1]:[0,0,0,1]}]});
      try{schedule.record(pass);}finally{pass.end();}
      device.queue.submit([encoder.finish()]);
      rendered=true;
    }};
  }catch(error){dispose();throw error;}
}

// drawImage at authored size, nearest filtering, top left of the artboard.
export async function canvasPresentation(device,format,texture,viewport) {
  const width=2*texture.width/viewport[0],height=2*texture.height/viewport[1];
  const module=device.createShaderModule({code:`
    struct Out { @builtin(position) pos:vec4f, @location(0) uv:vec2f }
    @vertex fn vs(@builtin(vertex_index) i:u32)->Out {
      let uv=vec2f(f32(i & 1u),f32(i>>1u));
      return Out(vec4f(vec2f(-1,1)+uv*vec2f(${width},-${height}),0,1),uv);
    }
    @group(0) @binding(0) var image:texture_2d<f32>;
    @fragment fn fs(in:Out)->@location(0) vec4f {
      return textureLoad(image,vec2i(in.uv*vec2f(textureDimensions(image))),0);
    }`});
  const pipeline=await device.createRenderPipelineAsync({layout:'auto',vertex:{module,entryPoint:'vs'},
    primitive:{topology:'triangle-strip'},fragment:{module,entryPoint:'fs',targets:[{format}]}});
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:texture.createView()}]});
  return {record(pass){pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.draw(4);}};
}
