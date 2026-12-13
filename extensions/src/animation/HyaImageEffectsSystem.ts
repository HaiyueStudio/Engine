import { System, type World } from '@haiyue/engine';
import type { IEngine, RenderCommandContext } from '@haiyue/engine/extension-authoring';
import type { AssetHandle, AssetManager } from '@haiyue/engine/assets';
import { ImageEffectPass, type ImageEffectPassOptions } from '@haiyue/engine/postprocess';
import { PipelineWarmupPlan } from '@haiyue/engine/experimental/renderer';
import { HYA_IMAGE_EFFECTS_EXTENSION_ID, parseHyaImageEffects, decodeHyaDataUri, hyaResourceSha256, normalizeHyaResourceIntegrity, type HyaImageEffect } from '@haiyue/animation-spec';
import { Animation2DComponent } from './Animation2DComponent.js';
import type { Animation2DExtensionRegistry } from './Animation2DExtensionRegistry.js';

export interface HyaImageEffectsSystemOptions {
  readonly stage: 'content' | 'composition';
  /** Single-sampled, copyable color target of this isolated animation composition. */
  readonly target: () => GPUTexture;
  readonly assetManager?: AssetManager;
  readonly priority?: number;
  /** The host guarantees that input visuals remain static; cache effects before the first animated displacement. */
  readonly staticInput?: boolean;
}

/** Explicit host capability: process one isolated HYA canvas before or after its particle overlays. */
export class HyaImageEffectsSystem extends System {
  readonly ready: Promise<void>;
  private readonly abort = new AbortController();
  private readonly leases = new Map<string, AssetHandle<GPUTexture>>();
  private readonly passes: ImageEffectPass[] = [];
  private readonly effects: readonly HyaImageEffect[];
  private scratch: GPUTexture | undefined;
  private cached: GPUTexture | undefined;
  private cacheValid = false;
  private cacheRevision = 0;
  private cacheProducer: object | undefined;
  private staticPrefix = 0;
  private cachedFrames = 0;
  private readonly recordings = new Set<object>();
  private retirements: (() => void)[] = [];
  private dead = false;
  private pending = true;
  private failed: unknown;
  private draws = 0;
  private dimensions = '';
  private preparing: Promise<void> = Promise.resolve();
  readonly recoveryLabel: string;
  readonly recoverySource = { kind: 'render-system' as const, system: 'HyaImageEffectsSystem' };
  private readonly unregisterRecovery: (() => void) | undefined;
  private device: GPUDevice;
  constructor(engine: IEngine, private readonly animation: Animation2DComponent, private readonly options: HyaImageEffectsSystemOptions) {
    super(() => false);
    this.name = 'HyaImageEffectsSystem'; this.priority = options.priority ?? (options.stage === 'content' ? 5 : 20);
    this.device = engine.device; this.recoveryLabel = this.name + ':' + this.id;
    this.unregisterRecovery = engine.registerDeviceRecoveryParticipant?.(this);
    const definition = animation.animation.extensions[HYA_IMAGE_EFFECTS_EXTENSION_ID];
    this.effects = definition ? parseHyaImageEffects(definition)[options.stage] : [];
    if (options.staticInput) { const dynamic = this.effects.findIndex(effect => effect.kind === 'displacement' && [...effect.flow1, ...effect.flow2].some(value => value !== 0)); this.staticPrefix = dynamic < 0 ? this.effects.length : dynamic; }
    this.ready = this.load().catch(error => { this.failed = error; this.release(); throw error; });
    // Hosts may poll stats instead of awaiting; avoid an unhandled rejection in that path.
    void this.ready.catch(() => {});
  }
  static register(registry: Animation2DExtensionRegistry): () => void {
    return registry.register({ id: HYA_IMAGE_EFFECTS_EXTENSION_ID, create() { throw new Error('Image effects are document metadata, not a node component'); } });
  }
  get renderPipelineOptions() { return { pass: 'isolated' as const, loadOp: 'load' as const, sort: this.priority }; }
  get stats() { return Object.freeze({ pending: this.pending, failed: Boolean(this.failed), effectCount: this.effects.length, draws: this.draws, cachedFrames: this.cachedFrames, disposed: this.dead }); }
  private async load(): Promise<void> {
    const ids = new Set(this.effects.flatMap(effect => effect.kind === 'displacement' ? [effect.normal, ...(effect.mask ? [effect.mask] : [])] : []));
    if (ids.size && !this.options.assetManager) throw new Error('Image effects require an AssetManager');
    await Promise.all([...ids].map(async id => {
      const resource = this.animation.animation.resources.find(item => item.id === id);
      if (!resource || resource.type !== 'image' || resource.colorSpace !== 'linear') throw new Error('Image effect requires a linear image: ' + id);
      if (resource.uri.startsWith('data:') && resource.integrity) {
        const bytes = decodeHyaDataUri(resource.uri, 16 * 1024 * 1024).bytes;
        if (hyaResourceSha256(bytes) !== normalizeHyaResourceIntegrity(resource.integrity).digest) throw new Error('Image effect integrity mismatch: ' + id);
      }
      const lease = await this.options.assetManager!.loadTexture(resource.uri, { label: 'HYA image effect:' + id, signal: this.abort.signal, format: 'rgba8unorm', premultipliedAlpha: false, mipmaps: 'none', cacheKey: 'hya-linear:' + (resource.integrity ?? resource.uri) });
      if (this.dead || this.abort.signal.aborted) lease.release(); else this.leases.set(id, lease);
    }));
    if (this.dead) return;
    if (this.effects.length) { this.startPreparation(this.options.target(), false, this.abort.signal); await this.awaitPreparation(); }
    else this.pending = false;
  }
  record(_world: World, context: RenderCommandContext): this {
    if (this.dead || this.disabled || this.pending || !this.effects.length) return this;
    if (this.failed) throw this.failed;
    if (context.passEncoder) throw new Error('HYA image effects require an isolated render pass');
    const target = this.options.target(), dimensions = [target.width, target.height, target.format].join(':');
    if (this.dimensions !== dimensions) throw new Error('Call HyaImageEffectsSystem.resize() before rendering a resized target');
    if (context.afterSubmit && !this.recordings.has(context)) {
      this.recordings.add(context);
      const complete = () => {
        this.recordings.delete(context);
        if (!this.recordings.size) { const pending = this.retirements; this.retirements = []; for (const release of pending) this.retire(release); }
      };
      try { context.afterSubmit(complete); context.afterCancel?.(complete); } catch (error) { complete(); throw error; }
    }
    const restore = !!this.cached && this.cacheValid;
    if (restore) { context.encoder.copyTextureToTexture({ texture: this.cached! }, { texture: target }, [target.width, target.height]); this.cachedFrames++; }
    for (let index = restore ? this.staticPrefix : 0; index < this.passes.length; index++) {
      const pass = this.passes[index]!;
      context.encoder.copyTextureToTexture({ texture: target }, { texture: this.scratch! }, [target.width, target.height]);
      pass.time = this.animation.currentTime;
      pass.record(context, this.scratch!, target.createView()); this.draws++;
      if (this.cached && index + 1 === this.staticPrefix && !this.cacheProducer && context.afterSubmit) {
        const cached = this.cached, revision = this.cacheRevision, producer = this.cacheProducer = {};
        const complete = (submitted: boolean) => {
          if (this.cacheProducer !== producer) return;
          this.cacheProducer = undefined;
          if (submitted && !this.dead && this.cached === cached && revision === this.cacheRevision) this.cacheValid = true;
        };
        try {
          context.encoder.copyTextureToTexture({ texture: target }, { texture: cached }, [target.width, target.height]);
          context.afterSubmit(() => complete(true)); context.afterCancel?.(() => complete(false));
        } catch (error) { complete(false); throw error; }
      }
    }
    return this;
  }
  private prepare(target: GPUTexture, reuse: boolean): void {
    if (reuse) this.releaseTargets(); else this.releasePasses();
    const device = this.device;
    this.scratch = device.createTexture({ label: 'HYA image effect.source', size: [target.width, target.height], format: target.format, usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING });
    if (this.staticPrefix) this.cached = device.createTexture({ label: 'HYA static content', size: [target.width, target.height], format: target.format, usage: GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST });
    try {
      for (const [index, effect] of this.effects.entries()) {
        if (reuse) { this.passes[index]!.resize(device, target.format, target.width, target.height); continue; }
        const options: ImageEffectPassOptions = effect.kind === 'displacement' ? { kind: effect.kind, strength: effect.strength, normalScale: effect.normalScale, secondaryScale: effect.secondaryScale, flow1: effect.flow1, flow2: effect.flow2, normal: this.leases.get(effect.normal)!.value, ...(effect.mask ? { mask: this.leases.get(effect.mask)!.value } : {}) } : effect;
        const pass = new ImageEffectPass(options); this.passes.push(pass); pass.prepare(device, target.format, target.width, target.height);
      }
      this.dimensions = [target.width, target.height, target.format].join(':');
    } catch (error) { this.releasePasses(); throw error; }
  }
  resize(): void {
    if (this.dead || this.failed || !this.passes.length) return;
    const target = this.options.target();
    if (this.dimensions === [target.width, target.height, target.format].join(':')) { this.invalidate(); return; }
    this.startPreparation(target, this.dimensions.endsWith(':' + target.format), this.abort.signal);
  }
  invalidate(): void { this.cacheValid = false; this.cacheRevision++; }
  private startPreparation(target: GPUTexture, reuse: boolean, signal: AbortSignal): void {
    this.preparing = Promise.resolve(); this.pending = true;
    try { this.prepare(target, reuse); }
    catch (error) { this.failed = error; this.pending = false; this.releasePasses(); throw error; }
    const preparing: Promise<void> = this.warmup(signal).then(() => {
      if (!this.dead && preparing === this.preparing) this.pending = false;
    }, error => {
      if (!this.dead && preparing === this.preparing) { this.failed = error; this.pending = false; this.releasePasses(); throw error; }
    });
    this.preparing = preparing;
    void this.preparing.catch(() => {});
  }
  private async awaitPreparation(): Promise<void> {
    for (;;) {
      const preparing = this.preparing;
      try { await preparing; } catch (error) { if (preparing === this.preparing) throw error; }
      if (preparing === this.preparing) return;
    }
  }
  private async warmup(signal: AbortSignal): Promise<void> {
    const plan = new PipelineWarmupPlan('HYA image effects');
    for (const pass of this.passes) pass.contributePipelineWarmup(plan, this.device);
    const result = await plan.run({ signal }); if (result.status !== 'completed') throw result.error ?? new Error('Image effect warmup cancelled');
  }
  suspendForDeviceLoss(): void { this.preparing = Promise.resolve(); this.pending = true; this.releasePasses(); }
  async recoverGpuResource(device: GPUDevice, signal: AbortSignal): Promise<void> {
    if (this.dead || signal.aborted) return; this.device = device;
    await this.ready; if (this.dead || !this.effects.length) return;
    this.startPreparation(this.options.target(), false, signal); await this.awaitPreparation();
  }
  private releasePasses(): void {
    for (const pass of this.passes) pass.destroy(); this.passes.length = 0;
    this.releaseTargets(); this.dimensions = '';
  }
  private releaseTargets(): void {
    const scratch = this.scratch; if (scratch) this.retire(() => scratch.destroy());
    const cached = this.cached; if (cached) this.retire(() => cached.destroy()); this.cached = undefined; this.invalidate(); this.cacheProducer = undefined;
    this.scratch = undefined;
  }
  private retire(release: () => void): void {
    if (this.recordings.size) this.retirements.push(release);
    else void this.device.queue.onSubmittedWorkDone().then(release, release);
  }
  private release(): void { this.preparing = Promise.resolve(); this.pending = false; this.abort.abort(); this.releasePasses(); const leases = [...this.leases.values()]; this.leases.clear(); this.retire(() => { for (const lease of leases) lease.release(); }); }
  override destroy(): this { if (!this.dead) { this.dead = true; this.unregisterRecovery?.(); this.release(); } return super.destroy(); }
}
