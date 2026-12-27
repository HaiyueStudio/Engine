import { createPlacedGridSession } from '../../layout/session.js';
import type { LayoutTrack, LayoutStyle, LayoutNode, LayoutRect, LayoutConstraints } from '../../layout/types.js';
import type { Animation2DRuntimeNode } from '../Animation2DRuntime.js';
import { FlowTextMeasurements, type AnimationTextRasterizer } from '../AnimationTextRasterizer.js';
import { ProductionFrameError } from './FrameTransaction.js';

type GridPlan={tracks:[number,number,number][];cells:[number,number,number,number][]};
interface Box {
  dynamicGrid?:GridPlan;
  style: LayoutStyle;
  order?: number;
  size: readonly [number, number];
  measureText?: boolean;
  textMeasureWidth?: number;
  resolveInitial?: boolean;
}
interface Item {
  measured?: readonly [number,number];
  contained: {node:Animation2DRuntimeNode;width:number;height:number;alignX:number;alignY:number}[];
  paths: { node: Animation2DRuntimeNode; basis: PathBasis }[];
  node: Animation2DRuntimeNode;
  box: Box;
  children: Item[];
  texts: AnimationTextRasterizer[];
}
type PathBasis = { width: number[]; height: number[] };
type FlowSolution = {
  readonly measures: readonly {index:number; limit:number|undefined; width:number; height:number}[];
  readonly boxes: readonly (LayoutRect|undefined)[];
};
type Delta = { item: Item; x: number; y: number; dw: number; dh: number };
type Side='left'|'right'|'top'|'bottom';
type Edge='margin'|'padding'|'border'|'inset';
type Metric='width'|'height'|'minWidth'|'minHeight'|'maxWidth'|'maxHeight'|'rowGap'|'columnGap'|'basis'|'aspectRatio';
type Cell='column'|'row'|'columnSpan'|'rowSpan';
export type FlowSize = Partial<Record<Metric,number> & Record<Edge,Partial<Record<Side,number>>>> &
  {percent?:FlowSize;tracks?:Record<string,number>;display?:'none'|'flex'|'grid'; placement?:Partial<Record<Cell,number>>};
type Sizes = ReadonlyMap<string,FlowSize>;
const metrics=new Map<string,Metric>([
  ['width','width'],['height','height'],['minWidth','minWidth'],['minHeight','minHeight'],
  ['maxWidth','maxWidth'],['maxHeight','maxHeight'],['gapHorizontal','columnGap'],
  ['gapVertical','rowGap'],['flexBasis','basis'],['aspectRatio','aspectRatio']
]);
const edgePattern=/^(margin|padding|position|border)(Left|Right|Top|Bottom)$/;
const cellPattern=/^grid(Column|Row)(Span)?$/;
const trackPattern=/^track\.(columns|rows)\.(0|[1-9]\d{0,3})$/;
export const isFlowDimension=(path:string)=>{
  if(!path.startsWith('layout.'))return false;
  const name=path.slice(7);
  if(!name.startsWith('percent.'))return metrics.has(name)||edgePattern.test(name)||cellPattern.test(name)||trackPattern.test(name);
  const key=name.slice(8);
  return key!=='aspectRatio' && !key.startsWith('border') && (metrics.has(key)||edgePattern.test(key));
};

export function setFlowValue(size:FlowSize,path:string,value:number,id:string):void {
  const name=path.slice(7), metric=metrics.get(name);
  if(!Number.isFinite(value)||!isFlowDimension(path)) invalid(id);
  if(name.startsWith('percent.'))return setFlowValue(size.percent??={},'layout.'+name.slice(8),value,id);
  if(trackPattern.test(name)){
    if(value<0)invalid(id);
    (size.tracks??={})[name]=value;return;
  }
  if(metric) {
    if(metric==='columnGap' || metric==='rowGap') value=Math.max(0,value);
    if(value<0 || (metric==='aspectRatio' && value===0))invalid(id);
    size[metric]=value;
    return;
  }
  const edge=edgePattern.exec(name);
  if(edge) {
    const group=(edge[1]==='position'?'inset':edge[1]) as Edge;
    if(value<0 && group!=='inset' && group!=='margin')invalid(id);
    (size[group]??={})[edge[2]!.toLowerCase() as Side]=value;
    return;
  }
  const cell=cellPattern.exec(name);
  if(!cell || Math.abs(value)>65536)invalid(id);
  const key=(cell[1]!.toLowerCase()+(cell[2]??'')) as Cell;
  (size.placement??={})[key]=cell[2]?Math.max(1,Math.round(value)):Math.round(value);
}

export function animatedFlowStyle(base:LayoutStyle,override?:FlowSize,parent?:LayoutStyle):LayoutStyle {
  if(!override)return {...base};
  const {percent,tracks,...pixels}=override;
  const style: {-readonly [K in keyof LayoutStyle]:LayoutStyle[K]}={...base,...pixels};
  for(const key of ['margin','padding','border','inset'] as const)
    if (override[key]) style[key]={...base[key],...override[key]};
  if(percent){
    for(const key of metrics.values()){
      const v=percent[key];
      if(v!==undefined && key!=='aspectRatio')style[key]={percent:v};
    }
    for(const key of ['margin','padding','inset'] as const)if(percent[key]){
      const sides={...style[key]};
      for(const [side,value] of Object.entries(percent[key]!))sides[side as Side]={percent:value};
      style[key]=sides;
    }
  }
  if(override.placement) {
    const placement={...base.placement,...override.placement};
    for(const axis of ['column','row'] as const) {
      const raw=override.placement[axis];
      if(raw===undefined)continue;
      const count=(axis==='column'?parent?.columns:parent?.rows)?.length??1;
      if(raw===0)delete placement[axis];
      else placement[axis]=Math.max(0,raw<0?count+raw:raw-1);
    }
    style.placement=placement;
  }
  return style;
}
// Rebuild implicit tracks from authored cells each time, so reversing a
// placement also removes any rows or columns introduced by the previous pose.
export function reflowGrid(root:LayoutNode,plan:GridPlan,sizes:Sizes):void {
  const children=root.children??[];
  const values=sizes.get(root.id)?.tracks;
  if(!Array.isArray(plan.cells)||plan.cells.length!==children.length||!Array.isArray(plan.tracks)||plan.tracks.length>10000)invalid(root.id);
  const tracks:LayoutTrack[][]=[[],[],[],[]];
  for(const row of plan.tracks){
    if(!Array.isArray(row)||row.length!==3)invalid(root.id);
    const [axis,kind,initial]=row, list=tracks[axis];
    if(!list || !Number.isInteger(axis))invalid(root.id);
    const v=(axis<2?values?.['track.'+(axis?'rows':'columns')+'.'+list.length]:undefined)??initial;
    if(!Number.isFinite(v)||v<0)invalid(root.id);
    list.push(kind===1?v:kind===2?{percent:v}:{fr:Math.max(1e-6,v)});
  }
  const starts=[0,0],ends=[tracks[0]!.length,tracks[1]!.length];
  const cells=children.map((node,i)=>{
    const base=plan.cells[i]!, p=sizes.get(node.id)?.placement;
    if(!Array.isArray(base)||base.length!==4 || !base.every(Number.isSafeInteger))invalid(node.id);
    const span=[Math.max(1,p?.columnSpan??base[2]),Math.max(1,p?.rowSpan??base[3])];
    const pos=[p?.column??base[0],p?.row??base[1]].map((v,a)=>{
      const n=v<0?tracks[a]!.length+v:v-1;
      if(v)starts[a]=Math.min(starts[a]!,n);
      ends[a]=Math.max(ends[a]!, (v?n:0)+span[a]!);
      return v?n:undefined;
    });
    return {node,pos,span};
  });
  let w=Math.max(1,ends[0]!-starts[0]!),h=Math.max(1,ends[1]!-starts[1]!);
  const occupied=new Set<number>();
  let budget=2000000;
  const check=()=>{if(w*h>65536)invalid(root.id);};
  check();
  function place(c:typeof cells[number],x:number,y:number,fixed=false){
    const [cw,ch]=c.span as [number,number];
    if(x<0||y<0||x+cw>65536||y+ch>65536)invalid(root.id);
    if(!fixed)for(let j=y;j<y+ch;j++)for(let i=x;i<x+cw;i++){
      if(--budget<0)invalid(root.id);
      if(occupied.has(j*65536+i))return false;
    }
    w=Math.max(w,x+cw);h=Math.max(h,y+ch);check();
    for(let j=y;j<y+ch;j++)for(let i=x;i<x+cw;i++){
      if(--budget<0)invalid(root.id);
      occupied.add(j*65536+i);
    }
    Object.assign(c.node.style,{placement:{column:x,row:y,columnSpan:cw,rowSpan:ch}});
    return true;
  }
  for(const c of cells){
    const [x,y]=c.pos;
    if(x!==undefined && y!==undefined)place(c,x-starts[0]!,y-starts[1]!,true);
  }
  for(const c of cells)if(c.pos[0]===undefined && c.pos[1]!==undefined){
    let x=0;while(!place(c,x,c.pos[1]-starts[1]!))x++;
  }
  let cursor=0;
  for(const c of cells)if(c.pos[1]===undefined){
    let y=Math.floor(cursor/w),x=cursor%w;
    const fixed=c.pos[0];
    if(fixed!==undefined){if(fixed-starts[0]!<x)y++;x=fixed-starts[0]!;}
    while(x+c.span[0]!>w || !place(c,x,y)){
      if(fixed!==undefined)y++;else if(++x+c.span[0]!>w){x=0;y++;}
    }
    cursor=y*w+x+c.span[0]!;
  }
  const axis=(a:number,n:number)=>Array.from({length:n},(_,i)=>{
    const k=i+starts[a]!,list=tracks[a]!,extra=tracks[a+2]!;
    const j=k<0?k:k-list.length;
    return list[k]??(extra.length?extra[((j%extra.length)+extra.length)%extra.length]:undefined)??{fr:1};
  });
  Object.assign(root.style,{columns:axis(0,w),rows:axis(1,h)});
}
function invalid(id: string): never {
  throw new ProductionFrameError('E_HYA_RUNTIME_BINDING', id, 'invalid core flow descriptor');
}

function readBox(node: Animation2DRuntimeNode): Box | undefined {
  const raw = node.source.extensions?.flowBoxV1;
  if (raw === undefined) return;
  const b = raw as Box;
  if (
    !b ||
    typeof b !== 'object' ||
    !b.style ||
    typeof b.style !== 'object' ||
    Array.isArray(b.style) ||
    !Array.isArray(b.size) ||
    b.size.length !== 2 ||
    b.size.some((n) => !Number.isFinite(n) || n < 0) ||
    (b.textMeasureWidth !== undefined && (!Number.isFinite(b.textMeasureWidth) || b.textMeasureWidth <= 0)) ||
    [b.measureText, b.resolveInitial].some((v) => v !== undefined && typeof v !== 'boolean') ||
    (b.order !== undefined && (!Number.isSafeInteger(b.order) || b.order < 0)) ||
    Object.keys(b).some((k) => !['style', 'size', 'order', 'measureText', 'textMeasureWidth', 'resolveInitial','dynamicGrid'].includes(k))
  )
    invalid(node.source.id);
  return b;
}

/** A forest of independently scoped border boxes. Layout deltas are applied after
 * the ordinary sampler, so a restore or a repeated seek never accumulates offsets. */
export class CoreFlowLayout {
  private readonly items = new Map<string, Item>();
  private readonly roots: Item[] = [];
  private readonly listRows: {axis:0|1; rows:Item[]}[] = [];
  private readonly clips: {mask:Animation2DRuntimeNode;owner:Animation2DRuntimeNode}[] = [];
  private readonly listGaps:{parent:string;axis:0|1;gap:number;rows:Animation2DRuntimeNode[]}[]=[];
  private readonly session = createPlacedGridSession(id=>this.items.get(id)?.texts.length===0);
  private readonly previousSizes = new Map<string, string>();
  private lastKey?: string;
  private fontKey = '';
  private resolved: Delta[] = [];
  constructor(nodes: readonly Animation2DRuntimeNode[]) {
    for (const node of nodes) {
      const box = readBox(node);
      if (box) this.items.set(node.source.id, { node, box, children: [], texts: [], paths: [], contained: [] });
    }
    const byId = new Map(nodes.map((n) => [n.source.id, n]));
    for(const host of nodes){
      const ownerId=host.source.extensions?.flowClipOwner;
      if(typeof ownerId==='string'){
        const owner=byId.get(ownerId);
        if(!owner || owner===host || owner.source.parent!==host.source.parent)invalid(host.source.id);
        this.clips.push({mask:host,owner});
      }
      const flow=host.source.extensions?.listFlow as {axis?:number;align?:string;gap?:number}|undefined;
      const slots=host.source.extensions?.listSlots;
      if(flow?.align!=='start' || (flow.axis!==0 && flow.axis!==1) || !Array.isArray(slots)) continue;
      if(host.source.parent && this.items.has(host.source.parent) && typeof flow.gap==='number') {
        const nodes=slots.map(s=>byId.get(s.node as string));
        if(nodes.every((n):n is Animation2DRuntimeNode=>!!n))this.listGaps.push({
          parent:host.source.parent,axis:flow.axis,gap:flow.gap,rows:nodes});
      }
      const rows=slots.map(s=>this.items.get(s.node as string));
      if(rows.length && rows.every((row):row is Item=>row!==undefined))this.listRows.push({axis:flow.axis,rows});
    }
    for (const node of nodes) {
      const item = this.items.get(node.source.id),
        parent = this.items.get(node.source.parent ?? '');
      if (item) (parent?.children ?? this.roots).push(item);
      const fit = node.source.extensions?.flowContainV1 as
        {owner:string;width:number;height:number;alignX:number;alignY:number} | undefined;
      if (fit !== undefined) {
        const owner = fit && this.items.get(fit.owner);
        if (!owner || ![fit.width,fit.height,fit.alignX,fit.alignY].every(Number.isFinite) ||
            fit.width<=0 || fit.height<=0) invalid(node.source.id);
        owner.contained.push({node,width:fit.width,height:fit.height,alignX:fit.alignX,alignY:fit.alignY});
      }
      const basis = node.source.extensions?.flowPathV1 as PathBasis | undefined;
      if (basis !== undefined) {
        let ancestor = node.source.parent,
          depth = 0;
        while (ancestor && !this.items.has(ancestor) && ++depth <= 128)
          ancestor = byId.get(ancestor)?.source.parent;
        const owner = this.items.get(ancestor ?? '');
        if (
          !owner ||
          !basis ||
          ![basis.width, basis.height].every(
            (v) => Array.isArray(v) && v.length > 0 && v.every(Number.isFinite),
          ) ||
          basis.width.length !== basis.height.length ||
          node.source.components?.some(
            (c) =>
              c.type === 'org.haiyue.vector-shape@1' &&
              (!(Array.isArray(c.values) || c.values instanceof Float32Array) ||
                c.values.length !== basis.width.length),
          )
        )
          invalid(node.source.id);
        owner.paths.push({ node, basis });
      }
    }
    // Painter order can differ from sibling layout order.
    for (const item of this.items.values())
      item.children.sort((a, b) => (a.box.order ?? 0) - (b.box.order ?? 0));
  }
  private fontSignature() {
    return Array.from(this.items.values(), (item) =>
      item.texts.map((t) => t.flowFontRevision).join(','),
    ).join('|');
  }
  get fontsChanged() {
    return this.fontKey !== this.fontSignature();
  }
  size(id:string) {return this.items.get(id)?.measured;}
  private solve(root: Item, initial: boolean, time: number, memo:Map<string,FlowSolution[]>, shared: FlowTextMeasurements, sizes?: Sizes) {
    // A solver may ask for the same paragraph during intrinsic sizing,
    // memo verification and final placement. Only reuse within this solve:
    // time, initial/live mode, resolved data and fonts are fixed here.
    let measured: Map<AnimationTextRasterizer, {limit: number | undefined; size: readonly number[]}> | undefined;
    const measure = (text: AnimationTextRasterizer, limit: number | undefined) => {
      const prior = measured?.get(text);
      if (prior && prior.limit === limit) return prior.size;
      const size = text.measureFlow(time, initial, limit, shared);
      (measured ??= new Map()).set(text, {limit, size});
      return size;
    };
    const fit = (item: Item, available?: number) => {
      let width = 0, height = 0;
      if (item.texts.length) {
        const limit = item.box.textMeasureWidth === undefined ? available : Math.min(item.box.textMeasureWidth, available ?? Infinity);
        for (const text of item.texts) {
          const size = measure(text, limit);
          width = Math.max(width, size[0]!);
          height = Math.max(height, size[1]!);
        }
      } else if (!item.children.length) {
        [width, height] = item.box.size;
        if (item.box.style.alignSelf === 'stretch') {
          if (item.box.style.width === undefined) width = 0;
          if (item.box.style.height === undefined) height = 0;
        }
      }
      return {width, height, minWidth: 0, minHeight: 0};
    };
    const build = (item: Item, depth: number, parent?:LayoutStyle): LayoutNode => {
      if (depth > 128) invalid(item.node.source.id);
      const override = sizes?.get(item.node.source.id);
      const style = {...animatedFlowStyle(item.box.style,override,parent)};
      if (item.box.textMeasureWidth !== undefined && item.texts.length === 1 &&
          style.width === undefined && style.height === undefined) {
        const measured = measure(item.texts[0]!, item.box.textMeasureWidth);
        style.width = measured[0]!;
        style.height = measured[1]!;
      }
      const node = { id: item.node.source.id, contentVersion: 0, style, children: item.children.map(c => build(c, depth + 1,style)) };
      if(item.box.dynamicGrid && style.display==='grid' && sizes)
        reflowGrid(node,item.box.dynamicGrid,sizes);
      // A hug-sized paragraph group with an authored wrap width has intrinsic dimensions.
      // Resolve it once so each ancestor does not re-wrap its children at successively tighter widths.
      if (style.display !== 'none' && style.width === undefined && style.height === undefined &&
          style.shrink === 0 && !style.grow && item.children.some(c => c.box.textMeasureWidth !== undefined) &&
          item.children.every(c => c.box.measureText && c.children.length === 0)) {
        const rect = this.session.update(node, { width: unbounded, height: unbounded },
          (id, limits) => fit(this.items.get(id)!, limits.width.value)).rects.get(node.id)!;
        style.width = rect.width;
        style.height = rect.height;
      }
      return node;
    };
    const fixed = (value: number) => ({ mode: 'exact' as const, value });
    const unbounded = { mode: 'unbounded' as const };
    const size = sizes?.get(root.node.source.id);
    const constraints: LayoutConstraints = {
      ...(size?.width !== undefined
        ? { width: fixed(size.width) }
        : {
            width:
              root.box.style.width === undefined || root.box.style.width === 'auto'
                ? unbounded
                : fixed(root.box.size[0]),
          }),
      ...(size?.height !== undefined
        ? { height: fixed(size.height) }
        : {
            height:
              root.box.style.height === undefined || root.box.style.height === 'auto'
                ? unbounded
                : fixed(root.box.size[1]),
          }),
    };
    const tree = build(root, 1);
    // List templates can produce hundreds of equivalent independent roots.
    // Cache a bounded number of small trees only for this layout pass. A
    // match includes topology, constraints, style and all intrinsic inputs.
    // A single root can also be solved twice (baseline and animated).
    // Avoid preparing lookup keys when it has no baseline to compare.
    const maxNodes = this.roots.length === 1 && root.box.resolveInitial ? 0 : 256;
    const nodes: LayoutNode[] = [tree];
    for (let i = 0; i < nodes.length && nodes.length <= maxNodes; i++) {
      const children = nodes[i]!.children;
      if (children) for (const child of children) {
        nodes.push(child);
        if (nodes.length > maxNodes) break;
      }
    }
    if (nodes.length > maxNodes)
      return this.session.update(tree, constraints, (id, limits) => fit(this.items.get(id)!, limits.width.value)).rects;
    const items = nodes.map(node => this.items.get(node.id)!);
    const key = JSON.stringify([constraints, nodes.map((node,i) =>
      [node.children?.length ?? 0, node.style, items[i]!.box.size, items[i]!.texts.length])]);
    // List rows often alternate between the same two text sizes for the
    // baseline and the bound value. Retain both, but recheck every measured
    // constraint before sharing a result across different node identities.
    const candidates = memo.get(key);
    const cached = candidates?.find(solution => solution.measures.every(({index,limit,width,height}) => {
      const size = fit(items[index]!,limit);
      return size.width === width && size.height === height;
    }));
    if (cached) {
      const result = new Map<string, LayoutRect>();
      cached.boxes.forEach((box,i) => {if (box) result.set(nodes[i]!.id,box);});
      return result;
    }
    const measures: FlowSolution['measures'][number][] = [];
    const rects = this.session.update(tree, constraints, (id, limits) => {
      const item = this.items.get(id)!, limit = limits.width.value, size = fit(item,limit);
      if (item.texts.length) measures.push({index:items.indexOf(item),limit,width:size.width,height:size.height});
      return size;
    }).rects;
    if ((candidates || memo.size < (key.length <= 16384 ? 128 : 16)) &&
        key.length <= 65536 && measures.length <= 128 && (candidates?.length ?? 0) < 4) {
      const solution = {measures, boxes:nodes.map(node=>rects.get(node.id))};
      if (candidates) candidates.push(solution);
      else memo.set(key,[solution]);
    }
    return rects;
  }
  private collect(time: number, sizes: Sizes) {
    const result: Delta[] = [];
    const memo = new Map<string,FlowSolution[]>();
    const shared = new FlowTextMeasurements();
    // Baseline and bound layout have the same inputs for unaffected roots.
    // Still solve once for validation and display:none; a grid can reflow
    // on the live pass even when this particular root has no size binding.
    const unchanged = (item: Item): boolean => !sizes.has(item.node.source.id) &&
      !item.box.dynamicGrid && item.texts.every(text => text.flowUsesAuthoredMetrics) &&
      item.children.every(unchanged);
    for (const root of this.roots) {
      const original = root.box.resolveInitial ? undefined : this.solve(root, true, time, memo, shared);
      const current = original && unchanged(root) ? original : this.solve(root, false, time, memo, shared, sizes);
      const walk = (item: Item, parent?: LayoutRect, baseParent?: LayoutRect) => {
        const {
          source: { id, transform },
        } = item.node;
        const box = current.get(id);
        if (!box) return; // display:none removes this entire branch from the solved tree.
        const hiddenBaseline = item.box.style.display==='none' || (parent && !baseParent);
        const base = hiddenBaseline ? undefined : original?.get(id);
        const x = parent
          ? box.x - parent.x - (base ? base.x - baseParent!.x : (transform?.position?.[0] ?? 0))
          : 0;
        const y = parent
          ? box.y - parent.y - (base ? base.y - baseParent!.y : (transform?.position?.[1] ?? 0))
          : 0;
        result.push({
          item,
          x,
          y,
          dw: box.width - (base?.width ?? item.box.size[0]),
          dh: box.height - (base?.height ?? item.box.size[1]),
        });
        for (const child of item.children) walk(child, box, base);
      };
      walk(root);
    }
    return result;
  }
  apply(
    nodes: readonly Animation2DRuntimeNode[],
    time: number,
    sizes: Sizes,
    resize: (
      node: Animation2DRuntimeNode,
      size: Box['size'],
      dw: number,
      dh: number,
      basis?: PathBasis,
    ) => void,
    resetSurfaces = false,
  ) {
    for (const item of this.items.values()) item.texts.length = 0;
    const signature: unknown[] = [...sizes];
    let changed = sizes.size > 0 || this.roots.some((root) => root.box.resolveInitial);
    for (const node of nodes) {
      const parent = this.items.get(node.source.parent ?? '');
      if (!parent?.box.measureText) continue;
      for (const visual of node.visuals) {
        const text = visual.textRasterizer;
        if (!text) continue;
        parent.texts.push(text);
        const doc = text.evaluateDocument(time);
        signature.push(node.source.id, doc, text.flowFontRevision, text.styleSample(time, doc), text.flowAnimated && time !== 0);
        if (
          (text.flowAnimated && time !== 0) ||
          doc.text !== text.component.text ||
          doc.fontSize !== text.component.fontSize ||
          (doc.tracking ?? 0) !== (text.component.tracking ?? 0) ||
          Object.keys(doc.state ?? {}).some((k) => /fontSize|tracking|lineHeight|paragraphSpacing/.test(k))
        )
          changed = true;
      }
    }
    const key = JSON.stringify(signature);
    if (this.lastKey !== key) {
      this.resolved = changed
        ? this.collect(time, sizes)
        : [...this.items.values()].map((item) => ({ item, x: 0, y: 0, dw: 0, dh: 0 }));
      this.lastKey = key;
    }
    for(const {parent,axis,gap,rows} of this.listGaps){
      const value=sizes.get(parent)?.[axis===0?'columnGap':'rowGap'];
      if(value===undefined || value===gap)continue;
      const position=(n:Animation2DRuntimeNode)=>axis===0?n.transform.x:-n.transform.y;
      const visible=rows.filter(r=>r.opacity>0).sort((a,b)=>position(a)-position(b));
      for(const [i,node] of visible.entries()){
        const shift=i*(value-gap),t=node.transform;
        if(shift)t.setPosition(t.x+(axis===0?shift:0),t.y-(axis===1?shift:0));
      }
    }
    if(this.listRows.length){
      const deltas=new Map(this.resolved.map(d=>[d.item,d]));
      for(const {axis,rows} of this.listRows){
        const visible=rows.filter(r=>r.node.opacity>0);
        const pos=(r:Item)=>axis===0?r.node.transform.x:-r.node.transform.y;
        visible.sort((a,b)=>pos(a)-pos(b));
        let extra=0;
        for(const item of visible){
          const delta=deltas.get(item), t=item.node.transform;
          if(extra) t.setPosition(t.x+(axis===0?extra:0),t.y-(axis===1?extra:0));
          extra+=axis===0?(delta?.dw??0):(delta?.dh??0);
        }
      }
    }
    for (const { item, x, y, dw, dh } of this.resolved) {
      item.measured=[item.box.size[0]+dw,item.box.size[1]+dh];
      const t = item.node.transform;
      if (x || y) t.setPosition(t.x + x, t.y - y);
      for (const child of item.contained) {
        const width = item.box.size[0]+dw, height = item.box.size[1]+dh;
        const scale = Math.min(width/child.width,height/child.height);
        child.node.transform.setScale(scale,scale);
        child.node.transform.setPosition((width-child.width*scale)*child.alignX,-(height-child.height*scale)*child.alignY);
      }
      const id = item.node.source.id,
        size = dw + ',' + dh;
      if (this.previousSizes.get(id) === size && !(resetSurfaces && (dw || dh))) continue;
      if (dw || dh || this.previousSizes.has(id)) {
        for (const text of item.texts) text.setFlowDelta(dw, dh);
        resize(item.node, item.box.size, dw, dh);
        for (const path of item.paths) resize(path.node, item.box.size, dw, dh, path.basis);
      }
      this.previousSizes.set(id, size);
    }
    // Row masks are siblings so that clipping never composites a node into itself.
    for(const {mask,owner} of this.clips)
      mask.transform.setPosition(owner.transform.x,owner.transform.y);
    this.fontKey = this.fontSignature();
  }
  dispose() {
    this.session.dispose();
    this.items.clear();
    this.listGaps.length=0;
    this.listRows.length=0;
    this.clips.length=0;
    this.roots.length = this.resolved.length = 0;
    this.previousSizes.clear();
  }
}
