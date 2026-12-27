import {HaiyueEngine,Entity,Camera2D} from '@haiyue/engine';
import {attachShaderSchedule} from '../../editor-kit/shader-scene.mjs';
import {createShaderSchedule} from '../../editor-kit/shader-schedule.mjs';

export async function sceneShaderProbe(delivery,asset) {
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=16;
  document.body.append(canvas);
  const engine=new HaiyueEngine({canvas,msaaSamples:1,devicePixelRatio:1,renderProfile:'simple',timestampQuery:false});
  const lifetime=new AbortController(),first=new AbortController();
  const calls=[],errors=[];
  const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  async function until(predicate) {
    const end=performance.now()+10000;
    while(!predicate()) {
      if(performance.now()>end) throw Error('Scene shader pass timed out: '+calls.join(','));
      await tick();
    }
  }
  try {
    await engine.init();
    const device=engine.device;
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const scene=engine.createScene({render3D:false,render2D:false,gui:false});
    scene.add(new Entity('Camera').addComponent(new Camera2D({width:16,height:16})));
    engine.switchScene(scene);
    const texture=device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
    device.queue.writeTexture({texture},new Uint8Array([64,128,192,255]),{bytesPerRow:4},[1,1]);
    const schedule=await createShaderSchedule(delivery,device,[{asset,vertexCount:3,bindings:[
      {group:0,binding:0,resource:texture.createView()},{group:0,binding:1,resource:device.createSampler()}]}],
      {format:engine.context.getConfiguration().format},lifetime.signal);
    const command=label=>({record(pass){schedule.record(pass);calls.push(label);}});
    const detach=attachShaderSchedule(scene,command('over'),2,lifetime.signal);
    attachShaderSchedule(scene,command('under'),1,first.signal);
    engine.run();
    await until(()=>calls.length>=4);
    if(calls.some((label,i)=>label!==(i%2?'over':'under'))) throw Error('Wrong scene pass order');
    first.abort();
    calls.length=0;
    await until(()=>calls.length>=2);
    if(calls.some(label=>label!=='over')) throw Error('Aborted scene pass still attached');
    detach();detach();
    calls.length=0;
    await tick();await tick();
    await device.queue.onSubmittedWorkDone();
    if(calls.length || errors.length) throw Error('Scene shader detach or GPU validation failed: '+errors.join(', '));
    texture.destroy();
    return {ordered:true,detached:true,validationErrors:errors};
  } finally {first.abort();lifetime.abort();engine.destroy();canvas.remove();}
}
