import test from 'node:test';
import assert from 'node:assert/strict';
import { ImageEffectPass, PostProcessRenderer } from '../dist/postprocess.js';
import { createAuditGpuDevice, getAuditGpuDeviceState } from '../../scripts/benchmark/real-renderer-audit-device.mjs';
import { PipelineWarmupPlan } from '../dist/experimental/renderer.js';

test('bloom separates extraction/combine uniforms, reuses scratch and releases GPU ownership', async () => {
  const uploads = [], device = createAuditGpuDevice({ behaviors: { 'queue.writeBuffer': ({ args }) => { uploads.push({ buffer: args[0], data: new Float32Array(args[2].slice(0)) }); } } }), audit = getAuditGpuDeviceState(device);
  const source = device.createTexture({ size: [32, 16], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING });
  const target = device.createTexture({ size: [32, 16], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT });
  const pass = new ImageEffectPass({ kind: 'bloom', strength: 1.2, threshold: .5 }); pass.prepare(device, 'rgba8unorm', 32, 16);
  const plan = new PipelineWarmupPlan(); pass.contributePipelineWarmup(plan, device); await plan.run();
  const allocated = audit.getCallCount('device.createTexture'), pipelines = audit.getCallCount('device.createRenderPipeline');
  for (let i = 0; i < 2; i++) { const encoder = device.createCommandEncoder(); pass.apply(encoder, source, target.createView(), device); device.queue.submit([encoder.finish()]); }
  assert.equal(audit.getCallCount('device.createTexture'), allocated);
  assert.equal(audit.getCallCount('device.createRenderPipeline'), pipelines);
  const phases = uploads.filter(item => item.buffer.descriptor.label === 'ImageEffect.parameters');
  assert.equal(phases.length, 2); assert.notEqual(phases[0].buffer, phases[1].buffer); assert.equal(phases[0].data[0], 1); assert.equal(phases[1].data[0], 2);
  pass.destroy(); pass.destroy(); source.destroy(); target.destroy();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(audit.snapshot().resources.texture.live, 0); assert.equal(audit.snapshot().resources.buffer.live, 0);
});

test('changed displacement time preserves recorded uniforms and all GPU ownership until frame cancellation', async () => {
  const device = createAuditGpuDevice(), audit = getAuditGpuDeviceState(device);
  const source = device.createTexture({ size: [16, 16], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING });
  const pass = new ImageEffectPass({ kind: 'displacement', normal: source, strength: .1, normalScale: [1, 1], secondaryScale: 1.333, flow1: [1, 0], flow2: [0, 1] });
  pass.prepare(device, 'rgba8unorm', 16, 16); const cancel = [];
  for (let i = 0; i < 2; i++) { pass.time = i; pass.record({ device, encoder: device.createCommandEncoder(), afterSubmit() {}, afterCancel(callback) { cancel.push(callback); } }, source, source.createView()); }
  assert.equal(audit.snapshot().resources.buffer.live, 3, 'two changed snapshots plus unused second phase');
  pass.destroy(); assert.ok(audit.snapshot().resources.buffer.live > 0); assert.equal(audit.snapshot().resources.texture.live, 2);
  for (const callback of cancel) callback(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(audit.snapshot().resources.buffer.live, 0); assert.equal(audit.snapshot().resources.texture.live, 1); source.destroy();
});

test('the public renderer can remove and re-add every image effect without losing GPU ownership', async () => {
  const device = createAuditGpuDevice(), audit = getAuditGpuDeviceState(device);
  const normal = device.createTexture({ size: [16, 16], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING });
  const target = device.createTexture({ size: [32, 16], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT });
  const renderer = new PostProcessRenderer(); renderer.prepare({ device, width: 32, height: 16, format: 'rgba8unorm' });
  const run = passes => { const encoder = device.createCommandEncoder(); renderer.run(encoder, passes, target.createView()); device.queue.submit([encoder.finish()]); };
  for (const options of [
    { kind: 'local-contrast', strength: .4, radius: 6 },
    { kind: 'bloom', strength: 1.2, threshold: .5 },
    { kind: 'displacement', normal, strength: .1, normalScale: [1, 1], secondaryScale: 1.333, flow1: [1, 0], flow2: [0, 1] },
  ]) {
    const pass = new ImageEffectPass(options); run([pass]); run([]); run([pass]); run([]);
  }
  renderer.destroy(); normal.destroy(); target.destroy(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(audit.snapshot().resources.texture.live, 0); assert.equal(audit.snapshot().resources.buffer.live, 0);
});

test('a late warmup from a released generation cannot replace a re-prepared effect pipeline', async () => {
  const oldDevice = createAuditGpuDevice(), used = [], pipelines = [];
  const newDevice = createAuditGpuDevice({ behaviors: { 'renderPass.setPipeline': ({ args }) => used.push(args[0]) } });
  let finishOld;
  const oldCreate = oldDevice.createRenderPipelineAsync.bind(oldDevice), newCreate = newDevice.createRenderPipelineAsync.bind(newDevice);
  oldDevice.createRenderPipelineAsync = descriptor => descriptor.label === 'ImageEffect.pipeline'
    ? new Promise(resolve => { finishOld = () => oldCreate(descriptor).then(resolve); }) : oldCreate(descriptor);
  newDevice.createRenderPipelineAsync = async descriptor => { const pipeline = await newCreate(descriptor); if (descriptor.label === 'ImageEffect.pipeline') pipelines.push(pipeline); return pipeline; };
  const pass = new ImageEffectPass({ kind: 'local-contrast', strength: .4 }); pass.prepare(oldDevice, 'rgba8unorm', 32, 16);
  assert.throws(() => pass.prepare(oldDevice, 'rgba8unorm', 32, 16), /already prepared/);
  const oldPlan = new PipelineWarmupPlan(); pass.contributePipelineWarmup(oldPlan, oldDevice); const oldRun = oldPlan.run();
  for (let i = 0; !finishOld && i < 20; i++) await new Promise(resolve => setImmediate(resolve)); assert.ok(finishOld);
  pass.destroy(); pass.prepare(newDevice, 'rgba8unorm', 32, 16);
  const newPlan = new PipelineWarmupPlan(); pass.contributePipelineWarmup(newPlan, newDevice); assert.equal((await newPlan.run()).status, 'completed');
  await finishOld(); await oldRun;
  const source = newDevice.createTexture({ size: [32, 16], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING });
  const target = newDevice.createTexture({ size: [32, 16], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT });
  const encoder = newDevice.createCommandEncoder(); pass.apply(encoder, source, target.createView(), newDevice); newDevice.queue.submit([encoder.finish()]);
  assert.equal(used[0], pipelines[0]); assert.equal(used.at(-1), pipelines[0]);
  assert.equal(getAuditGpuDeviceState(newDevice).getCallCount('device.createRenderPipeline'), 0);
  pass.destroy(); source.destroy(); target.destroy(); await new Promise(resolve => setImmediate(resolve));
  for (const device of [oldDevice, newDevice]) { const audit = getAuditGpuDeviceState(device); assert.equal(audit.snapshot().resources.texture.live, 0); assert.equal(audit.snapshot().resources.buffer.live, 0); }
});

test('a failed preparation releases partial allocations and permits a successful retry', async () => {
  const device = createAuditGpuDevice(), audit = getAuditGpuDeviceState(device), create = device.createTexture.bind(device);
  device.createTexture = descriptor => { if (descriptor.label === 'ImageEffect.blurred') throw new Error('allocation failed'); return create(descriptor); };
  const pass = new ImageEffectPass({ kind: 'bloom', strength: 1, threshold: .5 });
  assert.throws(() => pass.prepare(device, 'rgba8unorm', 32, 16), /allocation failed/);
  device.createTexture = create; pass.prepare(device, 'rgba8unorm', 32, 16); pass.destroy();
  await new Promise(resolve => setImmediate(resolve)); assert.equal(audit.snapshot().resources.texture.live, 0); assert.equal(audit.snapshot().resources.buffer.live, 0);
});
