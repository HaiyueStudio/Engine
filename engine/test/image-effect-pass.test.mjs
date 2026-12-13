import test from 'node:test';
import assert from 'node:assert/strict';
import { ImageEffectPass } from '../dist/postprocess.js';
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
