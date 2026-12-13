import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMATION_FORMAT, ANIMATION_VERSION, parseAnimation, encodeAnimationBinary, parseParticleDynamics, parseHyaImageEffects, HYA_IMAGE_EFFECTS_EXTENSION_ID as IMAGE, HYA_PARTICLE_DYNAMICS_EXTENSION_ID as PARTICLES } from '../dist/index.js';
const particle = { type: 'particle2d', maxParticles: 2, emissionRate: 1, lifetime: [1, 2], speed: [1, 1], angle: [0, 0], startSize: [5, 5], endSize: [5, 5], startColor: [1, 1, 1, 1], endColor: [1, 1, 1, 1], dynamics: { version: 1, prewarm: 1, flipbook: { columns: 2, rows: 2, frames: 4, fps: 4, mode: 'loop' } } };
const fixture = () => ({ format: ANIMATION_FORMAT, version: ANIMATION_VERSION, canvas: { width: 100, height: 100, coordinateSystem: 'screen-y-down' }, duration: 2, nodes: [{ id: 'p', components: [structuredClone(particle)] }], extensionsUsed: [PARTICLES, IMAGE], extensionsRequired: [PARTICLES, IMAGE], extensions: { [IMAGE]: { version: 1, content: [{ kind: 'local-contrast', strength: .4, radius: 6 }], composition: [{ kind: 'bloom', strength: 1, threshold: .5, radius: 6 }] } } });
test('current HYA binary preserves required dynamics and ordered image effect metadata', () => {
  const source = fixture(), parsed = parseAnimation(encodeAnimationBinary(source));
  assert.deepEqual(parsed.nodes[0].components[0].dynamics, particle.dynamics);
  assert.deepEqual(parseHyaImageEffects(parsed.extensions[IMAGE]), source.extensions[IMAGE]);
  source.extensionsRequired = [IMAGE]; assert.throws(() => parseAnimation(source), /required explicitly/);
});
test('image effects reject unknown shader input and invalid/encoded normal maps', () => {
  for (const value of [{ version: 1, content: [{ kind: 'bloom', strength: NaN, threshold: .5, radius: 6 }] }, { version: 1, shader: 'arbitrary' }, { version: 2 }]) assert.throws(() => parseHyaImageEffects(value));
  const source = fixture(); source.extensions[IMAGE].content = [{ kind: 'displacement', normal: 'normal', strength: .01, normalScale: [1, 1], secondaryScale: 1.333, flow1: [0, .1], flow2: [0, -.1] }];
  assert.throws(() => parseAnimation(source), /linear image/);
  source.resources = [{ id: 'normal', type: 'image', uri: 'data:image/png;base64,AA==', width: 1, height: 1 }];
  assert.throws(() => parseAnimation(source), /linear image/); source.resources[0].colorSpace = 'linear'; assert.doesNotThrow(() => parseAnimation(source));
});
test('untrusted particle dynamics reject malformed curves, atlases and fields', () => {
  for (const value of [{ version: 1, shader: 'code' }, { version: 1, rotation: null }, { version: 1, colorMin: 0, colorMax: 0 }, { version: 1, opacityOverLife: [0, 0, .5, 1] }, { version: 1, flipbook: { columns: 2, rows: 2, frames: 5, fps: 10, mode: 'loop' } }, { version: 1, depth: { range: [-2, 2], distance: 1 } }, { version: 1, colorMin: [0, 0, 0], colorMax: [1, 1, 1] }]) assert.throws(() => parseParticleDynamics(value));
});

test('bloom response and blended lifetime atlas metadata round trip with strict bounds', () => {
  const source = fixture();
  source.nodes[0].components[0].dynamics.flipbook = { columns: 2, rows: 2, frames: 4, fps: 0, mode: 'lifetime', blend: true };
  source.extensions[IMAGE].composition[0] = { kind: 'bloom', strength: 1, threshold: .5, radius: 6, sigma: 2.333, downsample: 8, saturation: 1, response: 'multiply' };
  const parsed = parseAnimation(encodeAnimationBinary(source));
  assert.deepEqual(parsed.nodes[0].components[0].dynamics, source.nodes[0].components[0].dynamics);
  assert.deepEqual(parseHyaImageEffects(parsed.extensions[IMAGE]), source.extensions[IMAGE]);
  for (const patch of [{ downsample: 9 }, { downsample: 1.5 }, { saturation: 3 }, { response: 'shader' }]) {
    assert.throws(() => parseHyaImageEffects({ version: 1, composition: [{ ...source.extensions[IMAGE].composition[0], ...patch }] }));
  }
  assert.throws(() => parseParticleDynamics({ version: 1, flipbook: { ...source.nodes[0].components[0].dynamics.flipbook, blend: 1 } }));
});

test('birth direction noise stays separate from acceleration and rejects invalid descriptors', () => {
  const source = fixture(), noise = { amplitude: -.6, frequency: .2, phase: [0, .1], seed: 7 };
  source.nodes[0].components[0].dynamics.initialDirectionNoise = noise;
  const parsed = parseAnimation(encodeAnimationBinary(source)); assert.deepEqual(parsed.nodes[0].components[0].dynamics.initialDirectionNoise, noise);
  for (const patch of [{ amplitude: 7 }, { frequency: -1 }, { phase: [.2, .1] }, { phase: [0, Infinity] }, { seed: .5 }, { shader: 'code' }]) assert.throws(() => parseParticleDynamics({ version: 1, initialDirectionNoise: { ...noise, ...patch } }));
});

test('particle Float32 ranges and quantized near planes reject invalid GPU values before playback', () => {
  for (const dynamics of [{ version: 1, rotation: [1e40, 1e40] }, { version: 1, angularVelocity: [0, 1e40] },
    { version: 1, depth: { range: [-99999.998, -99999.998], distance: 100000 } },
    { version: 1, depth: { range: [0, 1e40], distance: 100000 } }]) {
    const source = fixture(); source.nodes[0].components[0].dynamics = dynamics;
    assert.throws(() => parseAnimation(source)); assert.throws(() => encodeAnimationBinary(source));
  }
  const source = fixture(); source.nodes[0].components[0].dynamics = { version: 1, rotation: [1e38, 1e38], angularVelocity: [-1e38, 1e38], depth: { range: [-99999.99, -99999.99], distance: 100000 } };
  assert.deepEqual(parseAnimation(encodeAnimationBinary(source)).nodes[0].components[0].dynamics, source.nodes[0].components[0].dynamics);
});
