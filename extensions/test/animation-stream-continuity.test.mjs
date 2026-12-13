import test from 'node:test';
import assert from 'node:assert/strict';
import { Entity, World, Transform2D } from '@haiyue/engine';
import { ParticleEmitter2D } from '@haiyue/engine/components';
import { Animation2DComponent, Animation2DSystem } from '../dist/animation.js';
import { ANIMATION_FORMAT, ANIMATION_VERSION, HYA_PARTICLE_DYNAMICS_EXTENSION_ID } from '@haiyue/animation-spec';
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
