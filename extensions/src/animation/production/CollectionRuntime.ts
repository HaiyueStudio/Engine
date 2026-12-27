import type {AnimationDocument, AnimationNode} from '@haiyue/animation-spec';
import type {ProductionDataCommand, ProductionDataOwner} from './DataOwner.js';
import {ProductionFrameError, type ProductionFrameInput, type ProductionFrameStage} from './FrameTransaction.js';

type Point = readonly [number, number];
interface Presenter {
  owner: string;
  sized: boolean;
  loadingSeconds: number;
  doubleAmount: boolean;
  amountOrdinal?: number;
  amountLayout?: boolean;
}
interface Row {
  presenter?: Presenter;
  outsideTarget?: string;
  empty?: string;
  emptyProperty?: string;
  item: string;
  target: string;
  owner: string;
  position: Point;
  size: Point;
}
interface Category {key:string; value:number; target:string; details?:string; highlight?:string; rowEnum?:{instance:string;property:string}}
interface Grid {
  menu: string;
  filter: string;
  categories: Category[];
  outline?: string;
  counter?: string;
  hover: string;
  delay: number;
  revealSeconds?: number;
  positionX: string;
  columns: number;
  pitch: number;
  rankProperty?: string;
  origin: Point;
  height: number;
  clipTop?: number;
}
interface Hover {row:Row; point:Point; elapsed:number}
interface Transfer {
  kind: 'transfer';
  source: string[];
  list: string;
  modeOwner: string;
  mode: string;
  disabled: string;
  category: string;
  contents: string;
  batches: number;
  scrollTarget: string;
  positionY: string;
  elasticFactor: number;
  grid?: Grid;
  glyph?: {model:string;ordinal:string;target:string;values:number[];amountOrdinal?:number};
  items: Row[];
  dragPresenter?: Presenter;
  itemReference?: string;
  detailOpenTime?: number;
  geometryProperties?: string[];
  gridOwner?: string;
  scrollInput?: {property:string;scale:number};
  footprint?: {property:string;large:number};
  collections: {accept: string[]; rows: Row[]; listOwner?:string; listProperty?:string; rankProperty?:string; columns?:number; countOwner?:string; countProperty?:string}[];
}
interface Scroll {
  kind: 'scroll';
  owner: string;
  target: string;
  origin: Point;
  limit: number;
  axis?: 0|1;
  friction?: number;
  multiplier?: number;
  snapPoints?: readonly number[];
  parent?: string;
  regions?: readonly Scroll[];
  bars?:readonly {owner:string;target:string;origin:Point;travel:number}[];
}
type Program = Transfer | Scroll;
type Contains = (target: string, point: Point) => boolean;
interface Drag {row: Row; pointer: number; start: Point; point?: Point; moving: boolean}
interface Press {pointer:number; start:number; offset:number; thumbRatio?:number}
interface ScrollState {offset:number;velocity:number;press?:Press|undefined;destination?:number|undefined}

function snapDestination(region:Scroll, offset:number, velocity:number) {
  const projected=-(offset+velocity/(region.friction??8));
  return region.snapPoints?.reduce((best,value)=>Math.abs(value-projected)<Math.abs(best-projected)?value:best);
}

// Resolve both footprints against the same snapshot. No mutation on a rejected drop.
function planDrop(p:Transfer, item:Row, target:Row, occupant:(slot:Row)=>unknown,
  read:(id:string,key:string)=>unknown) {
  const cells=(row:Row,anchor:Row) => {
    const group=p.collections.find(g=>g.rows.includes(anchor));
    const category=read(row.item,p.category);
    if (!group || typeof category!=='string' || !group.accept.includes(category)) return;
    const cols=group.columns;
    if (!cols || !p.footprint || read(row.item,p.footprint.property)!==p.footprint.large) return [anchor];
    const i=group.rows.indexOf(anchor);
    if (i%cols===cols-1 || i+cols+1>=group.rows.length) return;
    return [anchor,group.rows[i+1]!,group.rows[i+cols]!,group.rows[i+cols+1]!];
  };
  const next=cells(item,target);
  if (!next) return;
  const slots=p.collections.flatMap(g=>g.rows);
  const previous=slots.filter(s=>occupant(s)===item.item);
  const blockers=new Set(next.map(occupant).filter(id=>id!==undefined && id!==item.item));
  if (blockers.size>1) return;
  const other=p.items.find(r=>blockers.has(r.item));
  if (blockers.size && !other) return;
  const edits=new Map<Row,Row|undefined>();
  for (const slot of previous) edits.set(slot,undefined);
  if (other) {
    const old=slots.filter(s=>occupant(s)===other.item);
    for (const slot of old) edits.set(slot,undefined);
    if (previous.length) {
      const back=cells(other,previous[0]!);
      if (!back || back.some(s=>next.includes(s) || (!edits.has(s) && occupant(s)!==undefined))) return;
      for (const slot of back) edits.set(slot,other);
    }
  }
  for (const slot of next) edits.set(slot,item);
  return {edits,other,swapped:previous.length>0};
}

function coast(offset:number, velocity:number, dt:number, limit:number, friction:number) {
  const next=Math.max(-limit,Math.min(0,offset+velocity*dt));
  const speed=velocity*Math.max(0,1-dt*friction);
  return {offset:next,velocity:next===0 || next===-limit || Math.abs(speed)<5 ? 0 : speed};
}

function invalid(message: string): never {
  throw new ProductionFrameError('E_HYA_RUNTIME_BINDING','$.collectionProgram',message);
}
function pair(point: unknown): point is Point {
  return Array.isArray(point) && point.length === 2 && point.every(Number.isFinite);
}

// Allocate an independent subtree for each declared pool member. Resource IDs remain shared.
// Expanded documents pass through the standard animation parser before any draw owner is created.
export function instantiateCollections(document: AnimationDocument): AnimationDocument {
  const library = document.nodes.find(node => node.extensions?.collectionTemplates)?.extensions?.collectionTemplates;
  if (library === undefined) return document;
  if (!Array.isArray(library)) return invalid('expected an array of visual templates');
  const nodes: AnimationNode[] = [];
  let expandedCount = document.nodes.length;
  if (expandedCount > 16384) return invalid('expanded visual pool exceeds composition limits');
  let expandedBytes = 0;
  const costs = new Map<number,number>();
  const plans = new Map<number, {node:AnimationNode;id:string;parent:string;mask:string}[]>();
  for (const host of document.nodes) {
    nodes.push(host);
    const index = host.extensions?.collectionTemplate;
    if (index === undefined) continue;
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || !Array.isArray(library[index]))
      return invalid('missing visual template');
    const source: AnimationNode[] = library[index];
    let plan = plans.get(index);
    const cost = costs.get(index) ?? new TextEncoder().encode(JSON.stringify(source)).length;
    costs.set(index,cost);
    expandedBytes += cost + source.length * (host.id.length * 12 + 64);
    expandedCount += source.length;
    if (expandedBytes > 64*1024*1024 || expandedCount > 16384)
      return invalid('expanded visual pool exceeds composition limits');
    // Validate each template's local graph once. The expanded instances
    // still have independent node/parent/mask IDs and pay their full budget.
    if (!plan) {
      const local = new Set(source.map(node => node.id));
      const suffix = (id: string) => local.has(id) ? '::' + id : invalid('external template reference');
      plan = source.map(node => {
        if ((node.extensions && Object.entries(node.extensions).some(([key,value]) =>
            key === 'outlineCoverage' ? value !== true && value !== 'msaa4' :
            key === 'compositeCoverage' ? value !== 'rounded-stroke' && value !== true :
            key === 'collectionVariants' ? !Array.isArray(value) || !value.length || value.length>256 :
            key === 'flowBoxV1' || key === 'flowPathV1' || key === 'geometryOutputsV1' ? !value || typeof value!=='object' || Array.isArray(value) :
            key === 'mergedStrokeWidth' ? typeof value !== 'number' || !Number.isFinite(value) || value<=0 :
            !['riveFeather','riveDither','rectAntialias'].includes(key) || value !== true)) ||
            (node.composite && (!('kind' in node.composite) || node.composite.kind !== 'mask')))
          return invalid('unexpected nested extension or composite');
        return {node, id:suffix(node.id), parent:node.parent ? suffix(node.parent) : '',
          mask:node.composite ? suffix(node.composite.source) : ''};
      });
      plans.set(index,plan);
    }
    for (const {node,id,parent,mask} of plan) {
      nodes.push({...node,id:host.id+id,parent:host.id+parent,
        ...(node.composite && {composite:{...node.composite,source:host.id+mask}})});
    }
  }
  // Place a live stroke immediately after the static paints of its authored
  // shape, before later siblings such as the category glyph.
  const after=new Map<string,AnimationNode[]>();
  const ids=new Set(nodes.map(n=>n.id));
  for (const node of nodes) {
    const anchor=node.extensions?.paintRemovedFrom;
    if (anchor===undefined) continue;
    if (typeof anchor!=='string' || !ids.has(anchor) || anchor===node.id) return invalid('invalid collection paint anchor');
    const batch=after.get(anchor)??[];
    batch.push(node);
    after.set(anchor,batch);
  }
  if (!after.size) return {...document,nodes};
  const ordered=nodes.filter(n=>n.extensions?.paintRemovedFrom===undefined).flatMap(n=>[n,...(after.get(n.id)??[])]);
  if (ordered.length!==nodes.length) return invalid('nested collection paint anchor');
  return {...document,nodes:ordered};
}

/** Input comes from the player's existing router. All edits join its frame checkpoint. */
export class CollectionRuntime {
  private readonly program: Program;
  private readonly events: ProductionFrameInput[] = [];
  private updates = 0;
  private offset = 0;
  private percentInput: number | undefined;
  private percentIntent: number | undefined;
  private scrollPress: Press | undefined;
  private readonly scrollRegions: Scroll[] = [];
  private scrollStates = new Map<string,ScrollState>();
  private velocity = 0;
  private drag: Drag | undefined;
  private hover: Hover | undefined;
  private gridRows: readonly unknown[] = [];
  private presented = new Map<string,{item:string; elapsed:number}>();
  private selection: number | undefined;
  private menuPress: {pointer:number; target:string} | undefined;
  constructor(value: unknown, private readonly data: ProductionDataOwner, private readonly contains: Contains) {
    const p = value as Program;
    if (p?.kind === 'scroll') {
      const seen=new Set<string>();
      if(p.regions!==undefined && (!Array.isArray(p.regions)||p.regions.length>1023)) invalid('invalid scroll regions');
      for(const region of [p,...(p.regions??[])]) {
        if (!region || !pair(region.origin) || !Number.isFinite(region.limit) || region.limit<=0 ||
          typeof region.target!=='string' || seen.has(region.target) || typeof region.owner!=='string' ||
          (region.parent!==undefined && !seen.has(region.parent)) || ![0,1].includes(region.axis??1) ||
          !Number.isFinite(region.multiplier??1) || !Number.isFinite(region.friction??8) || (region.friction??8)<=0 ||
          (region.snapPoints!==undefined && (!Array.isArray(region.snapPoints)||!region.snapPoints.length ||
          region.snapPoints.some((v:number)=>!Number.isFinite(v)||v<0||v>region.limit)))) invalid('invalid scroll content');
        if(region.bars!==undefined && (!Array.isArray(region.bars) || region.bars.length>64 ||
           region.bars.some((bar:NonNullable<Scroll['bars']>[number])=>!bar || typeof bar.owner!=='string' || typeof bar.target!=='string' ||
             !pair(bar.origin) || !Number.isFinite(bar.travel) || bar.travel<=0))) invalid('invalid scrollbar');
        seen.add(region.target);
        this.scrollRegions.push(region);
      }
    } else if (p?.kind === 'transfer') {
      if (!Number.isSafeInteger(p.batches) || p.batches < 1 || !Array.isArray(p.items) || !Array.isArray(p.collections)
        || !Array.isArray(p.source) || !p.source.length || p.source.some(id=>typeof id!=='string')
        || !Number.isFinite(p.elasticFactor) || p.elasticFactor <= 0 || p.elasticFactor > 1
        || [p.mode,p.modeOwner,p.disabled,p.category,p.contents,p.list,p.positionY,p.scrollTarget].some(id=>typeof id!=='string'||!id)
        || (p.gridOwner!==undefined && !p.source.includes(p.gridOwner))
        || (p.scrollInput!==undefined && (!p.scrollInput?.property || !Number.isFinite(p.scrollInput.scale)))
        || (p.geometryProperties!==undefined && (!Array.isArray(p.geometryProperties) || p.geometryProperties.length!==4 ||
          new Set(p.geometryProperties).size!==4 || p.geometryProperties.some(k=>typeof k!=='string'||!k))))
        invalid('invalid transfer declaration');
      const g=p.grid;
      if (p.glyph && (![p.glyph.model,p.glyph.ordinal,p.glyph.target].every(k=>typeof k==='string' && k.length) ||
          !Array.isArray(p.glyph.values) || !p.glyph.values.length || p.glyph.values.length>256 ||
          !p.glyph.values.every(Number.isSafeInteger))) invalid('invalid item glyph selection');
      if (p.footprint && (typeof p.footprint.property!=='string' || !p.footprint.property ||
        !Number.isSafeInteger(p.footprint.large))) invalid('invalid footprint');
      if (g && (!pair(g.origin) || !Number.isSafeInteger(g.columns) || g.columns<1 ||
        (g.clipTop!==undefined && !Number.isFinite(g.clipTop)) ||
        ![g.height,g.pitch,g.delay].every(n=>Number.isFinite(n)&&n>0) ||
        (g.revealSeconds!==undefined && (!Number.isFinite(g.revealSeconds)||g.revealSeconds<=0)) ||
        ![g.menu,g.filter,g.hover,g.positionX].every(id=>typeof id==='string' && id) ||
        (g.counter!==undefined && (typeof g.counter!=='string' || !g.counter)) ||
        (p.itemReference!==undefined && (typeof p.itemReference!=='string' || !p.itemReference)) ||
        (p.detailOpenTime!==undefined && (!Number.isFinite(p.detailOpenTime) || p.detailOpenTime<0)) ||
        (g.outline!==undefined && typeof g.outline!=='string') ||
        !Array.isArray(g.categories) || g.categories.length<2 || g.categories.length>256 ||
        g.categories.some(c=>!c || typeof c.key!=='string'||!Number.isSafeInteger(c.value)||typeof c.target!=='string' ||
          (c.rowEnum!==undefined && (!c.rowEnum || ![c.rowEnum.instance,c.rowEnum.property].every(id=>typeof id==='string' && id.length))) ||
          (c.details!==undefined && typeof c.details!=='string') || (c.highlight!==undefined && typeof c.highlight!=='string')) ||
        new Set(g.categories.map(c=>c.value)).size!==g.categories.length)) invalid('invalid category grid');
      for (const group of p.collections) if (!Array.isArray(group.rows) || !Array.isArray(group.accept)
        || ((group.listOwner!==undefined || group.listProperty!==undefined) && ![group.listOwner,group.listProperty].every(v=>typeof v==='string' && v.length))
        || ((group.countOwner!==undefined || group.countProperty!==undefined) &&
          ![group.countOwner,group.countProperty].every(id=>typeof id==='string' && id))
        || (group.columns!==undefined && (!Number.isSafeInteger(group.columns)||group.columns<1||group.columns>group.rows.length))
        || group.accept.some(category=>typeof category!=='string')) invalid('invalid drop group');
      const rows = [...p.items,...p.collections.flatMap(group=>group.rows)];
      if (new Set(rows.map(row=>row.item)).size !== rows.length || rows.length > 16384)
        invalid('invalid or duplicate row identity');
      const presenters=[p.dragPresenter,...rows.map(r=>r.presenter)].filter((v):v is Presenter=>v!==undefined);
      if (presenters.some(v=>!v || typeof v.owner!=='string' || !v.owner || typeof v.sized!=='boolean' ||
          !Number.isFinite(v.loadingSeconds) || v.loadingSeconds<0 ||
          (v.amountOrdinal!==undefined && !Number.isSafeInteger(v.amountOrdinal)) ||
          (v.amountLayout!==undefined && typeof v.amountLayout!=='boolean') ||
          (v.doubleAmount!==undefined && typeof v.doubleAmount!=='boolean')) ||
          new Set(presenters.map(v=>v.owner)).size!==presenters.length) invalid('invalid collection presenter');
      for (const row of rows) if (!pair(row.position) || !pair(row.size) || row.size.some(n=>n<=0)
        || (row.outsideTarget!==undefined && (typeof row.outsideTarget!=='string'||!row.outsideTarget))
        || (row.empty!==undefined && typeof row.empty!=='string') || (row.emptyProperty!==undefined && (!row.empty || typeof row.emptyProperty!=='string'))
        || [row.item,row.owner,row.target].some(id=>typeof id!=='string' || !id)) invalid('invalid collection row');
    } else invalid('unknown collection program');
    this.program = p;
  }
  begin(): void {this.events.length = 0;}
  route(event: ProductionFrameInput): boolean {
    if (event.kind === 'wheel' && (this.program.kind === 'scroll' || this.program.grid)) {
      if (!pair(event.point) || !pair(event.value)) invalid('wheel requires a logical point and delta pair');
      this.events.push(event);
      return true;
    }
    if (event.kind.startsWith('pointer-') || event.kind === 'blur') this.events.push(event);
    return false;
  }
  stage(): ProductionFrameStage {
    return {id:'collection-data',phase:'atomic-data',prepare:context=>{
      const program = this.program;
      const reset = !!context.transport?.relocation && context.transport.relocation !== 'seek';
      const updates = (reset ? 0 : this.updates) + 1;
      let offset = reset ? 0 : this.offset;
      let percentInput=reset ? undefined : this.percentInput;
      let percentIntent=reset ? undefined : this.percentIntent;
      let velocity = reset ? 0 : this.velocity;
      const dt=context.request.deltaSeconds;
      let press = reset ? undefined : this.scrollPress;
      const presented = reset ? new Map<string,{item:string;elapsed:number}>() : new Map(this.presented);
      let drag = reset ? undefined : this.drag;
      let hover = reset ? undefined : this.hover;
      let gridRows = reset ? [] : this.gridRows;
      let selection = reset ? undefined : this.selection;
      let menuPress = reset ? undefined : this.menuPress;
      const write = (commands: ProductionDataCommand[]) => this.data.prepareCommands(commands).commit();
      const set = (instance:string,key:string,value:ProductionDataCommandValue): ProductionDataCommand =>
        ({op:'set',instance,path:[key],value});
      // Slot identities belong to the data list. Geometry belongs to its position.
      // Rebuild the frame-local order so hit tests, multi-cell drops and drawing agree.
      const p = program.kind==='transfer' && program.collections.some(g=>g.listOwner)
        ? {...program,collections:program.collections.map(group=>{
          if (!group.listOwner || !group.listProperty) return group;
          const order=this.data.readDuringFrame(group.listOwner,[group.listProperty]);
          if (!Array.isArray(order)) return invalid('expected an ordered slot list');
          const indices=new Map(order.map((id,i)=>[id,i]));
          const edits:ProductionDataCommand[]=[];
          const rows=group.rows.flatMap(row=>{
            const i=indices.get(row.item);
            const position=i===undefined?undefined:group.rows[i]?.position;
            if (this.data.readDuringFrame(row.owner,['visible'])!==!!position)
              edits.push(set(row.owner,'visible',!!position));
            if (group.rankProperty && i!==undefined && this.data.readDuringFrame(row.owner,[group.rankProperty])!==i)
              edits.push(set(row.owner,group.rankProperty,i));
            if (!position) return [];
            const previous=this.data.readDuringFrame(row.owner,['position']);
            if (!Array.isArray(previous) || previous[0]!==position[0] || previous[1]!==position[1]) {
              edits.push(set(row.owner,'position',position));
              if (program.geometryProperties) for (const [axis,value] of [...position,...row.size].entries()) {
                const key=program.geometryProperties[axis]!;
                if (this.data.readDuringFrame(row.item,[key])!==value) edits.push(set(row.item,key,value));
              }
              const contents=this.data.readDuringFrame(row.item,[program.contents]);
              if (row.emptyProperty && Array.isArray(contents)) edits.push(set(row.item,row.emptyProperty,!contents.length));
            }
            return [{row:position===row.position?row:{...row,position},index:i!}];
          });
          if (edits.length) write(edits);
          return {...group,rows:rows.sort((a,b)=>a.index-b.index).map(r=>r.row)};
        })} : program;
      let stagedScroll=this.scrollStates;
      if (p.kind === 'scroll') {
        stagedScroll=new Map();
        for(const region of this.scrollRegions) {
          const state:ScrollState={offset:0,velocity:0,...(reset?undefined:this.scrollStates.get(region.target))};
          if(!state.press && state.velocity) Object.assign(state,coast(state.offset,state.velocity,dt,region.limit,region.friction??8));
          else if(!state.press && state.destination!==undefined){state.offset=state.destination;state.destination=undefined;}
          stagedScroll.set(region.target,state);
        }
        const regions=new Map(this.scrollRegions.map(region=>[region.target,region]));
        for(const event of this.events) {
          const hit=new Set<string>();
          if(event.point) for(const region of this.scrollRegions)
            if((!region.parent || hit.has(region.parent)) && this.contains(region.target,event.point)) hit.add(region.target);
          let region=this.scrollRegions.find(r=>stagedScroll.get(r.target)?.press?.pointer===event.pointerId && event.pointerId!==undefined);
          if(event.kind==='blur' || event.kind==='pointer-cancel') {
            for(const state of stagedScroll.values()) if(event.kind==='blur'||(state.press && state.press.pointer===event.pointerId)){
              state.offset=state.press?.offset??state.offset;state.press=undefined;state.velocity=0;state.destination=undefined;
            }
            continue;
          }
          let thumbRatio:number|undefined;
          if(!region && event.kind==='pointer-down' && event.point) {
            for(const owner of this.scrollRegions) {
              const bar=owner.bars?.find(b=>this.contains(b.target,event.point!));
              if(bar){region=owner;thumbRatio=-owner.limit/bar.travel;}
            }
          }
          if(!region) region=regions.get([...hit].at(-1)??'');
          if(!region) continue;
          const state=stagedScroll.get(region.target)!;
          const axis=region.axis??1;
          if(event.kind==='wheel') {
            const delta=[...(event.value as Point)];
            while(region){
              const s=stagedScroll.get(region.target)!;
              const a:0|1=region.axis??1;
              const input=a===0&&!delta[0]?1:a;
              const next=Math.max(-region.limit,Math.min(0,s.offset-delta[input]!));
              delta[input]!-=s.offset-next;
              if(next!==s.offset){s.velocity=0;s.destination=undefined;s.offset=next;}
              region=region.parent?regions.get(region.parent):undefined;
            }
          } else if(event.kind==='pointer-down' && event.point && !state.press && (event.button??0)===0){
            state.press={pointer:event.pointerId!,start:event.point[axis],offset:state.offset,...(thumbRatio!==undefined && {thumbRatio})};
            state.velocity=0;state.destination=undefined;
          } else if(state.press && state.press.pointer===event.pointerId){
            if(event.kind==='pointer-move' && event.point){
              const next=Math.max(-region.limit,Math.min(0,state.press.offset+(event.point[axis]-state.press.start)*(state.press.thumbRatio??region.multiplier??1)));
              state.velocity=dt>0 && !state.press.thumbRatio?(next-state.offset)/dt:0;state.offset=next;
            } else if(event.kind==='pointer-up'){
              state.press=undefined;
              const snap=snapDestination(region,state.offset,state.velocity);
              if(snap!==undefined){state.destination=-snap;state.velocity=(state.destination-state.offset)*(region.friction??8);}
            }
          }
        }
        for(const region of this.scrollRegions){
          const value=stagedScroll.get(region.target)!.offset;
          if(value===(this.scrollStates.get(region.target)?.offset??0) && !reset) continue;
          const position=[...region.origin];position[region.axis??1]!+=value;
          const changes=[set(region.owner,'position',position)];
          for(const bar of region.bars??[]) {
            const thumb=[...bar.origin];
            thumb[region.axis??1]!-=value*bar.travel/region.limit;
            changes.push(set(bar.owner,'position',thumb));
          }
          write(changes);
        }
      } else {
        const slots = p.collections.flatMap(group=>group.rows);
        const read = (instance:string,key:string) => this.data.readDuringFrame(instance,[key]);
        const occupant = (slot:Row) => {
          const items = read(slot.item,p.contents);
          if (!Array.isArray(items) || items.length>1) return invalid('expected a single-item drop slot');
          return items[0];
        };
        if (reset) write([set(p.modeOwner,p.mode,0),...p.source.map(id=>set(id,p.list,[])),
          ...slots.map(row=>set(row.item,p.contents,[])),...p.items.flatMap(row=>[
            set(row.item,p.disabled,false),set(row.owner,'visible',false),set(row.owner,'position',row.position)])]);
        const grid = p.grid;
        const rowValue = (category:Category):number => {
          if (!category.rowEnum) return category.value;
          const value = read(category.rowEnum.instance,category.rowEnum.property);
          if (typeof value!== 'number' || !Number.isSafeInteger(value)) return invalid('expected a category enum ordinal');
          return value;
        };
        if (grid && !drag && !press) {
          for (const event of this.events) {
            if (event.kind==='blur' || (event.kind==='pointer-cancel' && menuPress?.pointer===event.pointerId)) menuPress=undefined;
            if (!event.point || (event.button??0)!==0) continue;
            if (event.kind==='pointer-down' && !menuPress) {
              const button = grid.categories.find(c=>this.contains(c.target,event.point!));
              if (button) menuPress={pointer:event.pointerId!,target:button.target};
            } else if (event.kind==='pointer-up' && menuPress && event.pointerId===menuPress.pointer) {
              const button = grid.categories.find(c=>c.target===menuPress!.target);
              if (button && this.contains(button.target,event.point)) write([set(grid.menu,grid.filter,rowValue(button))]);
              menuPress=undefined;
            }
          }
        }
        const filter = grid && read(grid.menu,grid.filter);
        const changed = grid && updates>=p.batches && selection!==filter;
        if (updates === p.batches || changed) {
          let rows = p.items;
          if (grid) {
            const group=grid.categories.find(c=>c.value===filter);
            if (!group) return invalid('unknown collection category');
            if (group!==grid.categories[0]) rows=rows.filter(row=>read(row.item,p.category)===group.key);
            if (selection!==undefined) {
              offset=0;
              velocity=0;
              press=undefined;
              hover=undefined;
              if (drag) write([set(p.modeOwner,p.mode,0)]);
              drag=undefined;
            }
            selection=group.value;
          }
          const ids = rows.map(row=>row.item);
          const publish = p.source.map(id=>set(id,p.list,ids));
          if (grid?.counter) publish.push(set(grid.counter,'label',String(ids.length)));
          write(publish);
        }
        const activeOwner=p.gridOwner ?? p.source[0]!;
        const active = read(activeOwner,p.list);
        if (!Array.isArray(active)) invalid('expected a list of model references');
        const indices = new Map(active.map((id,index)=>[id,index]));
        const limit=grid ? Math.max(0,Math.ceil(active.length/grid.columns)*grid.pitch-grid.height) : 0;
        if (p.scrollInput) {
          const value=read(activeOwner,p.scrollInput.property);
          if (typeof value!=='number' || !Number.isFinite(value)) invalid('expected numeric scroll input');
          if (value!==percentInput) {
            percentInput=value;
            if (!press) {
              percentIntent=Math.min(1,Math.max(0,Math.fround(value*p.scrollInput.scale)));
              velocity=0;
            }
          }
          if (percentIntent!==undefined) offset=-limit*percentIntent;
        }
        if (grid && !press && active.length < gridRows.length && offset < -limit) offset = -limit;
        if (!press && velocity) {
          ({offset,velocity}=coast(offset,velocity,dt,limit,8));
          hover=undefined;
        }
        const gridPosition = (row:Row): Point => {
          const index=indices.get(row.item);
          if (!grid || index===undefined) return [row.position[0],Math.fround(row.position[1]+offset)];
          return [grid.origin[0]+(index%grid.columns)*grid.pitch,
            Math.fround(grid.origin[1]+Math.floor(index/grid.columns)*grid.pitch+offset)];
        };
        const home = (row:Row) => {
          const cells=slots.filter(s=>occupant(s)===row.item);
          if (!cells.length) return gridPosition(row);
          return ([0,1] as const).map(axis=>(Math.min(...cells.map(s=>s.position[axis]))+
            Math.max(...cells.map(s=>s.position[axis]+s.size[axis]))-row.size[axis])/2);
        };
        if (drag && !indices.has(drag.row.item) && !slots.some(s=>occupant(s)===drag?.row.item)) {
          write([set(drag.row.owner,p.dragPresenter?'outsidePosition':'position',home(drag.row)),set(p.modeOwner,p.mode,0)]);
          drag = undefined;
        }
        let dragFinished=false;
        for (const event of this.events) {
          const point = event.point;
          if (event.kind==='blur' || event.kind==='pointer-cancel') hover=undefined;
          if (grid && !drag && !press && event.kind==='wheel' && point && this.contains(p.scrollTarget,point)) {
            percentIntent=undefined;
            velocity=0;
            offset=Math.max(-limit,Math.min(0,offset-(event.value as Point)[1]));
            hover=undefined;
            continue;
          }
          if (press) {
            if (event.kind !== 'blur' && event.pointerId !== press.pointer) continue;
            if (event.kind === 'pointer-move' && point) {
              const desired=press.offset+point[1]-press.start;
              const bounded=Math.max(-limit,Math.min(0,desired));
              const delta=desired-bounded;
              // Rive computes the rubber-band displacement and world transform in float32.
              offset = bounded+Math.sign(delta)*Math.fround(Math.abs(delta)**Math.fround(p.elasticFactor));
              velocity=delta===0 && dt>0 ? (offset-this.offset)/dt : 0;
            }
            if (event.kind==='pointer-up') offset=Math.max(-limit,Math.min(0,offset));
            // ItemGrid preserves the last rubber-band displacement on capture loss.
            if (event.kind==='pointer-cancel'||event.kind==='blur') velocity=0;
            if (['pointer-up','pointer-cancel','blur'].includes(event.kind)) press = undefined;
            continue;
          }
          if (!drag) {
            if (!point || reset || (event.kind!=='pointer-down' && event.kind!=='pointer-move')) continue;
            const row = this.updates >= p.batches && !changed && p.items.find(r=>
              this.contains(r.outsideTarget && read(r.owner,'outside') ? r.outsideTarget : r.target,point));
            if (event.kind==='pointer-move') {
              hover = grid && row ? {row,point,elapsed:hover?.row===row?hover.elapsed:0} : undefined;
              continue;
            }
            if ((event.button??0)!==0) continue;
            // A down can be the first event inside a list item. Rive performs
            // the nested hit test on down as well as on move.
            hover=grid && row ? {row,point,elapsed:hover?.row===row?hover.elapsed:0} : undefined;
            if (row) {
              velocity=0;
              drag = {row,pointer:event.pointerId!,start:point,moving:false};
            } else if (this.contains(p.scrollTarget,point)) {
              percentIntent=undefined;
              velocity=0;
              press = {pointer:event.pointerId!,start:point[1],offset};
            }
            continue;
          }
          if (event.kind !== 'blur' && event.pointerId !== drag.pointer) continue;
          const {row,start} = drag;
          if (point && event.kind === 'pointer-move') {
            if (hover && !this.contains(hover.row.target,point)) hover=undefined;
            if (!drag.moving && Math.hypot(point[0]-start[0],point[1]-start[1])<4) continue;
            drag = {...drag,point,moving:true};
            write([set(p.modeOwner,p.mode,1),set(row.owner,p.dragPresenter?'outsidePosition':'position',[point[0]-row.size[0]/2,point[1]-row.size[1]/2])]);
          }
          if (!['pointer-up','pointer-cancel','blur'].includes(event.kind)) continue;
          dragFinished ||= drag.moving;
          if (event.kind === 'pointer-up' && point && drag.moving) {
            const destination=slots.find(slot=>this.contains(slot.target,point));
            const plan=destination && planDrop(p,row,destination,occupant,read);
            if (plan) {
              const commands=[set(row.item,p.disabled,true)];
              for (const [cell,value] of plan.edits) commands.push(set(cell.item,p.contents,value?[value.item]:[]));
              if (plan.other) commands.push(set(plan.other.item,p.disabled,plan.swapped));
              write(commands);
              if (plan.other) write([set(plan.other.owner,p.dragPresenter?'outsidePosition':'position',home(plan.other))]);
            }
          }
          write([set(row.owner,p.dragPresenter?'outsidePosition':'position',home(row)),set(p.modeOwner,p.mode,0)]);
          drag = undefined;
        }
        const occupied = new Set(slots.map(occupant));
        const commands: ProductionDataCommand[] = [];
        if (p.dragPresenter) {
          const sync = (presenter:Presenter, item:string|undefined, point?:Point) => {
            const owner=presenter.owner;
            const previous=presented.get(owner);
            const update=(key:string,value:ProductionDataCommandValue) => {
              if (read(owner,key)!==value) commands.push(set(owner,key,value));
            };
            update('visible',item!==undefined);
            if (!item) {
              presented.delete(owner);
              return;
            }
            const elapsed=previous?.item===item ? previous.elapsed+dt : 0;
            presented.set(owner,{item,elapsed});
            const large=!!(presenter.sized && p.footprint && read(item,p.footprint.property)===p.footprint.large);
            let presentation=Number(large)+2*Number(elapsed<presenter.loadingSeconds);
            if (point) {
              const old=read(owner,'position');
              if (!pair(old) || old[0]!==point[0] || old[1]!==point[1]) commands.push(set(owner,'position',point));
            }
            if (presenter===p.dragPresenter) update('itemDisabled',read(item,p.disabled)===true);
            if (p.glyph) {
              const model=read(item,p.glyph.model);
              const glyph=typeof model==='string' ? read(model,p.glyph.ordinal) : undefined;
              if (typeof glyph==='number' && p.glyph.values.includes(glyph)) update('glyph',glyph);
              if (presenter.amountOrdinal!==undefined) {
                const show=glyph===presenter.amountOrdinal;
                if (presenter.amountLayout && show) presentation+=4;
                update('showAmount',show);
              }
            }
            update('presentation',presentation);
            if (p.itemReference) update(p.itemReference,item);
            else {
              const amount=read(item,'numAmmo');
              if (typeof amount==='number') update('amountText',presenter.doubleAmount ? amount+'/'+amount : String(amount));
            }
          };
          const moving=drag?.moving && drag.point ? drag : undefined;
          const position=moving && read(moving.row.owner,'outsidePosition');
          sync(p.dragPresenter,moving?.row.item,pair(position)?position:undefined);
          if (moving || dragFinished || this.drag?.moving || reset) {
            const category=moving && read(moving.row.item,p.category);
            for (const group of p.collections) {
              const rejected=typeof category==='string' && !group.accept.includes(category);
              for (const slot of group.rows) {
                if (read(slot.item,'isWarning')!==rejected) commands.push(set(slot.item,'isWarning',rejected));
                const over=!!moving?.point && this.contains(slot.target,moving.point);
                if (read(slot.item,'isHover')!==over) commands.push(set(slot.item,'isHover',over));
              }
            }
          }
          const mounted=new Set<string>();
          for (const slot of slots) if (slot.presenter) {
            const item=occupant(slot);
            // A large item can occupy four slots but owns one mounted artboard.
            const mount=typeof item==='string' && !mounted.has(item) && item!==moving?.row.item;
            sync(slot.presenter,mount?item:undefined);
            if (mount) mounted.add(item);
          }
        }
        for (const group of p.collections) if (group.countOwner && group.countProperty) {
          const count=group.rows.reduce((sum,row)=>sum+(occupant(row) ? 1 : 0),0);
          if (read(group.countOwner,group.countProperty)!==count)
            commands.push(set(group.countOwner,group.countProperty,count));
        }
        for (const slot of slots) if (slot.empty) {
          const empty = !occupant(slot);
          if (read(slot.empty,'visible')!==empty || reset) {
            commands.push(set(slot.empty,'visible',empty));
            if (slot.emptyProperty) commands.push(set(slot.item,slot.emptyProperty,empty));
          }
        }
        const reordered=gridRows.length!==active.length || active.some((id,i)=>id!==gridRows[i]);
        if (reordered) gridRows=active.slice();
        const layout = changed || offset!==this.offset || reset || reordered;
        for (const row of p.items) {
          const equipped=occupied.has(row.item), inGrid=indices.has(row.item);
          const [x,y]=gridPosition(row);
          const top=grid?.clipTop ?? grid?.origin[1] ?? 0;
          const outside=equipped || drag?.row===row;
          const visible = outside || (inGrid && (!grid || (y+row.size[1]>top && y<top+grid.height)));
          if (p.glyph) {
            const model=read(row.item,p.glyph.model);
            const ordinal=typeof model==='string' ? read(model,p.glyph.ordinal) : undefined;
            if (p.glyph.amountOrdinal!==undefined) {
              const show=ordinal===p.glyph.amountOrdinal;
              if (read(row.owner,'showAmount')!==show) commands.push(set(row.owner,'showAmount',show));
              const amount=read(row.item,'numAmmo');
              if (!p.itemReference && show && typeof amount==='number' && read(row.owner,'amountText')!==String(amount))
                commands.push(set(row.owner,'amountText',String(amount)));
            }
            // Any State leaves the previous pose active when no ordinal matches.
            if (typeof ordinal==='number' && p.glyph.values.includes(ordinal) && read(row.owner,p.glyph.target)!==ordinal)
              commands.push(set(row.owner,p.glyph.target,ordinal));
          }
          if (p.grid?.rankProperty && inGrid && read(row.owner,p.grid.rankProperty)!==indices.get(row.item))
            commands.push(set(row.owner,p.grid.rankProperty,indices.get(row.item)!));
          if (row.outsideTarget) {
            if (read(row.owner,'outside')!==outside) commands.push(set(row.owner,'outside',outside));
            const showGrid=p.dragPresenter ? inGrid && (!grid || (y+row.size[1]>top && y<top+grid.height)) : visible && !outside;
            if (read(row.owner,'inGrid')!==showGrid) commands.push(set(row.owner,'inGrid',showGrid));
          }
          if (read(row.owner,'visible')!==visible) commands.push(set(row.owner,'visible',visible));
          if (!visible && hover?.row===row) hover=undefined;
          if (layout && (inGrid || reset)) {
            if (grid && read(row.item,grid.positionX)!==x) commands.push(set(row.item,grid.positionX,x));
            if (read(row.item,p.positionY)!==y) commands.push(set(row.item,p.positionY,y));
            if (p.dragPresenter || (row!==drag?.row && !equipped)) commands.push(set(row.owner,'position',[x,y]));
          }
        }
        if (grid) {
          if (grid.outline) {
            if (!!hover!==read(grid.outline,'visible')) commands.push(set(grid.outline,'visible',!!hover));
            if (hover && (this.hover?.row!==hover.row || layout))
              commands.push(set(grid.outline,'position',home(hover.row)));
          }
          if (this.hover && this.hover.row!==hover?.row) commands.push(set(this.hover.row.item,grid.hover,false));
          if (hover) {
            if (this.hover?.row!==hover.row) commands.push(set(hover.row.item,grid.hover,true));
            hover={...hover,elapsed:hover.elapsed+context.request.deltaSeconds};
          }
          const category=hover && read(hover.row.item,p.category);
          for (const entry of grid.categories) {
            const selected = rowValue(entry)===filter;
            if (entry.highlight && selected!==read(entry.highlight,'visible'))
              commands.push(set(entry.highlight,'visible',selected));
            if (!entry.details) continue;
            const show=!!hover && hover.elapsed>=grid.delay && category===entry.key;
            if (p.detailOpenTime!==undefined) {
              const expanded=!!hover && show && hover.elapsed-grid.delay>=p.detailOpenTime;
              if (expanded!==read(entry.details,'expanded')) commands.push(set(entry.details,'expanded',expanded));
            }
            if (show && hover && p.itemReference && read(entry.details,p.itemReference)!==hover.row.item)
              commands.push(set(entry.details,p.itemReference,hover.row.item));
            if (show && hover && p.glyph) {
              const model=read(hover.row.item,p.glyph.model);
              const ordinal=typeof model==='string' ? read(model,p.glyph.ordinal) : undefined;
              if (typeof ordinal==='number' && p.glyph.values.includes(ordinal) && read(entry.details,p.glyph.target)!==ordinal)
                commands.push(set(entry.details,p.glyph.target,ordinal));
            }
            if (grid.revealSeconds) {
              const t=show && hover ? Math.min(1,(hover.elapsed-grid.delay)/grid.revealSeconds) : 0;
              const alpha=t*t*(3-2*t);
              if (alpha!==read(entry.details,'reveal')) commands.push(set(entry.details,'reveal',alpha));
            }
            if (show!==read(entry.details,'visible')) commands.push(set(entry.details,'visible',show));
            if (show && hover && (hover.point!==this.hover?.point || !read(entry.details,'visible')))
              commands.push(set(entry.details,'position',[hover.point[0]+30,hover.point[1]]));
          }
        }
        if (commands.length) write(commands);
      }
      return {commit:()=>{
        this.scrollStates=stagedScroll;
        this.drag=drag;this.updates=updates;this.offset=offset;this.scrollPress=press;this.velocity=velocity;
        this.percentInput=percentInput;this.percentIntent=percentIntent;
        this.presented=presented;
        this.gridRows=gridRows;this.hover=hover;this.selection=selection;this.menuPress=menuPress;
      },rollback(){}};
    }};
  }
}
type ProductionDataCommandValue = string | number | boolean | readonly string[] | readonly number[];
