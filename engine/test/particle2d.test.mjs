import assert from 'node:assert/strict';
import test from 'node:test';
import { ParticleEmitter2D } from '../dist/components.js';
import { Entity, World } from '../dist/index.js';
import { Particle2DSystem } from '../dist/systems.js';

function snapshot(emitter) {
  return Array.from(emitter.instanceData.subarray(0, emitter.activeParticles * 8));
}

test('ParticleEmitter2D uses deterministic fixed-capacity SoA simulation', () => {
  const options = {
    maxParticles: 16,
    emissionRate: 10,
    burst: 3,
    seed: 42,
    lifetime: [1, 2],
    speed: [5, 10],
    angle: [-1, 1],
    startSize: [2, 4],
    endSize: [0, 1],
    shape: 'box',
    shapeSize: [20, 10],
  };
  const first = new ParticleEmitter2D(options).advance(0.5);
  const second = new ParticleEmitter2D(options).advance(0.5);
  assert.equal(first.activeParticles, 8);
  assert.deepEqual(snapshot(first), snapshot(second));
  assert.ok(snapshot(first).every(Number.isFinite));

  first.emit(16);
  assert.equal(first.activeParticles, first.maxParticles);
});

test('ParticleEmitter2D seek rebuilds the same state and dead slots are reused', () => {
  const options = {
    maxParticles: 32,
    emissionRate: 12,
    burst: 2,
    seed: 9,
    lifetime: 0.2,
    speed: 4,
    angle: 0.25,
    gravity: [0, -2],
    startSize: 3,
    endSize: 1,
  };
  const stepped = new ParticleEmitter2D(options);
  for (let index = 0; index < 30; index++) stepped.advance(1 / 60);
  const sought = new ParticleEmitter2D(options).seek(0.5);
  assert.equal(sought.activeParticles, stepped.activeParticles);
  assert.deepEqual(snapshot(sought), snapshot(stepped));

  sought.emitting = false;
  sought.advance(1);
  assert.equal(sought.activeParticles, 0);
  sought.emit(4);
  assert.equal(sought.activeParticles, 4);
});

test('Particle2DSystem clamps suspended-tab delta and skips disabled hierarchies', () => {
  const world = new World('particles');
  const active = new ParticleEmitter2D({ maxParticles: 8, emissionRate: 10, lifetime: 10 });
  const disabled = new ParticleEmitter2D({ maxParticles: 8, emissionRate: 10, lifetime: 10 });
  const activeEntity = new Entity('active').addComponent(active);
  const disabledEntity = new Entity('disabled').addComponent(disabled);
  disabledEntity.disabled = true;
  world.addEntity(activeEntity);
  world.addEntity(disabledEntity);
  world.addSystem(new Particle2DSystem({ maxDeltaSeconds: 0.1 }));

  world.update(0, 1000);
  assert.equal(active.simulationTime, 0.1);
  assert.equal(active.activeParticles, 1);
  assert.equal(disabled.simulationTime, 0);
});

test('ParticleEmitter2D rejects unsafe capacities and ranges', () => {
  assert.throws(() => new ParticleEmitter2D({ maxParticles: 0 }), /maxParticles/);
  assert.throws(() => new ParticleEmitter2D({ lifetime: [1, 0] }), /lifetime range/);
  assert.throws(() => new ParticleEmitter2D({ startColor: [1, 1, 1, 2] }), /startColor/);
  assert.throws(() => new ParticleEmitter2D().seek(-1), /seek seconds/);
});

test('particle dynamics use per-particle age for atlas frames, curves and rotation', () => {
  const emitter = new ParticleEmitter2D({ maxParticles: 4, emissionRate: 0, lifetime: 2, speed: 0, gravity: [0, 0], startSize: 10, endSize: 10,
    startColor: [1, 1, 1, 1], endColor: [1, 1, 1, 1], dynamics: { version: 1, angularVelocity: [2, 2], aspectRatio: .5,
      sizeOverLife: [0, 0, .5, 1, 1, .5], opacityOverLife: [0, 0, .5, 1, 1, 0], flipbook: { columns: 2, rows: 2, frames: 4, fps: 4, mode: 'loop' } } });
  emitter.emit(1); emitter.advance(.5); emitter.emit(1);
  const data = emitter.renderInstanceData;
  assert.equal(data[8], 0); assert.equal(data[9], .5); assert.equal(data[24], 0); assert.equal(data[25], 0);
  assert.equal(data[2], 2.5); assert.equal(data[12], 5); assert.equal(data[3], 1); assert.equal(data[7], .5);
  assert.equal(data[18], 0); assert.equal(data[23], 0);
});

test('seeded dynamics seek includes prewarm and reconstructs noise, depth and random atlas frames', () => {
  const options = { maxParticles: 32, emissionRate: 10, lifetime: 3, speed: 15, dynamics: { version: 1, prewarm: 1,
    turbulence: { strength: [5, 10], frequency: .1, speed: .2, seed: 7 }, drag: .1,
    depth: { range: [-20, 20], distance: 100 }, flipbook: { columns: 4, rows: 2, frames: 8, fps: 0, mode: 'random-frame', randomStart: true } } };
  const stepped = new ParticleEmitter2D(options), sought = new ParticleEmitter2D(options);
  for (let i = 0; i < 120; i++) stepped.advance(1 / 60);
  sought.seek(1);
  assert.equal(sought.activeParticles, stepped.activeParticles);
  const original = Array.from(sought.renderInstanceData);
  assert.deepEqual(Array.from(sought.renderInstanceData), Array.from(stepped.renderInstanceData));
  sought.seek(1); assert.deepEqual(Array.from(sought.renderInstanceData), original);
  assert.throws(() => new ParticleEmitter2D({ dynamics: { version: 1, opacityOverLife: [0, 1, .5, 0] } }), /opacityOverLife/);
});

test('velocity trail stretches only the selected sprite axis and preserves width', () => {
  const emitter = new ParticleEmitter2D({ maxParticles: 1, emissionRate: 0, lifetime: 2, speed: 100, angle: Math.PI / 2,
    startSize: 10, endSize: 10, dynamics: { version: 1, aspectRatio: .25, trail: { seconds: .2, maxLength: 15, axis: 'y' } } }).emit(1);
  assert.equal(emitter.renderInstanceData[2], 2.5); assert.equal(emitter.renderInstanceData[12], 25);
  assert.ok(Math.abs(emitter.renderInstanceData[3]) < .00001);
});

test('lifetime sprite interpolation spans each particle life and reuses the 64-byte instance stream', () => {
  const e = new ParticleEmitter2D({ maxParticles: 1, emissionRate: 0, lifetime: 4, speed: 0, dynamics: { version: 1, flipbook: { columns: 2, rows: 2, frames: 4, fps: 0, mode: 'lifetime', blend: true } } }).emit(1);
  e.advance(.5); const data = e.renderInstanceData;
  assert.equal(data.byteLength, 64); assert.equal(data[8], 0); assert.equal(data[13], .5); assert.equal(data[15], .5);
  e.advance(3); assert.equal(data[8], .5); assert.equal(data[9], .5); assert.equal(data[15], 0);
});

test('coherent birth direction preserves speed and never adds acceleration after emission', () => {
  const e = new ParticleEmitter2D({ maxParticles: 8, emissionRate: 0, lifetime: 5, speed: 10, angle: Math.PI / 2, gravity: [0, 0], dynamics: { version: 1,
    initialDirectionNoise: { amplitude: .6, frequency: .2, phase: [0, 0], seed: 7 } } }).emit(8);
  e.advance(.5); const first = Array.from(e.instanceData);
  assert.ok(Math.abs(Math.hypot(first[0], first[1]) - 5) < 1e-5);
  for (let i = 1; i < 8; i++) { assert.equal(first[i * 8], first[0]); assert.equal(first[i * 8 + 1], first[1]); }
  e.advance(.5); assert.ok(Math.abs(e.instanceData[0] - first[0] * 2) < 1e-5); assert.ok(Math.abs(e.instanceData[1] - first[1] * 2) < 1e-5);
  const options = { maxParticles: 16, emissionRate: 8, lifetime: 3, speed: [8, 10], dynamics: { version: 1, prewarm: 1, initialDirectionNoise: { amplitude: .6, frequency: .2, phase: [0, .1], seed: 7 } } };
  const a = new ParticleEmitter2D(options).seek(1), b = new ParticleEmitter2D(options);
  for (let i = 0; i < 120; i++) b.advance(1 / 60);
  assert.deepEqual(snapshot(a), snapshot(b));
});

test('automatic emission drops over-capacity births and retains partition-independent rates', () => {
  const e = new ParticleEmitter2D({ maxParticles: 4, emissionRate: 60, lifetime: 10 });
  assert.doesNotThrow(() => e.advance(.25)); assert.equal(e.activeParticles, 4);
  assert.doesNotThrow(() => e.advance(.25)); assert.equal(e.activeParticles, 4);
  assert.throws(() => e.emit(5), /emit count/);
  const stepped = new ParticleEmitter2D({ maxParticles: 20, emissionRate: 10, lifetime: 10 });
  for (let i = 0; i < 30; i++) stepped.advance(1 / 60);
  assert.equal(stepped.activeParticles, 5);
});

test('particle numeric boundaries remain finite after Float32 rotation and depth storage', () => {
  for (const dynamics of [{ version: 1, rotation: [1e40, 1e40] }, { version: 1, angularVelocity: [-1e40, 0] },
    { version: 1, depth: { range: [-99999.998, -99999.998], distance: 100000 } },
    { version: 1, depth: { range: [0, 1e40], distance: 100000 } }]) assert.throws(() => new ParticleEmitter2D({ dynamics }), /Particle dynamics/);
  const e = new ParticleEmitter2D({ maxParticles: 1, emissionRate: 0, lifetime: 10, speed: 0, dynamics: {
    version: 1, rotation: [1e38, 1e38], angularVelocity: [1e38, 1e38], depth: { range: [-99999.99, -99999.99], distance: 100000 },
  } }).emit(1);
  e.advance(.25); assert.ok(e.renderInstanceData.every(Number.isFinite)); assert.ok(Math.abs(e.renderInstanceData[3]) <= Math.PI * 2);
});

test('random-frame mode chooses a deterministic birth frame without requiring randomStart', () => {
  const options = { maxParticles: 32, emissionRate: 0, lifetime: 10, seed: 42, dynamics: { version: 1,
    flipbook: { columns: 4, rows: 2, frames: 8, fps: 0, mode: 'random-frame' } } };
  const a = new ParticleEmitter2D(options).emit(32), b = new ParticleEmitter2D(options).emit(32), frames = [];
  for (let i = 0; i < 32; i++) frames.push([a.renderInstanceData[i * 16 + 8], a.renderInstanceData[i * 16 + 9]].join(','));
  assert.equal(new Set(frames).size, 8); assert.deepEqual(a.renderInstanceData, b.renderInstanceData);
  a.advance(.25);
  for (let i = 0; i < 32; i++) assert.equal([a.renderInstanceData[i * 16 + 8], a.renderInstanceData[i * 16 + 9]].join(','), frames[i]);
});

test('render packing reuses its stream without allocating per-particle subarray views', () => {
  const e = new ParticleEmitter2D({ maxParticles: 100, emissionRate: 0, lifetime: 10 }).emit(100), render = e.renderInstanceData;
  const original = Float32Array.prototype.subarray; let views = 0;
  Float32Array.prototype.subarray = function(...args) { views++; return original.apply(this, args); };
  try { for (let i = 0; i < 60; i++) e.advance(1 / 60); }
  finally { Float32Array.prototype.subarray = original; }
  assert.equal(views, 0); assert.equal(e.renderInstanceData, render);
  for (let i = 0; i < 100; i++) for (let channel = 0; channel < 8; channel++) assert.equal(render[i * 16 + channel], e.instanceData[i * 8 + channel]);
});
