import {ProductionFrameError, type PreparedProductionFrameStep} from './FrameTransaction.js';
import type {ProductionCompositionFrame} from './CompositionOwner.js';
import type {PreparedCompositionCore} from './CoreCompositionVisual.js';
import type {ProductionDrawOwner} from '../layout/production/ProductionDrawOwner.js';
import {compileProductionDrawPlan, type ProductionDrawTextures} from '../layout/production/ProductionDrawPlan.js';
import {compileProductionCompositionDrawPlan} from './CompositionDrawPlan.js';
import {isFullyTransparent, type AnimationVisual2D} from '../AnimationVisual2D.js';
import type {AnimationTextBitmapSnapshot} from '../AnimationTextRasterizer.js';
import {ProductionTexturePending} from '../layout/production/ProductionTextureOwner.js';
import type {HyaFrame} from '../../hya-player.js';
type Paint = NonNullable<NonNullable<HyaFrame['trace']>['drawOrder']>[number];

/** One borrowed generation owner for every core/layout part in the compiled painter order. */
export class ProductionCompositionDrawAdapter {
  private readonly identity = Object.freeze({});
  private readonly layoutPaint = new WeakMap<object, number>();
  private nextLayoutPaint = 0;
  private readonly parts: readonly Readonly<{id: string; kind: 'core' | 'layout'}>[];
  private preparing = false;
  private committedOrder: readonly Paint[] = Object.freeze([]);
  get drawOrder(): readonly Paint[] {return this.committedOrder;}
  clearTrace(): void {this.committedOrder = Object.freeze([]);}
  constructor(private readonly draw: ProductionDrawOwner, parts: readonly Readonly<{id: string; kind: 'core' | 'layout'}>[],
    private readonly textures?: ProductionDrawTextures, private readonly maxGeometryBytes = 512 * 1024 * 1024) {
    if (!parts.length || parts.length > 16 || new Set(parts.map(part => part.id)).size !== parts.length || parts.some(part => !part.id || !['core', 'layout'].includes(part.kind))
      || !Number.isSafeInteger(maxGeometryBytes) || maxGeometryBytes < 0 || maxGeometryBytes > 512 * 1024 * 1024) throw new ProductionFrameError('E_HYA_RUNTIME_LIMIT', '$.draw.parts', 'invalid compiled painter order or geometry ceiling');
    this.parts = Object.freeze(parts.map(part => Object.freeze({...part})));
  }
  prepare(frame: ProductionCompositionFrame, cores: ReadonlyMap<string, PreparedCompositionCore>, trace = false): PreparedProductionFrameStep {
    if (this.preparing) throw new ProductionFrameError('E_HYA_RUNTIME_REENTRANT', '$.draw', 'composition draw preparation is already active');
    this.preparing = true;
    try {
      if (Object.keys(frame.layouts).length + cores.size !== this.parts.length) throw new ProductionFrameError('E_HYA_RUNTIME_REFERENCE', '$.draw.parts', 'every visual part must have one draw adapter');
      const layouts = this.parts.flatMap(part => part.kind === 'layout' ? [frame.layouts[part.id]!] : []);
      for (const part of this.parts) if (part.kind === 'core' ? !cores.has(part.id) : !frame.layouts[part.id]) throw new ProductionFrameError('E_HYA_RUNTIME_REFERENCE', part.id, 'compiled visual source is absent');
      if (this.textures?.prepare) {
        const snapshots = new Map<NonNullable<AnimationVisual2D['textMaterial']>, AnimationTextBitmapSnapshot>();
        const release = () => {for (const value of snapshots.values()) value.release(); snapshots.clear();};
        try {
          for (const core of cores.values()) core.collectTextSnapshots?.(snapshots);
          this.textures.prepare(layouts, [...snapshots.values()]);
        } catch (error) {
          // A queued host copy must still own its source if another frame replaces the text.
          if (error instanceof ProductionTexturePending) {void error.ready.then(release, release);}
          else release();
          throw error;
        }
        release();
      }
      const revision = JSON.stringify([this.textures?.revision ?? 0, this.parts.map(part => {
        if (part.kind === 'core') return [part.id, cores.get(part.id)!.revision];
        const layout = frame.layouts[part.id]!;
        // Layout revisions include advancing instance clocks. Immutable paint
        // nodes, viewport and DPR are the draw inputs; time alone is not paint.
        let paint = this.layoutPaint.get(layout.nodes);
        if (paint === undefined) {paint = ++this.nextLayoutPaint; this.layoutPaint.set(layout.nodes, paint);}
        return [part.id, paint, layout.viewport, layout.dpr];
      })]);
      let order: Paint[] | undefined;
      const step = this.draw.preparePlan(this.identity, revision, () => {
        if (trace) order = [];
        return compileProductionCompositionDrawPlan(this.parts.map(part => () => {
          if (part.kind === 'layout') return compileProductionDrawPlan([frame.layouts[part.id]!], this.textures, this.maxGeometryBytes,
            order && ((node, visual) => order!.push(Object.freeze({part: part.id, instance: node.instance, node: node.node, visual}))));
          const plan = cores.get(part.id)!.compile();
          if (order) for (const v of [...plan.visuals].sort((a, b) => a.order - b.order))
            if (!v.sourceOnly && !isFullyTransparent(v)) {
              const points = v.geometry.positions;
              let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
              for(let i=0;i+1<points.length;i+=2){
                const x=points[i]!,y=-points[i+1]!;
                l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y);
              }
              // Draw snapshots are projected from Y-up geometry. Emit both
              // the local box and its affine map in Y-down logical pixels.
              const m=v.localTransform;
              order.push(Object.freeze({part:part.id,instance:part.id,node:v.nodeId,visual:v.nodeId,
                component:v.sourceComponentIndex,
                bounds:points.length?Object.freeze([l,t,r-l,b-t]):null,
                matrix:m?Object.freeze([m[0],m[1],-m[2],-m[3],m[4],m[5]]):null}));
            }
          return plan;
        }), this.maxGeometryBytes);
      });
      if (!order) return step;
      const nextOrder = Object.freeze(order);
      return {...step, finalize: () => {step.finalize?.(); this.committedOrder = nextOrder;}};
    } finally {this.preparing = false;}
  }
}
