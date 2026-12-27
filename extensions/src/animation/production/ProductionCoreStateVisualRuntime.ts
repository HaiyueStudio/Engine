import type {Entity} from '@haiyue/engine';
import {CoreCollectionPaintOrder} from './CoreCollectionPaintOrder.js';
import {CoreFlowLayout,isFlowDimension,setFlowValue,type FlowSize} from './CoreFlowLayout.js';
import {gridParameters,gridPaths,type GridDrawing,type ReadGridNumber} from './GridDrawing.js';
import {prepareSlicePose} from './CoreSliceMesh.js';
import {prepareCoreWeightedPath,prepareMeshPose,type MeshPose} from './CoreWeightedPath.js';
import {prepareCoreBoneAim} from './CoreBoneAim.js';
import type {CoreHitPose} from './CoreCompositionVisual.js';
import type {AssetManager} from '@haiyue/engine/assets';
import type {AnimationComponent, AnimationVectorShapeComponent, ParsedAnimation} from '@haiyue/animation-spec';
import {Animation2DStateMachineVisualRuntime} from '../Animation2DStateMachineVisualRuntime.js';
import type {Animation2DRuntimeNode, Animation2DRuntimeVisual, AnimationCoreResourceKind, Animation2DCoreResourcePort, DeferredCoreVisual} from '../Animation2DRuntime.js';
import type {Animation2DExtensionRegistry} from '../Animation2DExtensionRegistry.js';
import type {AnimationStateTextDocument} from '../AnimationTextRasterizer.js';
import type {Animation2DPose, Animation2DPoseChannel} from '../runtime/mixer/index.js';
import type {RuntimeChannel, StateMachinePose} from '../../hya-state-machine/v2/runtime-types.js';
import {ProductionFrameError} from './FrameTransaction.js';
import {ProductionCoreResources} from './ProductionCoreResources.js';
import {productionStrokeCoverage} from './ProductionStrokeCoverage.js';
import {strokeSpaceBasis} from '../AnimationStrokeSpace.js';
import {tessellateVectorStrokePath, type VectorStrokePathComponent} from '../AnimationPathTessellator.js';
import {coreComponentHasTimeDependency, coreNodeHasTimeDependency} from './CoreTimelineDependencies.js';

const coreResourceOwners = new WeakMap<ProductionCoreStateVisualRuntime, ProductionCoreResources>();
function resources(runtime: ProductionCoreStateVisualRuntime): ProductionCoreResources {let owner = coreResourceOwners.get(runtime); if (!owner) {owner = new ProductionCoreResources(); coreResourceOwners.set(runtime, owner);} return owner;}
type Color = readonly [number, number, number, number];
type Path = 'paint.fill.color' | `paint.${'fill'|'stroke'}.gradient.${string}` | 'paint.stroke.color' | 'paint.stroke.width' | `paint.stroke.trim.${string}` | `paint.stroke.dash.${number}` | 'paint.stroke.dashOffset' | 'paint.opacity'
  | 'text.value' | 'text.fontSize' | 'text.tracking' | 'text.color' | 'text.opacity' | 'text.paragraphSpacing' | `text.run.${number}.${'fontSize'|'lineHeight'|'tracking'|'color'|'value'}`;
interface AuthoredNode {readonly x: number; readonly y: number; readonly rotation: number; readonly scaleX: number; readonly scaleY: number; readonly opacity: number; readonly disabled: boolean;}
interface Style {effects?:Record<string,number>; gradient?: Record<string,number|Color>; fill?: Color; stroke?: Color; width?: number; opacity?: number; text?: AnimationStateTextDocument;}
interface Binding {node: string; index: number; path: Path;}
const pattern = /^components\.(0|[1-9]\d*)\.(paint\.(?:fill|stroke)\.gradient\.(?:(?:start|end)\.[01]|stop\.(?:0|[1-9]\d*)\.(?:color|offset))|paint\.fill\.color|paint\.stroke\.color|paint\.stroke\.(?:width|trim\.(?:start|end|offset)|dashOffset|dash\.(?:[0-9]|[12][0-9]|3[01]))|paint\.opacity|text\.value|text\.fontSize|text\.tracking|text\.color|text\.opacity|text\.paragraphSpacing|text\.run\.(?:0|[1-9]\d*)\.(?:fontSize|lineHeight|tracking|color|value))$/u;
const fail = (path: string, message: string): never => {throw new ProductionFrameError('E_HYA_RUNTIME_BINDING', path, message);};
const clamp = (value: number) => Math.max(0, Math.min(1, value));
const key = (node: string, index: number) => JSON.stringify([node, index]);

/** Production-only nine-path admission. The old state visual entry and registry are unchanged. */
export class ProductionCoreStateVisualRuntime extends Animation2DStateMachineVisualRuntime {
  private readonly channels: ReadonlyMap<string, RuntimeChannel>;
  private readonly mixedBindings = new Map<string, {slot:string; binding:Animation2DPoseChannel['binding']}>();
  private readonly bindingIndices = new WeakMap<Animation2DPoseChannel['binding'], number>();
  // Include previously selected slots so releasing an override still restores
  // its authored paint. A slot can own both a fill and a stroke.
  private readonly managed = new Map<string, {node: Animation2DRuntimeNode; index: number}>();
  private manage(node: Animation2DRuntimeNode, index: number): void {
    const id = key(node.source.id, index);
    if (!this.managed.has(id)) this.managed.set(id,{node,index});
  }
  private readonly styles = new Map<string, {signature: string; width: number | undefined; effects:boolean}>();
  private readonly dynamic = new WeakMap<object, boolean>();
  private readonly baseAlphaGate = new WeakMap<object, number>();
  private readonly timeDependent: boolean;
  private readonly _hasAuthoredTracks: boolean;
  private readonly _authoredDuration: number;
  private readonly additionalPaints: number;
  private readonly fixedStrokeNodes: readonly Animation2DRuntimeNode[];
  private readonly strokeMeshes = new WeakMap<Animation2DRuntimeVisual, {path: VectorStrokePathComponent; x:number; shear:number; y:number}>();
  private readonly authoredNodes = new Map<Animation2DRuntimeNode, AuthoredNode>();
  private readonly authoredUvRects = new Map<Animation2DRuntimeVisual, readonly [number, number, number, number]>();
  private authoredKey: string | undefined;
  private authoredEvaluations = 0;
  private previousComponentKey = '[]';
  private productionDisposed = false;
  private readonly activationWindows: readonly [number, number][];
  private readonly unsupportedOwner: Animation2DRuntimeNode | undefined;
  private lastVisualKey: readonly unknown[] | undefined;

  // The mixer reuses its Float32Arrays. Snapshot their scalar values, never
  // their identity. Preserve structural comparison for caller-owned values.
  private visualKey(pose: Animation2DPose, playing: boolean, speed: number): unknown[] {
    const parts: unknown[] = [this.timeDependent ? pose.mixerTime : 0, playing, speed];
    for (const { binding, value } of pose.channels) {
      parts.push(this.bindingIndices.get(binding) ?? JSON.stringify(binding));
      if (value instanceof Float32Array) {
        parts.push(value.length);
        for (let i = 0; i < value.length; ++i) parts.push(value[i]);
      } else {
        parts.push(-1, typeof value === 'object' ? JSON.stringify([value]) : JSON.stringify(value));
      }
    }
    return parts;
  }
  private productionSequence = 0;
  private readonly flow?: CoreFlowLayout;
  layoutSize(id:string) {return this.flow?.size(id);}
  private grids?:{node:Animation2DRuntimeNode;grid:GridDrawing;previous?:string}[];
  applyGridDrawings(time:number, read?:ReadGridNumber) {
    this.grids??=Array.from(this._nodesById.values()).flatMap(node=>{
      const grid=node.source.extensions?.gridDrawingV1 as GridDrawing|undefined;
      return grid ? [{node,grid}] : [];
    });
    for(const item of this.grids) {
      const {node,grid}=item;
      const size=(node.source.parent && this.layoutSize(node.source.parent)) || grid.size;
      const parameters=gridParameters(grid,size,read), revision=JSON.stringify(parameters);
      if(revision===item.previous) continue;
      const paths=gridPaths(parameters);
      paths.forEach((path,index)=>{
        const source=node.source.components?.[index];
        if(source?.type!=='org.haiyue.vector-shape@1') throw new ProductionFrameError('E_HYA_RUNTIME_BINDING',node.source.id,'grid requires three vector paints');
        this._applyProductionVisualStyle(node,index,{...source,...path} as AnimationVectorShapeComponent,time,true,path.values);
      });
      item.previous=revision;
    }
  }
  private readonly slices:(()=>void)[];
  private readonly skins: {node:Animation2DRuntimeNode;evaluate:()=>Float32Array;mesh:boolean}[];
  private readonly boneAims: readonly (()=>void)[];
  /** Read the evaluated transform and anchor chain in authored (Y-down) board coordinates. */
  hitPose(id: string, absentSlots: ReadonlySet<string>): CoreHitPose {
    let node = this._nodesById.get(id);
    if (!node) return fail(id, 'interactive core node is absent');
    let a=1, b=0, c=0, d=1, x=0, y=0;
    let visible = this._isNodeActive(node);
    while (node) {
      if (absentSlots.has(node.source.id)) visible = false;
      const m = node.transform.localMatrix;
      const xx=m[0]!, xy=-m[4]!, yx=-m[1]!, yy=m[5]!;
      const anchor = node.source.transform?.anchor;
      const dx=x-(anchor?.[0] ?? 0), dy=y-(anchor?.[1] ?? 0);
      [a,b,c,d,x,y] = [xx*a+xy*b,yx*a+yy*b,xx*c+xy*d,yx*c+yy*d,
        xx*dx+xy*dy+m[12]!,yx*dx+yy*dy-m[13]!];
      node = node.source.parent ? this._nodesById.get(node.source.parent) : undefined;
    }
    return {matrix:[a,b,c,d,x,y], visible:visible && Math.abs(a*d-b*c) >= 1e-12};
  }
  readonly collectionPaintOrder: CoreCollectionPaintOrder;
  constructor(owner: Entity, animation: ParsedAnimation, channels: readonly RuntimeChannel[], extensions?: Animation2DExtensionRegistry, assets?: AssetManager, coreResources?: Animation2DCoreResourcePort) {
    validateProductionCoreChannels(animation, channels);
    super(owner, animation, extensions, assets, coreResources); this.channels = new Map(channels.map(channel => [channel.id, channel]));
    // Intern only the immutable binding, never the per-frame value. This
    // also gives comparisons a compact identity for long nested node paths.
    for (const channel of channels) {
      const binding: Animation2DPoseChannel['binding'] = Object.freeze({
        id: channel.id, targetId: channel.target, path: channel.path,
        strategy: channel.policy === 'discrete' ? 'discrete' : 'continuous',
      });
      this.bindingIndices.set(binding,this.mixedBindings.size);
      this.mixedBindings.set(channel.id,{slot:key(channel.target,0)+'/'+channel.path,binding});
    }
    this.collectionPaintOrder = new CoreCollectionPaintOrder(animation,channels);
    this.fixedStrokeNodes = this._nodes.filter(node => Array.isArray(node.source.extensions?.fixedStrokeComponents));
    this.slices=this._nodes.flatMap(node=>{
      const mesh=node.source.extensions?.texturedMeshV1 as {slice?:unknown}|undefined;
      return mesh?.slice ? [prepareSlicePose(node,this._nodesById,mesh.slice)] : [];
    });
    this.skins=this._nodes.flatMap<(typeof this.skins)[number]>(node=>{
      const mesh=node.source.extensions?.texturedMeshV1 as MeshPose | undefined;
      if(mesh && (mesh.skin||mesh.positionNodes))return [{node,evaluate:prepareMeshPose(node,this._nodesById,mesh),mesh:true}];
      if(!node.source.extensions?.weightedPathV1)return [];
      for (let i=0;i<(node.source.components?.length??0);i++) this.manage(node,i);
      return [{node,evaluate:prepareCoreWeightedPath(node,this._nodesById),mesh:false}];
    });
    this.boneAims = this._nodes.filter(node=>node.source.extensions?.boneAimV1!==undefined || node.source.extensions?.boneAimProgramV1!==undefined).map(node=>prepareCoreBoneAim(node,this._nodesById));
    this._hasAuthoredTracks = animation.tracks.length > 0; this._authoredDuration = animation.duration;
    this.timeDependent = animation.nodes.some(coreNodeHasTimeDependency);
    this.unsupportedOwner = this._nodes.find(node => node.particles.length || node.audio.length || node.extensions.length);
    // Static subtrees often have thousands of nodes sharing one interval.
    const windows = new Map<string, [number, number]>();
    if (!this.timeDependent && !this._hasAuthoredTracks) for (const {source} of this._nodes) {
      const start = source.start ?? 0, end = start + (source.duration ?? this._authoredDuration);
      windows.set(start + '/' + end, [start, end]);
    }
    this.activationWindows = [...windows.values()];
    if(animation.nodes.some(n=>n.extensions?.flowBoxV1!==undefined))this.flow=new CoreFlowLayout(this._nodes);
    this.additionalPaints = animation.nodes.reduce((count, node) => count + (node.components ?? []).filter(component => component.type === 'org.haiyue.vector-shape@1' && component.fill && component.stroke).length, 0);
    for (const node of animation.nodes) for (const [index, component] of (node.components ?? []).entries()) if (component.type === 'org.haiyue.vector-stroke@1' || component.type === 'org.haiyue.vector-shape@1' && component.stroke) this.manage(this._nodesById.get(node.id)!,index);
  }
  protected override _coreResourceStarted(kind: AnimationCoreResourceKind, id: string): () => void {return resources(this).begin(kind, id);}
  protected override _coreResourceFailed(kind: AnimationCoreResourceKind, id: string, error: unknown, hostMissing = false): void {resources(this).fail(kind, id, error, hostMissing);}
  assertCoreResourcesReady(): void {this.live(); resources(this).assertReady();}
  whenCoreResourcesReady(): Promise<void> {return resources(this).whenReady();}
  setCoreResourceInvalidation(invalidate: (() => void) | undefined): void {this.live(); resources(this).setInvalidation(invalidate);}
  get coreResourceStats() {return resources(this).stats;}
  // CoreCompositionVisual supplies the actual output transform before acquiring snapshots.
  protected override get _deferVectorCoverage(): boolean {return true;}
  protected override _materializeCoreVisual(node: Animation2DRuntimeNode, deferred: DeferredCoreVisual): void {
    // Inline legacy strokes use the source object as their geometry-cache key.
    // Production state writes must never mutate another instance's shared cache entry.
    const owned = deferred.component.type === 'org.haiyue.vector-stroke@1' ? {...deferred, component: {...deferred.component}} : deferred;
    super._materializeCoreVisual(node, owned);
    if (deferred.component.type === 'org.haiyue.vector-shape@1' && deferred.component.fill && deferred.component.stroke) {
      const {fill: _fill, ...stroke} = deferred.component;
      super._materializeCoreVisual(node, {...deferred, component: stroke, order: deferred.order + .5});
    }
    // State visibility can materialize an authored-inactive sprite after timeline sampling.
    // Keep that initial UV before the first component pose can mutate it.
    if (this.authoredNodes?.size) for (const visual of node.visuals) if (!this.authoredUvRects.has(visual))
      this.authoredUvRects.set(visual, Object.freeze([...visual.component.uvRect]) as readonly [number, number, number, number]);
  }
  /** Samples the original core timeline, then overlays original mixed state values without resetting authored motion.
   * This visual executor does not own timeline particle/audio side effects or extension callbacks; the
   * composition owner must route them through their transactional owners before admitting those sources.
   */
  applyAuthoredMixedChannels(channels: StateMachinePose['channels'], time: number): void {
    this.live();
    if (!Number.isFinite(time) || time < 0) fail('$.time', 'core visual time must be finite and non-negative');
    const unsupported = this.unsupportedOwner;
    if (unsupported)
      throw new ProductionFrameError('E_HYA_RUNTIME_CAPABILITY', '$.core.nodes[' + JSON.stringify(unsupported.source.id) + ']', 'timeline side effects and extension callbacks need their composition owner');
    const componentKey = JSON.stringify(channels.filter(entry => entry.value !== null && entry.channel.path.startsWith('components.') && !pattern.test(entry.channel.path))
      .map(entry => [entry.channel.id, entry.channel.path, entry.value]));
    const componentWrites = componentKey !== '[]' || this.previousComponentKey !== '[]';
    let key = this.timeDependent || this._hasAuthoredTracks ? String(time) : '';
    for (const [start, end] of this.activationWindows) key += time < start || time > end ? '0' : '1';
    if (key !== this.authoredKey || componentKey !== this.previousComponentKey) {
      // Legacy component pose writes mutate the visual; invalidate the original sampler's cursors so
      // releasing an override at the same authored time restores its UV/morph, rather than keeping state.
      // The initial sampler has no prior component writes to undo.
      if (componentWrites && (this.authoredKey !== undefined || this.lastVisualKey !== undefined)) for (const node of this._nodes) {
        const restored = new Set<number>();
        for (const visual of node.visuals) {
          const uv = this.authoredUvRects.get(visual); if (uv) visual.component.setUvRect(uv);
          if (visual.pathMorph) visual.lastMorphTime = Number.NaN;
          if (visual.vectorShape) {
            // A static vector has no authored morph track to invalidate. Rebuild its base through
            // the existing updater too, otherwise releasing a state morph leaves its geometry behind.
            if (!restored.has(visual.sourceComponentIndex)) {
              restored.add(visual.sourceComponentIndex);
              this._applyProductionVisualStyle(node, visual.sourceComponentIndex, node.source.components![visual.sourceComponentIndex]!, time, true, undefined, undefined, productionStrokeCoverage);
            }
            visual.lastVectorTime = Number.NaN;
          }
          if (visual.spriteUvRectTrack) visual.spriteUvRectFrame = -1;
        }
      }
      super.apply(time, false, 1);
      this.authoredNodes.clear();
      for (const node of this._nodes) {
        this.authoredNodes.set(node, Object.freeze({x: node.transform.x, y: node.transform.y, rotation: node.transform.rotation,
          scaleX: node.transform.scaleX, scaleY: node.transform.scaleY, opacity: node.opacity, disabled: node.entity.disabled}));
        for (const visual of node.visuals) this.baseAlphaGate.set(visual, visual.lastAlpha);
        for (const visual of node.visuals) this.authoredUvRects.set(visual, Object.freeze([...visual.component.uvRect]) as readonly [number, number, number, number]);
      }
      this.authoredKey = key; this.authoredEvaluations++; this.styles.clear(); this.lastVisualKey = undefined;
    }
    this.applyMixedChannels(channels, time); this.previousComponentKey = componentKey;
    this.updateFixedStrokes();
  }
  private updateFixedStrokes(): void {
    for (const node of this.fixedStrokeNodes) {
      if (!node.visuals.length || !this._isNodeActive(node)) continue;
      const chain = [];
      for (let current:Animation2DRuntimeNode | undefined=node; current && current.source.id !== node.source.extensions?.strokeSpaceRoot;
           current=current.source.parent ? this._nodesById.get(current.source.parent) : undefined)
        chain.push(current.transform.localMatrix);
      const [x,shear,y]=strokeSpaceBasis(chain);
      for (const visual of node.visuals) {
        const indices=node.source.extensions?.fixedStrokeComponents;
        if (visual.vectorPaint!=='stroke' || !Array.isArray(indices) || !indices.includes(visual.sourceComponentIndex)) continue;
        if (visual.vectorCoverage) {
          visual.vectorCoverage.setStrokeSpace(x,shear,y);
          continue;
        }
        const path=visual.fixedStrokePath;
        if (!path?.commands || !path.values) continue;
        const old=this.strokeMeshes.get(visual);
        if (old?.path===path && old.x===x && old.shear===shear && old.y===y) continue;
        this.strokeMeshes.set(visual,{path,x,shear,y});
        if (x===1 && shear===0 && y===1 && (!old || old.path!==path)) continue;
        const values=Float32Array.from(path.values);
        for (let i=0;i<values.length;i+=2) {
          values[i]=x*values[i]!+shear*values[i+1]!;
          values[i+1]=y*values[i+1]!;
        }
        const mesh=tessellateVectorStrokePath({...path,values},true,productionStrokeCoverage);
        const local=mesh.positions.slice();
        for (let i=0;i<local.length;i+=2) {
          // Tessellated vertices use Y-up, while path values use Y-down.
          local[i+1]=local[i+1]!/y;
          local[i]=(local[i]!+shear*local[i+1]!)/x;
        }
        visual.component.geometry.setData(local,mesh.indices);
        visual.component.revision++;
      }
    }
  }
  protected override _resetPoseNode(node: Animation2DRuntimeNode): void {
    const base = this.authoredNodes.get(node); if (!base) {super._resetPoseNode(node); return;}
    node.entity.disabled = base.disabled; node.transform.setPosition(base.x, base.y); node.transform.rotation = base.rotation;
    node.transform.setScale(base.scaleX, base.scaleY); node.opacity = base.opacity;
  }
  protected override _poseVisualAlpha(visual: Animation2DRuntimeVisual): number {return this.authoredNodes.size ? visual.styleAlpha : super._poseVisualAlpha(visual);}
  /** Consumes the existing v2 mixer's selected values. It does not sample or mix again. */
  applyMixedChannels(channels: StateMachinePose['channels'], time: number): void {
    this.live();
    const values: Animation2DPoseChannel[] = [], seen = new Set<string>();
    for (const entry of channels) {
      const declared = this.channels.get(entry.channel.id) ?? fail(entry.channel.id, 'mixed channel is not declared by this core binding owner');
      if (declared.target !== entry.channel.target || declared.path !== entry.channel.path) fail(entry.channel.id, 'mixed channel is not declared by this core binding owner');
      const {slot:id,binding} = this.mixedBindings.get(declared.id)!;
      if (seen.has(id)) fail(declared.id, 'independent mixed poses overlap the same core property'); seen.add(id);
      if (entry.value === null) continue;
      if (declared.path==='collection.rank' || declared.path==='drawRules.target') {
        if (typeof entry.value!=='number' || !Number.isSafeInteger(entry.value) || entry.value<0) fail(declared.id,'invalid collection rank');
        continue;
      }
      values.push({binding,
        value: Array.isArray(entry.value) ? new Float32Array(entry.value) : typeof entry.value === 'number' ? new Float32Array([entry.value]) : entry.value});
    }
    if (!Number.isSafeInteger(this.productionSequence + 1)) throw new ProductionFrameError('E_HYA_RUNTIME_LIMIT', '$.sequence', 'production core sequence exhausted');
    this.applyPose({sequence: ++this.productionSequence, mixerTime: time, channels: values, effects: []});
  }
  override applyPose(pose: Animation2DPose, playing = false, speed = 1): void {
    this.live();
    if (!Number.isFinite(pose.mixerTime) || pose.mixerTime < 0) fail('$.time', 'core visual time must be finite and non-negative');
    const selected = new Map<string, Style>(), ordinary: Animation2DPoseChannel[] = [], morphs = new Map<string, Float32Array>();
    const selectedSlots = new Map<string, {node: Animation2DRuntimeNode; index: number}>();
    const sizes=new Map<string,FlowSize>();
    // Validate the entire style set before any original entity, texture or geometry is changed.
    for (const channel of pose.channels) {
      if(channel.binding.path==='visibility' && typeof channel.value==='boolean' && this._nodesById.get(channel.binding.targetId)?.source.extensions?.boundDisplayV1) {
        const id=channel.binding.targetId;
        const flow=this._nodesById.get(id)?.source.extensions?.flowBoxV1 as {style?:{display?:string}}|undefined;
        const display=channel.value ? (flow?.style?.display==='grid'?'grid':'flex') : 'none';
        sizes.set(id,{...sizes.get(id),display});
      }
      if(isFlowDimension(channel.binding.path)){
        const id=channel.binding.targetId, value=channel.value instanceof Float32Array?channel.value[0]:undefined;
        if(!this._nodesById.get(id)?.source.extensions?.flowBoxV1 || value===undefined)
          fail(id,'layout binding requires a numeric value and a flow box');
        const size=sizes.get(id)??{};
        setFlowValue(size,channel.binding.path,value!,id);
        sizes.set(id,size);continue;
      }
      if (!pattern.test(channel.binding.path)) {ordinary.push(channel);const m = /^components\.(\d+)\.vector\.morph$/u.exec(channel.binding.path);if (m && channel.value instanceof Float32Array) morphs.set(key(channel.binding.targetId, Number(m[1])), channel.value);continue;}
      const binding = parse(channel.binding.targetId, channel.binding.path), node = this._nodesById.get(binding.node);
      validateTarget(node?.source.components?.[binding.index], binding.path, channel.binding.id);
      const value = normalized(binding.path, channel.value, channel.binding.id), id = key(binding.node, binding.index), style = selected.get(id) ?? {};
      if (binding.path.includes('.gradient.')) (style.gradient??={})[binding.path]=value as number|Color;
      else if (binding.path === 'paint.fill.color') style.fill = value as Color;
      else if (binding.path === 'paint.stroke.color') style.stroke = value as Color;
      else if (binding.path === 'paint.stroke.width') style.width = value as number;
      else if (binding.path.startsWith('paint.stroke.')) (style.effects??={})[binding.path.slice(13)]=value as number;
      else if (binding.path.endsWith('.opacity')) style.opacity = value as number;
      else style.text = {...style.text, [binding.path.slice(5)]: value};
      if (!this.managed.has(id)) selectedSlots.set(id, {node:node!,index:binding.index});
      selected.set(id, style);
    }
    const visualKey = this.visualKey(pose, playing, speed), previous = this.lastVisualKey;
    if (!pose.effects.length && previous && previous.length === visualKey.length &&
        visualKey.every((value, i) => value === previous[i]) && !this.flow?.fontsChanged) return;
    for (const node of this._nodes) for (const visual of node.visuals) visual.lastAlpha = this.baseAlphaGate.get(visual) ?? visual.lastAlpha;
    super.applyPose({...pose, channels: ordinary}, playing, speed);
    for (const solve of this.boneAims) solve();
    for(const update of this.slices)update();
    for(const skin of this.skins){
      const path=skin.evaluate();
      if(skin.mesh){
        for(const {component} of skin.node.visuals){
          const xy=component.geometry.positions;
          if(xy.length!==path.length)continue;
          for(let i=0;i<path.length;i++)xy[i]=i%2?-path[i]!:path[i]!;
          component.geometry.markDirty();
          component.revision++;
        }
        continue;
      }
      for(let i=0;i<(skin.node.source.components?.length??0);i++) morphs.set(key(skin.node.source.id,i),path);
    }
    for (const [id, slot] of selectedSlots) this.managed.set(id, slot);
    for (const [id, {node,index}] of this.managed) {
      if (!node.visuals.some(visual => visual.sourceComponentIndex === index)) continue;
      const style = selected.get(id) ?? {}, source = node.source.components![index]!, previous = this.styles.get(id), morph = morphs.get(id);
      const dynamic = this.dynamic.get(source) ?? coreComponentHasTimeDependency(source); this.dynamic.set(source, dynamic);
      const signature = JSON.stringify([style, dynamic ? pose.mixerTime : 0, morph ? [...morph] : null]);
      if (previous?.signature !== signature) {
        // A colour/opacity-only fill has no width or dash geometry. Preserve
        // the stroke coverage port, morph, modifier and width update paths.
        const paintOnly = this.productionSequence === 1 && !previous && !morph && !this.lastVisualKey &&
          source.type === 'org.haiyue.vector-shape@1' && !source.stroke;
        const rebuild = !paintOnly && (!previous || previous.width !== style.width || !!style.effects || previous.effects);
        this._applyProductionVisualStyle(node, index, componentWithStyle(source, style), pose.mixerTime, rebuild, morph, style.text, productionStrokeCoverage);
        this.styles.set(id, {signature, width: style.width, effects:!!style.effects});
      } else if (source.type === 'text2d') for (const visual of node.visuals.filter(visual => visual.sourceComponentIndex === index)) visual.textRasterizer!.setTime(pose.mixerTime);
      this.alpha(node, index, style.opacity ?? 1);
    }
    this.flow?.apply(this._nodes,pose.mixerTime,sizes,(node,[w,h],dw,dh,basis)=>{
      for(const [index,source] of (node.source.components??[]).entries()){
        if(source.type!=='org.haiyue.vector-shape@1'||(!basis&&(!w||!h)))continue;
        const shape=source as AnimationVectorShapeComponent;
        if(shape.morph||shape.modifiers?.length)continue;
        const style=selected.get(key(node.source.id,index))??{};
        // Resize the surface in local units. Never scale the node: that would
        // stretch its descendants and change the authored stroke thickness.
        const path=Float32Array.from(shape.values,(n,i)=>basis
          ? n+basis.width[i]!*dw+basis.height[i]!*dh
          : i%2?n>h/2?n+Math.max(-h,dh):n:n>w/2?n+Math.max(-w,dw):n);
        this._applyProductionVisualStyle(node,index,componentWithStyle(source,style),pose.mixerTime,true,path,undefined,productionStrokeCoverage);
      }
    },this.lastVisualKey===undefined||this.managed.size>0);
    for (const node of this._nodes) for (const visual of node.visuals) this.baseAlphaGate.set(visual, visual.baseAlpha * this._resolveOpacity(node));
    this.lastVisualKey = visualKey;
  }
  async whenTextReady(): Promise<void> {await Promise.all(this._nodes.flatMap(node => node.visuals.flatMap(visual => visual.textRasterizer ? [visual.textRasterizer.whenReady()] : [])));}
  override get stats() {const stats = super.stats;return Object.freeze({...stats, visualCount: stats.visualCount + this.additionalPaints, authoredEvaluations: this.authoredEvaluations});}
  override destroy(): void {this.flow?.dispose();resources(this).dispose(); this.productionDisposed = true; this.authoredUvRects.clear(); this.authoredNodes.clear(); this.styles.clear(); this.managed.clear(); this.mixedBindings.clear(); super.destroy();}
  private live(): void {if (this.productionDisposed) throw new ProductionFrameError('E_HYA_RUNTIME_DISPOSED', '$.core', 'production core visual runtime is disposed');}
  private alpha(node: Animation2DRuntimeNode, index: number, opacity: number): void {
    for (const visual of node.visuals.filter(visual => visual.sourceComponentIndex === index)) {
      const alpha = visual.styleAlpha * this._resolveOpacity(node) * opacity;
      if (visual.color[3] !== alpha) {visual.color[3] = alpha; visual.component.revision++;} visual.lastAlpha = alpha;
    }
  }
}
function parse(node: string, path: string): Binding {const match = pattern.exec(path);if (!match || !Number.isSafeInteger(Number(match[1]))) return fail(path, 'style path has an invalid component index');return {node, index: Number(match[1]), path: match[2] as Path};}
function validateTarget(component: Readonly<AnimationComponent> | undefined, path: Path, id: string): void {
  if (!component) return fail(id, 'core style target component is absent');
  const vector = component.type === 'org.haiyue.vector-shape@1' ? component as AnimationVectorShapeComponent : undefined;
  if (path.startsWith('text.')) {if (component.type !== 'text2d') return fail(id, 'text style requires a text2d component');
    if (path.startsWith('text.run.') && (!Array.isArray(component.styleRuns) || !component.styleRuns[Number(path.split('.')[2])])) fail(id,'text style run is absent');
    return;}
  if (path.includes('.gradient.')) {
    const target=path.startsWith('paint.stroke.')?vector?.stroke?.gradient:vector?.fill;
    const [, , , field,index]=path.split('.');
    if (!target || target.kind==='solid' || (field==='stop' && Number(index)>=target.stops.length/5))
      fail(id,'missing gradient or invalid stop');
    return;
  }
  if (path === 'paint.fill.color') {if (!(component.type === 'shape2d' || component.type === 'path2d' || vector?.fill?.kind === 'solid')) fail(id, 'fill color requires a solid fill target');}
  else if (path.startsWith('paint.stroke.')) {if (!(component.type === 'org.haiyue.vector-stroke@1' || vector?.stroke) || path.endsWith('.color') && vector?.stroke?.gradient) fail(id, 'stroke style requires an active solid stroke target');}
  else if (!['shape2d', 'path2d', 'org.haiyue.vector-shape@1', 'org.haiyue.vector-stroke@1'].includes(component.type)) fail(id, 'paint opacity requires a drawable paint component');
}
function normalized(path: Path, value: unknown, id: string): string | number | Color {
  if (path.endsWith('.value')) {if (typeof value !== 'string') return fail(id, 'text value requires a string');return value;}
  const vector = value instanceof Float32Array || Array.isArray(value) ? Array.from(value as ArrayLike<number>) : undefined;
  if (path.endsWith('.color')) {if (!vector || vector.length !== 4 || vector.some(n => typeof n !== 'number' || !Number.isFinite(n))) return fail(id, 'paint color requires four finite channels');return Object.freeze(vector.map(clamp)) as unknown as Color;}
  const number = vector?.length === 1 ? vector[0] : value;
  if (typeof number !== 'number' || !Number.isFinite(number) || path.endsWith('.fontSize') && number <= 0 || path.endsWith('.width') && number < 0) return fail(id, 'style metric is outside its admitted finite range');
  return path.endsWith('.opacity') ? clamp(number) : number;
}
function gradientStyle<T extends {readonly start:readonly number[]; readonly end:readonly number[]; readonly stops:readonly number[]|Float32Array}>(
  source:T, kind:string, changes:Record<string,number|Color>):T {
  const start=[...source.start],end=[...source.end],stops=[...source.stops];
  for (const [path,value] of Object.entries(changes)) {
    const [,target,,field,index,attribute]=path.split('.');
    if (target!==kind) continue;
    const at=Number(index);
    if(field==='stop') {
      if (attribute==='color') stops.splice(at*5+1,4,...value as Color);
      else stops[at*5]=clamp(value as number);
    } else (field==='start'?start:end)[at]=value as number;
  }
  const ordered=Array.from({length:stops.length/5},(_,i)=>stops.slice(i*5,i*5+5))
    .sort((a,b)=>a[0]!-b[0]!).flat();
  return {...source,start,end,stops:ordered};
}
function componentWithStyle(source: Readonly<AnimationComponent>, style: Style): Readonly<AnimationComponent> {
  if (source.type === 'org.haiyue.vector-shape@1') {
    const shape = source as AnimationVectorShapeComponent;
    let fill = shape.fill && style.fill ? {...shape.fill, color: style.fill} : shape.fill;
    if (fill && style.fill) delete (fill as {colorTrack?: unknown}).colorTrack;
    let stroke = shape.stroke && (style.stroke || style.width !== undefined) ? {...shape.stroke, ...(style.stroke ? {color: style.stroke} : {}), ...(style.width === undefined ? {} : {width: style.width})} : shape.stroke;
    if (stroke && style.stroke) delete (stroke as {colorTrack?: unknown}).colorTrack;
    if (stroke && style.width !== undefined) delete (stroke as {widthTrack?: unknown}).widthTrack;
    if (style.gradient) {
      if (fill && fill.kind!=='solid') fill=gradientStyle(fill,'fill',style.gradient);
      if (stroke?.gradient) stroke={...stroke,gradient:gradientStyle(stroke.gradient,'stroke',style.gradient)};
    }
    let modifiers=shape.modifiers;
    const e=style.effects;
    if (stroke && e) {
      const dash=stroke.dash?.map((v,i)=>Math.max(1e-6,e['dash.'+i]??v));
      stroke={...stroke,...(dash && {dash}),...(e.dashOffset!==undefined && {dashOffset:e.dashOffset})};
      modifiers=modifiers?.map(m=>{
        if(m.kind!=='trim-path')return m;
        const a=clamp(e['trim.start']??m.start), b=clamp(e['trim.end']??m.end);
        return {...m,start:Math.min(a,b),end:Math.max(a,b),offset:e['trim.offset']??m.offset};
      });
    }
    return {...shape, ...(fill ? {fill} : {}), ...(stroke ? {stroke} : {}),...(modifiers && {modifiers})};
  }
  if ((source.type === 'shape2d' || source.type === 'path2d') && style.fill) return {...source, fill: style.fill};
  if (source.type === 'org.haiyue.vector-stroke@1') return {...source, ...(style.stroke ? {color: style.stroke} : {}), ...(style.width === undefined ? {} : {width: style.width})};
  return source;
}

/** Pure preflight shared by the composition compiler and the original visual owner. */
export function validateProductionCoreChannels(
  animation: ParsedAnimation, channels: readonly RuntimeChannel[],
  nodes: ReadonlyMap<string, ParsedAnimation['nodes'][number]> = new Map(animation.nodes.map(node => [node.id, node])),
): void {
    const properties = new Set<string>();
    for (const channel of channels) if(isFlowDimension(channel.path)){
      const property=JSON.stringify([channel.target,channel.path]);
      if(properties.has(property))fail(channel.id,'multiple declared channels target the same layout dimension');
      properties.add(property);
      if(!nodes.get(channel.target)?.extensions?.flowBoxV1||channel.valueKind!=='number'||channel.family!=='text-layout'||channel.policy!=='override')
        fail(channel.id,'invalid layout dimension binding');
    } else if (pattern.test(channel.path)) {
      const binding = parse(channel.target, channel.path), component = nodes.get(binding.node)?.components?.[binding.index];
      const property = JSON.stringify([channel.target, channel.path]);if (properties.has(property)) fail(channel.id, 'multiple declared channels target the same core style property');properties.add(property);
      validateTarget(component, binding.path, channel.id);
      const text = binding.path.startsWith('text.'), color = binding.path.endsWith('.color'), string = binding.path.endsWith('.value');
      if (channel.family !== (text ? 'text-layout' : 'paint-path') || channel.valueKind !== (string ? 'string' : color ? 'color' : 'number')
        || string && channel.policy !== 'discrete' || !string && !['override', 'additive'].includes(channel.policy) || color && channel.valueSize !== 4)
        fail(channel.id, 'state style family, policy, kind or numeric width does not match its admitted target');
      if (channel.defaultValue !== undefined && channel.defaultValue !== null) normalized(binding.path, channel.defaultValue, channel.id);
    } else if (/^(?:components\.[^.]+\.(?:paint|text|effects?|composite)|(?:paint|text|effect|composite)\.)/u.test(channel.path))
      throw new ProductionFrameError('E_STATE_MACHINE_CHANNEL_ADVANCED_INLINE_UNSUPPORTED', channel.path, 'unsupported production style path');
    if (new Set(channels.map(channel => channel.id)).size !== channels.length) fail('$.channels', 'duplicate core state channel ID');
}

/**
 * Render-only pool. Let the mixed pose resolve ancestor visibility before
 * constructing static paints. The normal sampler drains deferredVisuals in
 * authored order when a branch becomes active. CPU snapshots stay eager.
 */
export class ProductionCollectionVisualRuntime extends ProductionCoreStateVisualRuntime {
  private resolvingPose = false;

  override applyPose(pose: Animation2DPose, playing = false, speed = 1): void {
    this.resolvingPose = true;
    try {super.applyPose(pose, playing, speed);}
    finally {this.resolvingPose = false;}
  }

  protected override _materializeCoreVisual(node: Animation2DRuntimeNode, item: DeferredCoreVisual): void {
    // Called during base construction and timeline sampling as well as
    // during pose application. Never postpone assets, text metrics, dynamic
    // geometry or layout-dependent surfaces. A queued item keeps its order.
    const extension = node.source.extensions;
    const component = item.component;
    if (!this.resolvingPose && component.type === 'org.haiyue.vector-shape@1' &&
        extension?.outlineCoverage && !extension.flowBoxV1 && !extension.flowPathV1 &&
        !extension.weightedPathV1 && !extension.gridDrawingV1 && !extension.texturedMeshV1 &&
        !item.effects?.length && !component.modifiers?.length && !coreNodeHasTimeDependency(node.source) &&
        !(item.composite && ('layers' in item.composite ? item.composite.layers : [item.composite])
          .some(layer => layer.expansionTrack))) {
      node.deferredVisuals.push(item);
      return;
    }
    super._materializeCoreVisual(node, item);
  }
}
