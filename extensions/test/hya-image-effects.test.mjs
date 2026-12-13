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
  const h = { device, target, engine: { device } }; h.options = { stage: 'content', target: () => h.target }; return h;
}
function frame(device) {
  const submitted = [], cancelled = [], context = { device, encoder: device.createCommandEncoder(), afterSubmit(callback) { submitted.push(callback); }, afterCancel(callback) { cancelled.push(callback); } };
  return { context, submit() { device.queue.submit([context.encoder.finish()]); for (const callback of submitted.splice(0)) callback(device.queue); cancelled.length = 0; }, cancel() { for (const callback of cancelled.splice(0)) callback(); submitted.length = 0; } };
}
async function settled(condition) { for (let i = 0; !condition() && i < 30; i++) await new Promise(resolve => setImmediate(resolve)); assert.ok(condition()); }
function resizedTarget(h, width, height) { const previous = h.target; h.target = h.device.createTexture({ size: [width, height], format: 'rgba8unorm', usage: previous.usage }); return previous; }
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
  const record = () => { const recording = frame(h.device); system.record(new World(), recording.context); recording.submit(); };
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

test('a pending cache producer cannot be reused by another encoder before it submits', async () => {
  const h = host(), system = new HyaImageEffectsSystem(h.engine, new Animation2DComponent(fixture([{ kind: 'local-contrast', strength: .4, radius: 6 }])), { ...h.options, staticInput: true }); await system.ready;
  const a = frame(h.device), b = frame(h.device); system.record(new World(), a.context); system.record(new World(), b.context);
  assert.equal(system.stats.draws, 2); assert.equal(system.stats.cachedFrames, 0);
  a.cancel(); b.submit();
  const c = frame(h.device); system.record(new World(), c.context); c.submit(); assert.equal(system.stats.draws, 3);
  const d = frame(h.device); system.record(new World(), d.context); d.cancel();
  const e = frame(h.device); system.record(new World(), e.context); e.submit();
  assert.equal(system.stats.draws, 3); assert.equal(system.stats.cachedFrames, 2, 'cancelling a reader retains a committed cache');
  system.destroy(); h.target.destroy(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(getAuditGpuDeviceState(h.device).snapshot().resources.texture.live, 0);
});

test('invalidation cannot publish an old pending producer over a newer frame', async () => {
  const h = host(), system = new HyaImageEffectsSystem(h.engine, new Animation2DComponent(fixture([{ kind: 'local-contrast', strength: .4, radius: 6 }])), { ...h.options, staticInput: true }); await system.ready;
  const a = frame(h.device); system.record(new World(), a.context); system.invalidate();
  const b = frame(h.device); system.record(new World(), b.context); b.submit(); a.submit();
  const c = frame(h.device); system.record(new World(), c.context); c.submit();
  assert.equal(system.stats.draws, 3); assert.equal(system.stats.cachedFrames, 0);
  const d = frame(h.device); system.record(new World(), d.context); d.submit(); assert.equal(system.stats.cachedFrames, 1);
  system.destroy(); h.target.destroy(); await new Promise(resolve => setImmediate(resolve)); assert.equal(getAuditGpuDeviceState(h.device).snapshot().resources.texture.live, 0);
});

test('encoders without a submission boundary render safely without publishing a speculative cache', async () => {
  const h = host(), system = new HyaImageEffectsSystem(h.engine, new Animation2DComponent(fixture([{ kind: 'local-contrast', strength: .4, radius: 6 }])), { ...h.options, staticInput: true }); await system.ready;
  for (let i = 0; i < 2; i++) { const encoder = h.device.createCommandEncoder(); system.record(new World(), { device: h.device, encoder }); h.device.queue.submit([encoder.finish()]); }
  assert.equal(system.stats.draws, 2); assert.equal(system.stats.cachedFrames, 0); system.destroy(); h.target.destroy();
});

test('resize retains the main pipeline and asynchronously prepares the new blur before a resumed draw', async () => {
  const h = host(), audit = getAuditGpuDeviceState(h.device), system = new HyaImageEffectsSystem(h.engine, new Animation2DComponent(fixture([{ kind: 'local-contrast', strength: .4, radius: 6 }])), h.options); await system.ready;
  const pipelines = audit.getCallCount('device.createRenderPipelineAsync'), sync = audit.getCallCount('device.createRenderPipeline'), previous = resizedTarget(h, 128, 64);
  system.resize(); assert.equal(system.stats.pending, true);
  system.record(new World(), frame(h.device).context); assert.equal(system.stats.draws, 0);
  await settled(() => !system.stats.pending); assert.equal(system.stats.failed, false);
  const resumed = frame(h.device); system.record(new World(), resumed.context); resumed.submit();
  assert.equal(system.stats.draws, 1); assert.equal(audit.getCallCount('device.createRenderPipeline'), sync);
  assert.equal(audit.getCallCount('device.createRenderPipelineAsync'), pipelines + 1, 'only the resized Gaussian is compiled again');
  system.destroy(); previous.destroy(); h.target.destroy(); await new Promise(resolve => setImmediate(resolve)); assert.equal(audit.snapshot().resources.texture.live, 0);
});

test('only the latest resize preparation can publish completion or failure', async () => {
  const h = host(), system = new HyaImageEffectsSystem(h.engine, new Animation2DComponent(fixture([{ kind: 'local-contrast', strength: .4, radius: 6 }])), h.options); await system.ready;
  const pending = [], create = h.device.createRenderPipelineAsync.bind(h.device);
  h.device.createRenderPipelineAsync = descriptor => new Promise((resolve, reject) => pending.push({ resolve: () => create(descriptor).then(resolve), reject }));
  const old = resizedTarget(h, 128, 64); system.resize(); await settled(() => pending.length === 1);
  const middle = resizedTarget(h, 256, 128); system.resize(); await settled(() => pending.length === 2);
  pending[0].reject(new Error('obsolete resize compilation failed')); await new Promise(resolve => setImmediate(resolve)); assert.equal(system.stats.pending, true); assert.equal(system.stats.failed, false);
  await pending[1].resolve(); await settled(() => !system.stats.pending); assert.equal(system.stats.failed, false);
  const recording = frame(h.device); system.record(new World(), recording.context); recording.submit(); assert.equal(system.stats.draws, 1);
  system.destroy(); old.destroy(); middle.destroy(); h.target.destroy(); await new Promise(resolve => setImmediate(resolve));
  const audit = getAuditGpuDeviceState(h.device); assert.equal(audit.snapshot().resources.texture.live, 0); assert.equal(audit.snapshot().resources.buffer.live, 0);
});

test('destroy during resize prevents late warmup completion from reviving resources', async () => {
  const h = host(), system = new HyaImageEffectsSystem(h.engine, new Animation2DComponent(fixture([{ kind: 'local-contrast', strength: .4, radius: 6 }])), h.options); await system.ready;
  let finish; const create = h.device.createRenderPipelineAsync.bind(h.device);
  h.device.createRenderPipelineAsync = descriptor => new Promise(resolve => { finish = () => create(descriptor).then(resolve); });
  const previous = resizedTarget(h, 128, 64); system.resize(); await settled(() => !!finish); system.destroy(); previous.destroy(); h.target.destroy();
  await finish(); await new Promise(resolve => setImmediate(resolve)); assert.equal(system.stats.disposed, true); assert.equal(system.stats.pending, false);
  const audit = getAuditGpuDeviceState(h.device); assert.equal(audit.snapshot().resources.texture.live, 0); assert.equal(audit.snapshot().resources.buffer.live, 0);
});

test('a failed current resize is observable and releases the failed preparation', async () => {
  const h = host(), system = new HyaImageEffectsSystem(h.engine, new Animation2DComponent(fixture([{ kind: 'local-contrast', strength: .4, radius: 6 }])), h.options); await system.ready;
  h.device.createRenderPipelineAsync = async () => { throw new Error('resize compilation failed'); };
  const previous = resizedTarget(h, 128, 64); system.resize(); await settled(() => system.stats.failed);
  assert.equal(system.stats.pending, false); assert.throws(() => system.record(new World(), frame(h.device).context), /Failed to compile/);
  system.destroy(); previous.destroy(); h.target.destroy(); await new Promise(resolve => setImmediate(resolve));
  const audit = getAuditGpuDeviceState(h.device); assert.equal(audit.snapshot().resources.texture.live, 0); assert.equal(audit.snapshot().resources.buffer.live, 0);
});

test('resize retains old recorded textures until cancellation and preserves only the new cache', async () => {
  const h = host(), system = new HyaImageEffectsSystem(h.engine, new Animation2DComponent(fixture([{ kind: 'local-contrast', strength: .4, radius: 6 }])), { ...h.options, staticInput: true }); await system.ready;
  const oldFrame = frame(h.device); system.record(new World(), oldFrame.context); const previous = resizedTarget(h, 128, 64); system.resize();
  await settled(() => !system.stats.pending); const latest = frame(h.device); system.record(new World(), latest.context); latest.submit(); oldFrame.cancel();
  const cached = frame(h.device); system.record(new World(), cached.context); cached.submit(); assert.equal(system.stats.cachedFrames, 1); assert.equal(system.stats.draws, 2);
  system.destroy(); previous.destroy(); h.target.destroy(); await new Promise(resolve => setImmediate(resolve));
  const audit = getAuditGpuDeviceState(h.device); assert.equal(audit.snapshot().resources.texture.live, 0); assert.equal(audit.snapshot().resources.buffer.live, 0);
});
