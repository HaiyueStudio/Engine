import {acquireCoreBitmap} from './CoreBitmapLease.js';
import type {ParsedAnimation} from '@haiyue/animation-spec';
import type {World, Entity} from '@haiyue/engine/ecs';
import {isEntityDisabledInHierarchyCached, type IEngine} from '@haiyue/engine/extension-authoring';
import {Camera2D, Transform2D} from '@haiyue/engine/components';
import {AnimationVisual2D, isFullyTransparent} from '../AnimationVisual2D.js';
import {AnimationVectorCoverage, CoverageFrame} from '../AnimationVectorCoverage.js';
import type {AnimationTextBitmapSnapshot} from '../AnimationTextRasterizer.js';
import {compute2DViewProjection} from '../../utils/camera2d.js';
import type {RuntimeChannel, StateMachinePose} from '../../hya-state-machine/v2/runtime-types.js';
import {ProductionFrameError, type ProductionFrameRequest} from './FrameTransaction.js';
import type {ProductionDrawPlan} from '../layout/production/ProductionDrawPlan.js';
import {compileProductionCoreDrawPlan, type ProductionCoreDrawOptions} from './ProductionCoreDrawPlan.js';
import {CoreGeometrySnapshotCache} from './CoreGeometrySnapshotCache.js';
import type {ProductionCoreStateVisualRuntime} from './ProductionCoreStateVisualRuntime.js';
import {mat4} from 'wgpu-matrix';
import {writeAnimationVisualMatrix} from '../AnimationVisualMatrix.js';

export interface PreparedCompositionCore {
  readonly revision: string;
  collectTextSnapshots?(into: Map<NonNullable<AnimationVisual2D['textMaterial']>, AnimationTextBitmapSnapshot>): void;
  compile(): ProductionDrawPlan;
}
export interface CoreHitPose {
  readonly matrix: readonly [number,number,number,number,number,number];
  readonly visible: boolean;
}
export interface ProductionCompositionCore {
  measureGeometry?(time:number,channels:StateMachinePose['channels']):void;
  layoutSize?(node:string):readonly [number,number]|undefined;
  hitPose?(node: string, absentSlots: ReadonlySet<string>): CoreHitPose;
  prepare(time: number, channels: StateMachinePose['channels'], request: ProductionFrameRequest,readGridNumber?:import('./GridDrawing.js').ReadGridNumber): PreparedCompositionCore;
  dispose(): void;
}
/** Internal render adapter. Pure evaluation will use its original sampler port, not instantiate this adapter. */
export type ProductionCompositionCoreFactory = (animation: ParsedAnimation, channels: readonly RuntimeChannel[], part: string) => ProductionCompositionCore;

/** A working original core evaluator behind the immutable committed draw generation. No additional clock or draw owner. */
export class ProductionCoreCompositionVisual implements ProductionCompositionCore {
  private disposed = false;
  private previousPaint?: string;
  private previousValues: unknown[] = [];
  private pendingValues: unknown[] = [];
  private paintGeneration = 0;
  private readonly geometrySnapshots: CoreGeometrySnapshotCache;
  constructor(private readonly runtime: ProductionCoreStateVisualRuntime, private readonly world: World, private readonly camera: Entity,
    private readonly engine: IEngine, private readonly options: Omit<ProductionCoreDrawOptions, 'viewport' | 'dpr'>,
    private readonly release: () => void, private readonly outputViewport?: () => {width:number;height:number;x?:number;y?:number} | null | undefined,
    private readonly unclippedArtboard?: Readonly<{id:string;width:number;height:number}>) {
    this.geometrySnapshots = new CoreGeometrySnapshotCache(Math.min(options.maxGeometryBytes, 8 * 1024 * 1024));
  }
  hitPose(node: string, absentSlots: ReadonlySet<string>): CoreHitPose {return this.runtime.hitPose(node, absentSlots);}
  measureGeometry(time:number,channels:StateMachinePose['channels']){this.runtime.applyAuthoredMixedChannels(channels,time);}
  layoutSize(node:string) {return this.runtime.layoutSize(node);}
  prepare(time: number, channels: StateMachinePose['channels'], request: ProductionFrameRequest,readGridNumber?:import('./GridDrawing.js').ReadGridNumber): PreparedCompositionCore {
    this.live(); this.runtime.assertCoreResourcesReady();
    this.runtime.applyAuthoredMixedChannels(channels, time); this.runtime.assertCoreResourcesReady();
    this.runtime.applyGridDrawings(time,readGridNumber);
    if (this.world.destroyed || this.world.disabled) throw new ProductionFrameError('E_HYA_RUNTIME_DRAW', '$.core.world', 'core source world is not active');
    this.world.frameData.begin(this.world, this.engine, request.sequence, 0);
    const camera = this.camera.getComponent(Camera2D);
    if (!camera) throw new ProductionFrameError('E_HYA_RUNTIME_DRAW', '$.core.camera', 'the original 2D camera is required');
    if (this.unclippedArtboard) {
      const [w,h] = request.viewport;
      const board = this.unclippedArtboard;
      let width = board.width, height = board.height;
      for (const channel of channels) {
        if (channel.channel.target !== board.id || typeof channel.value !== 'number') continue;
        if (channel.channel.path === 'layout.width') width = channel.value;
        if (channel.channel.path === 'layout.height') height = channel.value;
      }
      const scale = Math.min(width > 0 ? w / width : Infinity, height > 0 ? h / height : Infinity);
      const x = (width - board.width) / 2, y = (board.height - height) / 2;
      let center = this.camera.getComponent(Transform2D);
      if (!center && (x || y)) {
        this.camera.addComponent(new Transform2D());
        center = this.camera.getComponent(Transform2D);
      }
      center?.setPosition(x,y);
      camera.designWidth = Number.isFinite(scale) ? w / scale : board.width;
      camera.designHeight = Number.isFinite(scale) ? h / scale : board.height;
    }
    const textMaterials = new Set<NonNullable<AnimationVisual2D['textMaterial']>>(), disabled = new Map();
    const projection=compute2DViewProjection(this.engine,this.camera,camera), output=this.outputViewport?.();
    const width=output?.width ?? request.viewport[0]*request.dpr, height=output?.height ?? request.viewport[1]*request.dpr;
    const glyphOpacities=new Map(channels.filter(v=>v.channel.path==='opacity').map(v=>[v.channel.target,Number(v.value)]));
    const ranks = new Map(channels.filter(v=>v.channel.path==='collection.rank').map(v=>[v.channel.target,Number(v.value)]));
    const targets = new Map(channels.filter(v=>v.channel.path==='drawRules.target').map(v=>[v.channel.target,Number(v.value)]));
    const paint = JSON.stringify([[...ranks],[...targets],request.viewport, request.dpr, [...projection]]);
    // Keep two flat snapshots so a failed material preparation cannot mutate
    // the previous revision. Compare matrix elements without serializing them.
    // Per-pass scratch only. Snapshot scalars below, never the scratch matrices.
    const local = new Float32Array(16), projected = new Float32Array(16);
    const masks = new CoverageFrame();
    const next = this.pendingValues;
    next.length = 0;
    for (const entity of this.world.entities.values()) {
      const visual = entity.getComponent(AnimationVisual2D);
      // Visible children already include parent motion in their world matrix.
      next.push(entity.id);
      if (!visual || isEntityDisabledInHierarchyCached(entity, disabled)) {
        next.push(false);
        continue;
      }
      next.push(true);
      const matrix = this.world.frameData.getWorldMatrix2D(entity);
      // Keep ordering and revisions for transparent sources, but defer
      // rasterization and texture ownership until the renderer can use them.
      if (visual.textMaterial && !(visual.textMaterial instanceof AnimationVectorCoverage && isFullyTransparent(visual))) {
        if ('setGlyphOpacities' in visual.textMaterial) visual.textMaterial.setGlyphOpacities(glyphOpacities);
        if (visual.textMaterial.outlineCoverage) {
          writeAnimationVisualMatrix(local,matrix,visual.localTransform);
          const m=mat4.multiply(projection,local,projected);
          const component=visual.textMaterial.component, pos=component.position??[0,0];
          const left=pos[0]-component.size[0]/2, top=-pos[1]+component.size[1]/2;
          const axisAligned=m[0]!>0 && m[5]!>0 && Math.abs(m[1]!)*height*component.size[0]+Math.abs(m[4]!)*width*component.size[1]<0.001;
          const origin=axisAligned ? [
            (output?.x??0)+(1+m[0]!*left+m[12]!)*width/2,
            (output?.y??0)+(1-m[5]!*top-m[13]!)*height/2,
          ] as const : undefined;
          if (!axisAligned && visual.textMaterial instanceof AnimationVectorCoverage) {
            visual.textMaterial.setOutputTransform(m[0]!*width/2,-m[1]!*height/2,-m[4]!*width/2,m[5]!*height/2,
              (output?.x??0)+(1+m[12]!)*width/2,(output?.y??0)+(1-m[13]!)*height/2,masks);
          } else visual.textMaterial.setOutputDensity(Math.hypot(m[0]!*width,m[1]!*height)/2,Math.hypot(m[4]!*width,m[5]!*height)/2,origin,masks);
        }
        if ('flushPendingOutline' in visual.textMaterial) visual.textMaterial.flushPendingOutline();
        textMaterials.add(visual.textMaterial);
      }
      for (let i=0;i<16;i++) next.push(matrix[i]);
      next.push(visual.revision,visual.geometry.id,visual.geometry.version,visual.textMaterial?.textureVersion);
    }
    const previous = this.previousValues;
    if (paint !== this.previousPaint || previous.length !== next.length || next.some((v,i)=>v!==previous[i])) {
      this.previousValues = next;
      this.pendingValues = previous;
      this.previousPaint = paint;
      this.paintGeneration++;
    }
    const revision = String(this.paintGeneration);
    // The callback is private and only valid during this synchronous draw preparation.
    const collectTextSnapshots: NonNullable<PreparedCompositionCore['collectTextSnapshots']> = into => {
      for (const material of textMaterials) if (!into.has(material)) into.set(material, acquireCoreBitmap(material));
    };
    return Object.freeze({revision, collectTextSnapshots, compile: () => {this.live(); return compileProductionCoreDrawPlan(this.world, this.camera, this.engine, {...this.options, ...((ranks.size || targets.size) && {orderCollection:(visuals:AnimationVisual2D[])=>this.runtime.collectionPaintOrder.apply(visuals,ranks,targets)}), geometrySnapshots: this.geometrySnapshots, viewport: request.viewport, dpr: request.dpr});}});
  }
  dispose(): void {if (this.disposed) return; this.disposed = true; this.previousValues.length = this.pendingValues.length = 0; try {this.release();} finally {this.geometrySnapshots.clear();}}
  private live(): void {if (this.disposed) throw new ProductionFrameError('E_HYA_RUNTIME_DISPOSED', '$.core', 'core composition visual is disposed');}
}
