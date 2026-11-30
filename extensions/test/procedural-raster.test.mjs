import test from 'node:test';
import assert from 'node:assert/strict';
import {Worker as NodeWorker} from 'node:worker_threads';
import {importAnimationSource} from './helpers/private-animation-source.mjs';
import {proceduralSample,proceduralDocument} from './helpers/procedural-sample.mjs';
const {animationProceduralRasterWorkerMain}=await importAnimationSource('animation/AnimationProceduralRasterWorker.ts');
const {AnimationProceduralRaster}=await importAnimationSource('animation/AnimationProceduralRaster.ts');
function worker(){return new NodeWorker(`const {parentPort}=require('node:worker_threads');globalThis.self={postMessage:(message,transfer)=>parentPort.postMessage(message,transfer)};(${animationProceduralRasterWorkerMain.toString()})();parentPort.on('message',data=>self.onmessage({data}));`,{eval:true});}
const message=w=>new Promise((resolve,reject)=>{w.once('message',resolve);w.once('error',reject);});
test('closed native raster ABI computes requested time in a worker without Gallery code',async()=>{const w=worker();try{let next=message(w);w.postMessage({version:1,kind:'init',id:1,module:Buffer.from(proceduralSample()).toString('base64'),parameters:[],width:2,height:2,fps:30});assert.equal((await next).kind,'ready');next=message(w);w.postMessage({version:1,kind:'render',id:2,frame:3});const frame=await next;assert.equal(frame.kind,'frame');assert.equal(frame.time,.1);assert.equal(new Uint8Array(frame.buffer)[0],1);assert.equal(frame.buffer.byteLength,16);assert.equal(frame.memoryBytes,65536);}finally{await w.terminate();}});
for(const [name,options,code]of [['unbounded memory',{maxPages:257},'E_PROCEDURAL_MEMORY_BUDGET'],['foreign import',{unsafeImport:true},'E_PROCEDURAL_IMPORT']])test(`native raster rejects ${name} before executing the program`,async()=>{const w=worker();try{const next=message(w);w.postMessage({version:1,kind:'init',id:1,module:Buffer.from(proceduralSample(options)).toString('base64'),parameters:[],width:2,height:2,fps:30});const result=await next;assert.equal(result.kind,'error');assert.match(result.message,new RegExp(code));}finally{await w.terminate();}});
class MockWorker{static all=[];messages=[];terminated=false;onmessage=null;onerror=null;constructor(){MockWorker.all.push(this);}postMessage(data){this.messages.push(data);}terminate(){this.terminated=true;}reply(data){this.onmessage?.({data:{version:1,...data}});}}
test('native raster coalesces seek requests, isolates instances and discards results after destruction',()=>{const original=globalThis.Worker;globalThis.Worker=MockWorker;try{const component=proceduralDocument().nodes[0].components[0],a=new AnimationProceduralRaster(component,1),wa=MockWorker.all.at(-1),b=new AnimationProceduralRaster(component,1),wb=MockWorker.all.at(-1);a.apply(.1);wa.reply({kind:'ready',id:1});a.apply(.2);a.apply(.3);assert.equal(wa.messages.length,2);assert.equal(wb.messages.length,1);wa.reply({kind:'frame',id:2,frame:3,elapsedMs:1,memoryBytes:65536,buffer:new ArrayBuffer(16)});assert.equal(wa.messages.length,3);assert.equal(wa.messages[2].frame,9);wa.reply({kind:'frame',id:3,frame:9,elapsedMs:1,memoryBytes:65536,buffer:new ArrayBuffer(16)});assert.equal(a.pending,false);assert.equal(a.frame,9);assert.equal(b.frame,-1);const late=wa.onmessage;a.destroy();late({data:{version:1,kind:'frame',id:3,frame:9,buffer:new ArrayBuffer(16)}});assert.equal(a.pixels,null);assert.equal(wa.terminated,true);assert.equal(wa.onmessage,null);b.destroy();assert.equal(wb.terminated,true);}finally{globalThis.Worker=original;}});
test('native raster deadline terminates an unresponsive worker without blocking the host',t=>{const original=globalThis.Worker;globalThis.Worker=MockWorker;t.mock.timers.enable({apis:['setTimeout']});try{const a=new AnimationProceduralRaster(proceduralDocument().nodes[0].components[0],1),w=MockWorker.all.at(-1);t.mock.timers.tick(5001);assert.equal(w.terminated,true);assert.match(a.error,/E_PROCEDURAL_DEADLINE/);a.destroy();}finally{globalThis.Worker=original;t.mock.timers.reset();}});

test('procedural playback crosses the original frame boundary and supports distant bidirectional seeks', async () => {
  const w=worker();
  const send=async payload=>{const next=message(w);w.postMessage({version:1,id:1,...payload});return next;};
  try {
    assert.equal((await send({kind:'init',module:Buffer.from(proceduralSample()).toString('base64'),parameters:[],width:2,height:2,fps:60})).kind,'ready');
    for (const frame of [36000,36001,36060,360000000,3,36001]) {
      const result=await send({kind:'render',frame});
      assert.equal(result.kind,'frame');
      assert.equal(result.frame,frame);
      assert.ok(Math.abs(result.time-frame/60)<1e-7);
      assert.equal(result.buffer.byteLength,16);
    }
  } finally {await w.terminate();}
});
