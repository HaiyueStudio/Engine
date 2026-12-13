import test from 'node:test';
import assert from 'node:assert/strict';
import { Camera2D, Entity, World, Transform2D } from '@haiyue/engine';
import { ParticleEmitter2D } from '@haiyue/engine/components';
import { Particle2DSystem, Particle2DRenderSystem } from '@haiyue/engine/systems';
import { Animation2DComponent, Animation2DSystem } from '../dist/animation.js';
import { ANIMATION_FORMAT, ANIMATION_VERSION, HYA_PARTICLE_DYNAMICS_EXTENSION_ID } from '@haiyue/animation-spec';
import { createAuditGpuDevice, getAuditGpuDeviceState } from '../../scripts/benchmark/real-renderer-audit-device.mjs';
const document = components => ({ format: ANIMATION_FORMAT, version: ANIMATION_VERSION, canvas: { width: 100, height: 100, coordinateSystem: 'screen-y-down' }, duration: 20, nodes: [{ id: 'node', components }] });

test('stream music tolerates decode/render jitter and still honors explicit seeks and pause', t => {
  const original = globalThis.Audio, elements = [];
  globalThis.Audio = class {
    physical = 0; seeks = 0; paused = true; duration = 20;
    constructor() { elements.push(this); }
    get currentTime() { return this.physical; } set currentTime(value) { this.physical = value; this.seeks++; }
    play() { this.paused = false; return Promise.resolve(); } pause() { this.paused = true; } removeAttribute() {} load() {}
  };
  t.after(() => { if (original === undefined) delete globalThis.Audio; else globalThis.Audio = original; });
  const source = { ...document([{ type: 'audio', resource: 'music', playbackProfile: 'stream', loop: true }]), resources: [{ id: 'music', type: 'audio', uri: 'data:audio/mpeg;base64,AA==' }] };
  const component = new Animation2DComponent(source), world = new World(); world.addEntity(new Entity().addComponent(new Transform2D()).addComponent(component)); world.addSystem(new Animation2DSystem());
  world.update(0, 0); const element = elements[0]; element.physical = .17;
  for (const delta of [33, 220, 33, 350, 33]) { element.physical += delta / 1000; world.update(0, delta); }
  assert.equal(element.seeks, 0, 'ordinary jitter cannot seek the decoder every frame');
  component.seek(5); world.update(0, 0); assert.equal(element.seeks, 1); assert.equal(element.currentTime, 5);
  component.pause(); world.update(0, 0); assert.equal(element.paused, true); world.destroy();
});

test('a slow continuous frame never reconstructs a prewarmed particle timeline', t => {
  const original = ParticleEmitter2D.prototype.seek; let seeks = 0;
  ParticleEmitter2D.prototype.seek = function(...args) { seeks++; return original.apply(this, args); }; t.after(() => { ParticleEmitter2D.prototype.seek = original; });
  const source = { ...document([{ type: 'particle2d', maxParticles: 2, emissionRate: 1, lifetime: [1, 2], speed: [1, 1], angle: [0, 0], startSize: [2, 2], endSize: [2, 2], startColor: [1, 1, 1, 1], endColor: [1, 1, 1, 0], dynamics: { version: 1, prewarm: 10 } }]), extensionsUsed: [HYA_PARTICLE_DYNAMICS_EXTENSION_ID], extensionsRequired: [HYA_PARTICLE_DYNAMICS_EXTENSION_ID] };
  const component = new Animation2DComponent(source).seek(0), world = new World(); world.addEntity(new Entity().addComponent(new Transform2D()).addComponent(component)); world.addSystem(new Animation2DSystem());
  world.update(0, 0); assert.equal(seeks, 1); world.update(500, 500); assert.equal(seeks, 1);
  component.seek(2); world.update(500, 0); assert.equal(seeks, 2); world.destroy();
});

test('birth direction noise reflects handedness with the HYA emission angle', () => {
  const source = { ...document([{ type: 'particle2d', maxParticles: 1, emissionRate: 0, burst: 1, lifetime: [5, 5], speed: [10, 10], angle: [-Math.PI / 2, -Math.PI / 2], startSize: [2, 2], endSize: [2, 2], startColor: [1, 1, 1, 1], endColor: [1, 1, 1, 1], dynamics: { version: 1, initialDirectionNoise: { amplitude: -.6, frequency: .2, phase: [0, 0], seed: 7 } } }]), extensionsUsed: [HYA_PARTICLE_DYNAMICS_EXTENSION_ID], extensionsRequired: [HYA_PARTICLE_DYNAMICS_EXTENSION_ID] };
  const component = new Animation2DComponent(source), world = new World(); world.addEntity(new Entity().addComponent(new Transform2D()).addComponent(component)); world.addSystem(new Animation2DSystem()); world.update(0, 0);
  const emitter = [...world.entities.values()].map(entity => entity.getComponent(ParticleEmitter2D)).find(Boolean);
  assert.equal(emitter.dynamics.initialDirectionNoise.amplitude, .6); assert.deepEqual(emitter.angle, [Math.PI / 2, Math.PI / 2]); world.destroy();
});

function timelineFixture(prewarm = 0, options = {}, duration = 2, capacity = 32) {
  const particle = { type: 'particle2d', maxParticles: capacity, emissionRate: 10, lifetime: [10, 10], speed: [10, 10], angle: [0, 0], gravity: [0, 0], startSize: [2, 2], endSize: [2, 2], startColor: [1, 1, 1, 1], endColor: [1, 1, 1, 1], dynamics: { version: 1, prewarm } };
  const source = { ...document([particle]), duration, extensionsUsed: [HYA_PARTICLE_DYNAMICS_EXTENSION_ID], extensionsRequired: [HYA_PARTICLE_DYNAMICS_EXTENSION_ID] };
  const component = new Animation2DComponent(source, options), world = new World(), simulation = new Particle2DSystem({ priority: 10, maxDeltaSeconds: .01 });
  world.addEntity(new Entity().addComponent(new Transform2D()).addComponent(component)); world.addSystem(new Animation2DSystem({ priority: -10 })); world.addSystem(simulation); world.update(0, 0);
  const entity = [...world.entities.values()].find(entity => entity.getComponent(ParticleEmitter2D)), emitter = entity.getComponent(ParticleEmitter2D);
  return { world, component, entity, emitter, simulation };
}
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-5, `${actual} != ${expected}`);

test('HYA slow frames preserve accumulated time, particle ages and births without changing standalone clamping', () => {
  const slow = timelineFixture(), fine = timelineFixture(), standalone = new ParticleEmitter2D({ maxParticles: 32, emissionRate: 10, lifetime: 10 });
  slow.world.addEntity(new Entity().addComponent(standalone));
  try {
    slow.world.update(500, 500); for (let i = 0; i < 5; i++) fine.world.update((i + 1) * 100, 100);
    close(slow.emitter.simulationTime, .5); close(fine.emitter.simulationTime, .5); close(standalone.simulationTime, .01);
    assert.equal(slow.emitter.activeParticles, 5); assert.equal(fine.emitter.activeParticles, 5);
    for (let i = 0; i < 5 * 8; i++) close(slow.emitter.instanceData[i], fine.emitter.instanceData[i]);
    assert.ok(slow.simulation.entitySet.get(slow.world).has(slow.entity), 'the private emitter still matches the Engine base-component query');
  } finally { slow.world.destroy(); fine.world.destroy(); }
});

test('first-frame prewarm executes once and HYA pause, speed, seek, loop and final hold retain the same clock', () => {
  const f = timelineFixture(1), final = timelineFixture(1, { loop: false });
  try {
    close(f.emitter.simulationTime, 1); assert.equal(f.emitter.activeParticles, 10);
    f.world.update(0, 0); close(f.emitter.simulationTime, 1);
    f.component.setSpeed(2); f.world.update(100, 100); close(f.component.currentTime, .2); close(f.emitter.simulationTime, 1.2);
    f.component.setSpeed(0); f.world.update(500, 500); close(f.emitter.simulationTime, 1.2); assert.equal(f.emitter.playing, false);
    f.component.setSpeed(1); f.world.update(100, 100); close(f.emitter.simulationTime, 1.3);
    f.component.pause(); f.world.update(500, 500); close(f.emitter.simulationTime, 1.3);
    f.component.play(); f.world.update(100, 100); close(f.emitter.simulationTime, 1.4);
    f.component.seek(1.9); f.world.update(0, 0); close(f.emitter.simulationTime, 2.9);
    f.world.update(200, 200); close(f.component.currentTime, .1); close(f.emitter.simulationTime, 1.1); assert.equal(f.emitter.activeParticles, 11);
    final.world.update(1500, 1500); final.world.update(500, 500); assert.equal(final.component.playing, false); close(final.emitter.simulationTime, 3);
  } finally { f.world.destroy(); final.world.destroy(); }
});

test('large HYA time gaps use bounded coarse substeps while preserving the complete elapsed time', t => {
  const f = timelineFixture(0, {}, 20, 20000), advance = ParticleEmitter2D.prototype.advance; let steps = 0;
  ParticleEmitter2D.prototype.advance = function(...args) { steps++; return advance.apply(this, args); };
  t.after(() => { ParticleEmitter2D.prototype.advance = advance; });
  try {
    f.world.update(5000, 5000); close(f.emitter.simulationTime, 5); close(f.component.currentTime, 5);
    assert.equal(steps, 100); assert.equal(f.emitter.activeParticles, 50);
  } finally { f.world.destroy(); }
});

test('timeline-owned particles remain visible to the normal Engine renderer query and instance upload', () => {
  const f = timelineFixture(), device = createAuditGpuDevice(), audit = getAuditGpuDeviceState(device);
  const camera = new Entity().addComponent(new Transform2D()).addComponent(new Camera2D({ width: 64, height: 64 }));
  const renderer = new Particle2DRenderSystem({ device, displayWidth: 64, displayHeight: 64, format: 'rgba8unorm', msaaSamples: 1, reverseZ: false, getDepthFormat: () => 'depth24plus' }, camera);
  const target = device.createTexture({ size: [64, 64], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT });
  const depth = device.createTexture({ size: [64, 64], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });
  try {
    f.world.addEntity(camera); f.world.addSystem(renderer); f.world.update(500, 500);
    assert.ok(renderer.entitySet.get(f.world).has(f.entity));
    const encoder = device.createCommandEncoder(), passEncoder = encoder.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store' }], depthStencilAttachment: { view: depth.createView(), depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 1 } });
    renderer.record(f.world, { device, encoder, passEncoder }); passEncoder.end(); device.queue.submit([encoder.finish()]);
    assert.equal(renderer.stats.particleCount, 5); assert.equal(renderer.stats.uploadedBytes, 5 * 64); assert.equal(audit.getCallCount('renderPass.draw'), 1);
  } finally { f.world.destroy(); target.destroy(); depth.destroy(); }
});

test('terminal stream failures count once and stop busy retries while autoplay and pause interruptions can recover', async t => {
  const original = globalThis.Audio, elements = [], settle = () => new Promise(setImmediate); let failure = 'NotSupportedError';
  globalThis.Audio = class {
    paused = true; duration = 20; currentTime = 0; calls = 0; onerror = null; error = null;
    constructor() { this.failure = failure; elements.push(this); }
    play() { this.calls++; if (this.failure) return Promise.reject(Object.assign(new Error(this.failure), { name: this.failure })); this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; } removeAttribute() {} load() {}
  };
  t.after(() => { if (original === undefined) delete globalThis.Audio; else globalThis.Audio = original; });
  const source = { ...document([{ type: 'audio', resource: 'a', playbackProfile: 'stream' }]), resources: [{ id: 'a', type: 'audio', uri: 'data:audio/mpeg;base64,AA==' }] };
  const world = new World(), player = new Animation2DComponent(source); world.addEntity(new Entity().addComponent(new Transform2D()).addComponent(player)); world.addSystem(new Animation2DSystem());
  try {
    for (let i = 0; i < 5; i++) { world.update(i * 33, i ? 33 : 0); await settle(); }
    assert.equal(elements[0].calls, 1); assert.equal(player.runtimeStats.failedResourceCount, 1);
    elements[0].error = { code: 3 }; elements[0].onerror(); assert.equal(player.runtimeStats.failedResourceCount, 1);
  } finally { world.destroy(); }
  assert.equal(elements[0].onerror, null);
  for (const name of ['NotAllowedError', 'AbortError']) {
    failure = name;
    const retry = new World(), recovering = new Animation2DComponent(source); retry.addEntity(new Entity().addComponent(new Transform2D()).addComponent(recovering)); retry.addSystem(new Animation2DSystem());
    try {
      retry.update(0, 0); await settle(); const audio = elements.at(-1);
      assert.equal(recovering.runtimeStats.failedResourceCount, 0); audio.failure = null;
      retry.update(33, 33); await settle(); assert.equal(audio.calls, 2); assert.equal(audio.paused, false);
      recovering.setSpeed(0); retry.update(33, 33); await settle(); assert.equal(audio.paused, true);
      recovering.setSpeed(1); retry.update(33, 33); await settle(); assert.equal(audio.paused, false); assert.equal(audio.playbackRate, 1);
      assert.equal(recovering.runtimeStats.failedResourceCount, 0);
      audio.error = { code: 4 }; audio.onerror(); assert.equal(recovering.runtimeStats.failedResourceCount, 1);
      const attempts = audio.calls; retry.update(33, 33); await settle(); assert.equal(audio.calls, attempts);
    } finally { retry.destroy(); }
  }
});
