import test from 'node:test';
import assert from 'node:assert/strict';
import { Camera2D } from '@haiyue/engine/components';
import { Entity, World } from '@haiyue/engine/ecs';
import { createRenderFrameContext } from '@haiyue/engine/experimental';
import { LightLayer2DSystem } from '@haiyue/extensions/lighting2d';
import { createAuditGpuDevice, getAuditGpuDeviceState } from '../../scripts/benchmark/real-renderer-audit-device.mjs';

test('lightmap masks, unchanged frames, cancellation and outstanding resource lifetime', async () => {
  const uploads = [];
  const device = createAuditGpuDevice({ behaviors: {
    'queue.writeTexture': ({args}) => uploads.push({ texture:args[0].texture, pixels:Uint8Array.from(args[1]) })
  }});
  const engine = {device,format:'rgba8unorm',displayWidth:10,displayHeight:10,msaaSamples:1,getDepthFormat:()=> 'depth24plus'};
  const world = new World('lighting');
  const camera = new Entity('camera').addComponent(new Camera2D());
  world.addEntity(camera);
  const target = device.createTexture({size:[10,10],format:'rgba8unorm',usage:GPUTextureUsage.RENDER_ATTACHMENT});
  const frame = () => createRenderFrameContext(engine,{descriptor:{colorAttachments:[
    {view:target.createView(),loadOp:'clear',storeOp:'store'}]}});
  const bounds = {x:0,y:0,width:10,height:10,columns:10,rows:10,mask:1};
  const light = {position:[2.5,2.5],radius:12,color:[1,0,0],mask:1};
  const wall = {polygon:[[4,1],[5,1],[5,5],[4,5]],mask:1};
  const field = {ambient:[0,.1,.2],lights:[light],occluders:[wall]};
  const layer = new LightLayer2DSystem(engine,camera,bounds,field);
  const draw = () => {const ctx=frame();layer.record(world,ctx);return ctx;};
  const at = (pixels,x,y) => [...pixels.subarray((y*10+x)*4,(y*10+x)*4+4)];
  const closed=frame(); closed.cancel();
  assert.throws(()=>layer.record(world,closed));
  assert.equal(uploads.length,0);
  const first = draw();
  const same = draw(); same.cancel();
  assert.equal(uploads.length,1);
  assert.deepEqual(at(uploads[0].pixels,7,2),[0,26,51,255]);
  assert.deepEqual(at(uploads[0].pixels,2,2),[255,26,51,255]);
  layer.setField({...field,occluders:[{...wall,mask:2}]});
  const second=draw();
  assert.notEqual(uploads[0].texture,uploads[1].texture);
  assert(at(uploads[1].pixels,7,2)[0]>100);
  first.cancel(); second.submit();
  layer.setField({...field,lights:[{...light,mask:2}]});
  assert.throws(()=>layer.setField({...field,lights:[{...light,radius:0}]}));
  const final=draw();
  assert.deepEqual(at(uploads[2].pixels,2,2),[0,26,51,255]);
  layer.destroy();
  final.cancel(); target.destroy();
  await device.queue.onSubmittedWorkDone();
  await new Promise(resolve=>setImmediate(resolve));
  const resources=getAuditGpuDeviceState(device).snapshot().resources;
  assert.equal(resources.texture.live,0); assert.equal(resources.buffer.live,0);
});
