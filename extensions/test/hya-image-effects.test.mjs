import test from 'node:test';
import assert from 'node:assert/strict';
import { Animation2DComponent, HyaImageEffectsSystem } from '../dist/animation.js';
import { World } from '@haiyue/engine';
import { parseAnimation, ANIMATION_FORMAT, ANIMATION_VERSION, HYA_IMAGE_EFFECTS_EXTENSION_ID as ID } from '@haiyue/animation-spec';
import { createAuditGpuDevice, getAuditGpuDeviceState } from '../../scripts/benchmark/real-renderer-audit-device.mjs';
const fixture = content => parseAnimation({ format: ANIMATION_FORMAT, version: ANIMATION_VERSION, canvas: { width: 64, height: 32, coordinateSystem: 'screen-y-down' }, duration: 1, nodes: [{ id: 'root' }], resources: [{ id: 'normal', type: 'image', uri: 'data:image/png;base64,AA==', width: 1, height: 1, colorSpace: 'linear' }], extensionsUsed: [ID], extensionsRequired: [ID], extensions: { [ID]: { version: 1, content, composition: [] } } });
const displacement = { kind: 'displacement', normal: 'normal', strength: .01, normalScale: [1, 1], secondaryScale: 1.333, flow1: [0, .1], flow2: [0, -.1] };
function host() {
  const device = createAuditGpuDevice(), target = device.createTexture({ size: [64, 32], format: 'rgba8unorm', usage: GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
  return { device, target, engine: { device }, options: { stage: 'content', target: () => target } };
}
test('HYA image effects prepare asynchronously and record ordered canvas effects without per-frame allocation', async () => {
  const h = host(), audit = getAuditGpuDeviceState(h.device), animation = new Animation2DComponent(fixture([{ kind: 'local-contrast', strength: .4, radius: 6 }, { kind: 'bloom', strength: 1, threshold: .5, radius: 6 }]));
  const system = new HyaImageEffectsSystem(h.engine, animation, h.options); await system.ready;
  const textures = audit.getCallCount('device.createTexture'), pipelines = audit.getCallCount('device.createRenderPipeline');
  for (let i = 0; i < 2; i++) { const encoder = h.device.createCommandEncoder(); system.record(new World(), { device: h.device, encoder }); h.device.queue.submit([encoder.finish()]); }
  assert.equal(system.stats.draws, 4); assert.equal(audit.getCallCount('commandEncoder.copyTextureToTexture'), 4);
  assert.equal(audit.getCallCount('device.createTexture'), textures); assert.equal(audit.getCallCount('device.createRenderPipeline'), pipelines);
  system.destroy(); h.target.destroy(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(audit.snapshot().resources.texture.live, 0); assert.equal(audit.snapshot().resources.buffer.live, 0);
});
test('destroying an effect owner releases a late image lease and never prepares GPU passes', async () => {
  const h = host(); let finish, released = 0, signal;
  const assetManager = { loadTexture(_uri, options) { signal = options.signal; return new Promise(resolve => { finish = resolve; }); } };
  const system = new HyaImageEffectsSystem(h.engine, new Animation2DComponent(fixture([displacement])), { ...h.options, assetManager });
  system.destroy(); assert.ok(signal.aborted);
  finish({ value: h.target, release() { released++; } }); await system.ready; assert.equal(released, 1); assert.equal(system.stats.disposed, true); h.target.destroy();
});
test('missing effect resource host fails explicitly and leaves no GPU residue', async () => {
  const h = host(), system = new HyaImageEffectsSystem(h.engine, new Animation2DComponent(fixture([displacement])), h.options);
  await assert.rejects(system.ready, /AssetManager/); assert.equal(system.stats.failed, true); system.destroy(); h.target.destroy();
});

test('static input caches only its static prefix and invalidates after resource replacement', async () => {
  const h = host(), assetManager = { async loadTexture() { return { value: h.target, release() {} }; } };
  const system = new HyaImageEffectsSystem(h.engine, new Animation2DComponent(fixture([{ kind: 'local-contrast', strength: .4, radius: 6 }, displacement])), { ...h.options, staticInput: true, assetManager }); await system.ready;
  const record = () => { const encoder = h.device.createCommandEncoder(); system.record(new World(), { device: h.device, encoder }); h.device.queue.submit([encoder.finish()]); };
  record(); record(); assert.equal(system.stats.draws, 3); assert.equal(system.stats.cachedFrames, 1);
  system.invalidate(); record(); assert.equal(system.stats.draws, 5); system.destroy(); h.target.destroy(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(getAuditGpuDeviceState(h.device).snapshot().resources.texture.live, 0);
});
test('image leases and scratch survive destruction before a recorded frame is cancelled', async () => {
  const h = host(); let released = 0; const cancel = [];
  const assetManager = { async loadTexture() { return { value: h.target, release() { released++; } }; } };
  const system = new HyaImageEffectsSystem(h.engine, new Animation2DComponent(fixture([displacement])), { ...h.options, assetManager }); await system.ready;
  system.record(new World(), { device: h.device, encoder: h.device.createCommandEncoder(), afterSubmit() {}, afterCancel(callback) { cancel.push(callback); } });
  system.destroy(); await new Promise(resolve => setImmediate(resolve)); assert.equal(released, 0);
  for (const callback of cancel) callback(); await new Promise(resolve => setImmediate(resolve)); assert.equal(released, 1);
  assert.equal(getAuditGpuDeviceState(h.device).snapshot().resources.texture.live, 1); h.target.destroy();
});

test('a cancelled first frame cannot publish an uninitialized static cache', async () => {
  const h = host(), system = new HyaImageEffectsSystem(h.engine, new Animation2DComponent(fixture([{ kind: 'local-contrast', strength: .4, radius: 6 }])), { ...h.options, staticInput: true }); await system.ready;
  const cancellations = [];
  system.record(new World(), { device: h.device, encoder: h.device.createCommandEncoder(), afterSubmit() {}, afterCancel(callback) { cancellations.push(callback); } });
  for (const cancel of cancellations) cancel();
  const encoder = h.device.createCommandEncoder(); system.record(new World(), { device: h.device, encoder }); h.device.queue.submit([encoder.finish()]);
  assert.equal(system.stats.draws, 2); assert.equal(system.stats.cachedFrames, 0);
  system.destroy(); h.target.destroy();
});
