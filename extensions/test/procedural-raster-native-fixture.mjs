import {Camera2D, Entity, HaiyueEngine, Transform2D} from '@haiyue/engine';
import {Animation2DComponent, Animation2DRenderSystem, Animation2DSystem} from '@haiyue/extensions/animation';

const result = document.querySelector('#result');
const counters = {workers: 0, terminated: 0, textures: 0, destroyed: 0, uploads: 0, pixels: []};
const NativeWorker = globalThis.Worker;
globalThis.Worker = class extends NativeWorker {
  constructor(url, options) { super(url, options); this.raster = options?.name === 'Haiyue procedural raster'; if (this.raster) counters.workers++; }
  terminate() { if (this.raster) { this.raster = false; counters.terminated++; } return super.terminate(); }
};
const textures = new WeakSet(), create = GPUDevice.prototype.createTexture, destroy = GPUTexture.prototype.destroy, write = GPUQueue.prototype.writeTexture;
GPUDevice.prototype.createTexture = function(descriptor) {
  const texture = create.call(this, descriptor);
  if (descriptor.label?.startsWith('Animation2D.procedural:')) { textures.add(texture); counters.textures++; }
  return texture;
};
GPUTexture.prototype.destroy = function() { if (textures.delete(this)) counters.destroyed++; return destroy.call(this); };
GPUQueue.prototype.writeTexture = function(destination, data, ...args) {
  if (textures.has(destination.texture)) { counters.uploads++; counters.pixels = [...new Uint8Array(data.buffer, data.byteOffset, data.byteLength)]; }
  return write.call(this, destination, data, ...args);
};
const frames = async count => { for (let i = 0; i < count; i++) await new Promise(resolve => requestAnimationFrame(resolve)); };

async function main() {
  const source = await (await fetch('./sample.json')).json();
  const engine = new HaiyueEngine({canvas: document.querySelector('canvas'), devicePixelRatio: 1, msaaSamples: 4, renderProfile: 'simple', clearColor: {r: 0, g: 0, b: 0, a: 1}});
  await engine.init();
  const errors = [];
  engine.device.addEventListener('uncapturederror', event => errors.push(event.error.message));
  engine.device.pushErrorScope('validation');
  const camera = new Entity().addComponent(new Camera2D({width: 2, height: 2, designWidth: 2, designHeight: 2, viewportMode: 'fit'}));
  const scene = engine.createScene({camera: {type: '2d', entity: camera}, render2D: false, render3D: false, gui: false});
  scene.addSystem(new Animation2DSystem({priority: -10, assetManager: engine.assetManager}));
  scene.addSystem(new Animation2DRenderSystem(engine, camera, {loadOp: 'clear'}));
  const player = new Animation2DComponent(source, {autoplay: false});
  const entity = new Entity().addComponent(new Transform2D()).addComponent(player);
  scene.add(entity); engine.switchScene(scene).run();
  async function settle(time) {
    for (let i = 0; i < 300; i++) {
      if (player.runtimeStats.proceduralError) throw Error(player.runtimeStats.proceduralError);
      if (player.runtimeStats.visualCount === 1 && player.runtimeStats.proceduralPendingCount === 0 && Math.abs(player.runtimeStats.proceduralFrameTime - time) < .0001) {
        await frames(4); await engine.device.queue.onSubmittedWorkDone(); return;
      }
      await frames(1);
    }
    throw Error('Procedural worker did not settle: ' + JSON.stringify(player.runtimeStats));
  }
  window.rasterProbe = {
    async seek(time) { player.seek(time); await settle(time); return this.snapshot(); },
    snapshot() { return {stats: player.runtimeStats, counters: structuredClone(counters), errors: [...errors]}; },
    async finish() {
      scene.remove(entity); await frames(6); await engine.device.queue.onSubmittedWorkDone();
      const scoped = await engine.device.popErrorScope(); if (scoped) errors.push(scoped.message);
      const report = this.snapshot();
      result.textContent = JSON.stringify({status: errors.length ? 'failed' : 'passed', ...report});
      result.dataset.status = errors.length ? 'failed' : 'passed';
    },
    destroy() { engine.destroy(); },
  };
  await settle(0); document.body.dataset.ready = 'true';
}
main().catch(error => { result.textContent = JSON.stringify({status: 'failed', error: String(error.stack ?? error)}); result.dataset.status = 'failed'; });
