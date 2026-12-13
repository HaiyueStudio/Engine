import { PostProcessPass, getPostProcessTextureView } from './PostProcessPass';
import { GaussianBlurPass } from './GaussianBlurPass';
import { getPrecompiledShaderPassRuntime } from '../shader/PrecompiledShaderRuntime';
import { IMAGE_EFFECTS_SHADER_ARTIFACT } from '../shaders/generated/postprocess-image-effects-artifact.generated';
import { PrecompiledUniformBlockWriter } from '../shader/PrecompiledShaderRuntime';
import { getPostProcessRecording, setPostProcessSubmission } from './PostProcessSubmission';
import { SubmissionLifetime } from '../rtt/SubmissionLifetime';
import { PostProcessViewUniforms } from './PostProcessViewUniforms';
import type { RenderCommandContext } from '../core/RenderCommandContext';
import type { PipelineWarmupPlan } from '../renderer/PipelineWarmup';

export type ImageEffectPassOptions =
  | Readonly<{ kind: 'local-contrast'; strength: number; radius?: number; sigma?: number; downsample?: number }>
  | Readonly<{ kind: 'bloom'; strength: number; threshold: number; radius?: number; sigma?: number; downsample?: number; saturation?: number; response?: 'normalized' | 'multiply' }>
  | Readonly<{ kind: 'displacement'; strength: number; normal: GPUTexture; mask?: GPUTexture; normalScale: readonly [number, number]; secondaryScale: number; flow1: readonly [number, number]; flow2: readonly [number, number] }>;

/** A single immutable effect, usable in a postprocess chain or an offscreen composition. */
export class ImageEffectPass extends PostProcessPass {
  readonly label = 'ImageEffect';
  time = 0;
  private device: GPUDevice | undefined;
  private format!: GPUTextureFormat;
  private pipeline: GPURenderPipeline | null = null;
  private module!: GPUShaderModule;
  private pipelineLayout!: GPUPipelineLayout;
  private layout!: GPUBindGroupLayout;
  private sampler!: GPUSampler;
  private repeat!: GPUSampler;
  private fallback!: GPUTexture;
  private readonly params = [new PostProcessViewUniforms(), new PostProcessViewUniforms()];
  private readonly boundBuffers: (GPUBuffer | undefined)[] = [];
  private gpuLifetime: SubmissionLifetime | undefined;
  private texturesLifetime: SubmissionLifetime | undefined;
  private frame = 0;
  private writer!: PrecompiledUniformBlockWriter;
  private blur: GaussianBlurPass | undefined;
  private reduced: GPUTexture | undefined;
  private blurred: GPUTexture | undefined;
  private source: GPUTexture | undefined;
  private groups: (GPUBindGroup | undefined)[] = [];
  private dead = false;
  private generation = 0;
  constructor(readonly options: ImageEffectPassOptions) {
    super();
    if (!Number.isFinite(options.strength) || options.strength < 0 || options.strength > (options.kind === 'displacement' ? .25 : 8)) throw new RangeError('Invalid image effect strength');
    if (options.kind !== 'displacement') {
      if (options.radius !== undefined && (!Number.isFinite(options.radius) || options.radius < 0 || options.radius > 128)) throw new RangeError('Invalid image effect radius');
      if (options.sigma !== undefined && (!Number.isFinite(options.sigma) || options.sigma <= 0 || options.sigma > 128)) throw new RangeError('Invalid image effect sigma');
      if (options.downsample !== undefined && (!Number.isInteger(options.downsample) || options.downsample < 1 || options.downsample > 8)) throw new RangeError('Invalid image effect downsample');
      if (options.kind === 'bloom' && (options.saturation !== undefined && (!Number.isFinite(options.saturation) || options.saturation < 0 || options.saturation > 2) || options.response !== undefined && options.response !== 'normalized' && options.response !== 'multiply')) throw new RangeError('Invalid bloom response');
      if (options.kind === 'bloom' && (!Number.isFinite(options.threshold) || options.threshold < 0 || options.threshold > 1)) throw new RangeError('Invalid bloom threshold');
    } else if (![...options.normalScale, options.secondaryScale, ...options.flow1, ...options.flow2].every(Number.isFinite) || options.secondaryScale <= 0) throw new RangeError('Invalid displacement parameters');
  }
  prepare(device: GPUDevice, format: GPUTextureFormat, width: number, height: number): void {
    if (this.device) throw new Error('ImageEffectPass is already prepared');
    this.dead = false; this.generation++;
    this.device = device; this.format = format;
    try {
      const shader = getPrecompiledShaderPassRuntime(device, IMAGE_EFFECTS_SHADER_ARTIFACT, 'image-effects');
      this.layout = shader.bindGroupLayout;
      this.writer = new PrecompiledUniformBlockWriter(shader.pass, 'pass.imageEffectParameters');
      this.module = shader.module; this.pipelineLayout = shader.pipelineLayout;
      this.sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
      this.repeat = device.createSampler({ minFilter: 'linear', magFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
      this.fallback = device.createTexture({ label: 'ImageEffect.white', size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      const fallback = this.fallback;
      this.gpuLifetime = new SubmissionLifetime(device, () => fallback.destroy());
      device.queue.writeTexture({ texture: this.fallback }, new Uint8Array([255, 255, 255, 255]), {}, [1, 1]);
      for (const params of this.params) params.prepare(device, 'ImageEffect.parameters', this.writer.byteLength);
      this.resize(device, format, width, height);
    } catch (error) { this.destroy(); throw error; }
  }
  resize(device: GPUDevice, format: GPUTextureFormat, width: number, height: number): void {
    if (this.dead || device !== this.device) throw new Error('ImageEffectPass is not prepared for this device');
    if (format !== this.format) throw new Error('ImageEffectPass format changes require a new pass');
    this.releaseTextures(); this.source = undefined; this.groups = [];
    if (this.options.kind === 'displacement') return;
    const blur = this.blur = new GaussianBlurPass({ radius: this.options.radius ?? 6, sigma: this.options.sigma ?? 3 });
    const factor = this.options.downsample ?? 4;
    const w = Math.max(1, Math.ceil(width / factor)), h = Math.max(1, Math.ceil(height / factor));
    const make = (label: string) => device.createTexture({ label, size: [w, h], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
    const reduced = this.reduced = make('ImageEffect.quarter'); let blurred: GPUTexture | undefined;
    this.texturesLifetime = new SubmissionLifetime(device, () => { reduced.destroy(); blurred?.destroy(); blur.destroy(); });
    this.blurred = blurred = make('ImageEffect.blurred');
    blur.prepare(device, format, w, h);
  }
  override contributePipelineWarmup(plan: PipelineWarmupPlan, device: GPUDevice): void {
    const generation = this.generation, descriptor = this.pipelineDescriptor();
    this.addPipelineWarmup(plan, 'main:' + generation, 'Image effect ' + this.options.kind, device, () => descriptor, () => this.generation !== generation || this.pipeline !== null, pipeline => { if (this.generation === generation && !this.dead) this.pipeline = pipeline; });
    this.blur?.contributePipelineWarmup(plan, device);
  }
  private pipelineDescriptor(): GPURenderPipelineDescriptor {
    return { label: 'ImageEffect.pipeline', layout: this.pipelineLayout, vertex: { module: this.module, entryPoint: 'vs_main' }, fragment: { module: this.module, entryPoint: 'fs_main', targets: [{ format: this.format }] }, primitive: { topology: 'triangle-list' } };
  }
  apply(encoder: GPUCommandEncoder, src: GPUTexture, dstView: GPUTextureView, device: GPUDevice): void {
    if (this.dead || device !== this.device) throw new Error('ImageEffectPass is not prepared for this device');
    if (!Number.isFinite(this.time)) throw new RangeError('Image effect time must be finite');
    const recording = getPostProcessRecording(this);
    if (recording) { this.gpuLifetime!.retainSubmission(recording, recording.afterSubmit, recording.afterCancel); this.texturesLifetime?.retainSubmission(recording, recording.afterSubmit, recording.afterCancel); }
    this.frame++;
    if (this.source !== src) { this.source = src; this.groups = []; }
    const o = this.options;
    if (o.kind === 'displacement') { this.draw(encoder, src, src, dstView, 0, 4); return; }
    this.draw(encoder, src, src, getPostProcessTextureView(this.reduced!), 0, o.kind === 'bloom' ? 1 : 0);
    this.blur!.apply(encoder, this.reduced!, getPostProcessTextureView(this.blurred!), device);
    this.draw(encoder, this.blurred!, src, dstView, 1, o.kind === 'bloom' ? 2 : 3);
  }
  /** Encode into an externally owned frame, retaining resources until submission or cancellation. */
  record(context: RenderCommandContext, src: GPUTexture, dstView: GPUTextureView): void {
    setPostProcessSubmission(this, context.afterSubmit?.bind(context), context.afterCancel?.bind(context));
    try { this.apply(context.encoder, src, dstView, context.device); }
    finally { setPostProcessSubmission(this); }
  }
  private draw(encoder: GPUCommandEncoder, src: GPUTexture, original: GPUTexture, dst: GPUTextureView, slot: number, mode: number): void {
    const o = this.options, w = this.writer, device = this.device!;
    const settings = [mode, o.strength, o.kind === 'bloom' ? o.threshold : 0, o.kind === 'displacement' ? this.time : 0];
    const scale = o.kind === 'displacement' ? [...o.normalScale, o.secondaryScale, 0] : o.kind === 'bloom' ? [o.saturation ?? 0, +(o.response === 'multiply'), 1, 0] : [1, 1, 1, 0];
    const flow = o.kind === 'displacement' ? [...o.flow1, ...o.flow2] : [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) { w.setF32('settings', i, settings[i]!); w.setF32('scale', i, scale[i]!); w.setF32('flow', i, flow[i]!); }
    const buffer = this.params[slot]!.write(this, { viewKey: 'image-effect', frameId: this.frame }, w.buffer);
    if (this.boundBuffers[slot] !== buffer) { this.groups[slot] = undefined; this.boundBuffers[slot] = buffer; }
    const normal = o.kind === 'displacement' ? o.normal : this.fallback, mask = o.kind === 'displacement' ? o.mask ?? this.fallback : this.fallback;
    const group = this.groups[slot] ??= device.createBindGroup({ layout: this.layout, entries: [
      { binding: 0, resource: getPostProcessTextureView(src) }, { binding: 1, resource: this.sampler }, { binding: 2, resource: { buffer } },
      { binding: 3, resource: getPostProcessTextureView(original) }, { binding: 4, resource: getPostProcessTextureView(normal) }, { binding: 5, resource: getPostProcessTextureView(mask) }, { binding: 6, resource: this.repeat },
    ] });
    const pass = encoder.beginRenderPass({ label: 'ImageEffect.' + o.kind, colorAttachments: [{ view: dst, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }] });
    pass.setPipeline(this.pipeline ??= device.createRenderPipeline(this.pipelineDescriptor())); pass.setBindGroup(0, group); pass.draw(3); pass.end();
  }
  private releaseTextures(): void { this.texturesLifetime?.retire(); this.texturesLifetime = undefined; this.reduced = this.blurred = undefined; this.blur = undefined; }
  destroy(): void {
    if (this.dead) return; this.dead = true; this.generation++;
    this.releaseTextures(); for (const params of this.params) params.destroy();
    this.groups = []; this.boundBuffers.length = 0; this.source = undefined; this.pipeline = null;
    this.gpuLifetime?.retire(); this.gpuLifetime = undefined;
    this.device = undefined;
  }
}
