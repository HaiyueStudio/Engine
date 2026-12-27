import type {ParsedAnimation} from '@haiyue/animation-spec';
import {isFlowDimension} from './CoreFlowLayout.js';
import {PowerCurvePlan} from './PowerCurvePlan.js';
import type {RuntimeChannel, RuntimeValue, StateMachinePose, RuntimeDocument} from '../../hya-state-machine/v2/runtime-types.js';
import {validateProductionCoreChannels} from './ProductionCoreStateVisualRuntime.js';
import {ProductionFrameError} from './FrameTransaction.js';

export interface CoreDataLink {readonly data: string; readonly binding: string; readonly target: string; readonly path: readonly string[];}
interface CoreTarget {readonly id: string; readonly part: string; readonly kind: string; readonly address: readonly string[];}
interface CoreStateSource {readonly id: string; readonly dependencies: readonly string[]; readonly document: RuntimeDocument;}
function fail(path: string, message: string): never {throw new ProductionFrameError('E_HYA_RUNTIME_BINDING', path, message);}

/** Compiles aliases once; original data converters and state mixer remain the only value evaluators. */
export class ProductionCoreBindingPlan {
  readonly curves:PowerCurvePlan;
  readonly channels: readonly RuntimeChannel[];
  private readonly axes=new Map<string,{channel:RuntimeChannel;base:readonly number[];links:Map<number,CoreDataLink>}>();
  private readonly data: readonly {link: CoreDataLink; channel: RuntimeChannel; byteOpacity:boolean}[];
  private readonly lists: {link:CoreDataLink; positional:boolean; capacity?:number; flow?: ListFlow; slots: {id:string; template?:string; position:RuntimeChannel; rank?:RuntimeChannel; opacity:RuntimeChannel; base:readonly number[]; alpha:number}[]}[] = [];
  private readonly variants: {link:CoreDataLink; branches:{value:number;channel:RuntimeChannel}[]}[] = [];
  readonly variantHosts = new Map<string,{link:CoreDataLink; value:number}>();
  private readonly states = new Map<string, ReadonlyMap<string, RuntimeChannel>>();
  private readonly seekBranches: {channel:RuntimeChannel; selected:boolean;initial:boolean}[]=[];
  private readonly timedBranches = new Set<string>();
  private readonly verticalMotion: {horizontal:RuntimeChannel;vertical:RuntimeChannel}[]=[];
  private readonly fits: {position:RuntimeChannel; scale:RuntimeChannel; dimensions:readonly number[]}[]=[];
  constructor(readonly part: string, animation: ParsedAnimation, targets: readonly CoreTarget[], links: readonly CoreDataLink[], sources: readonly CoreStateSource[]) {
    const aliases = new Map(targets.filter(target => target.part === part && target.kind === 'animation-node').map(target => [target.id, target.address[0]!]));
    const nodesById = new Map(animation.nodes.map(node=>[node.id,node]));
    const library = animation.nodes.find(node=>Array.isArray(node.extensions?.collectionTemplates))?.extensions?.collectionTemplates;
    const properties = new Map<string, RuntimeChannel>();
    const canonical = (target: string, path: string, source: string, state = false): RuntimeChannel => {
      const node = nodesById.get(target);
      if (!node) fail(source, 'core node is absent');
      const id = JSON.stringify([part, target, path]); let channel = properties.get(id);
      if (!channel) {
        const index = state ? /^components\.(0|[1-9]\d*)\.vector\.morph$/.exec(path)?.[1] : undefined;
        const component = index === undefined ? undefined : node.components?.[Number(index)];
        const coordinates = component?.type === 'org.haiyue.vector-shape@1' ? component.values : undefined;
        const width = Array.isArray(coordinates) || coordinates instanceof Float32Array ? coordinates.length : 0;
        if (index !== undefined && !width) fail(source,'morph needs a vector shape');
        const schema = width
          ? {family:'paint-path',valueKind:'vector',valueSize:width,policy:'override'} as const
          : shape(path, source);
        channel = Object.freeze({id, target, path, ...schema});
        properties.set(id, channel);
      }
      return channel;
    };
    const variantLink=(l:CoreDataLink)=>l.path.length===1 && l.path[0]==='variant' ||
      l.path.length===3 && l.path[0]==='template' && l.path[2]==='variant';
    const gridLink=(link:CoreDataLink) => {
      if(link.path.length!==2 || link.path[0]!=='grid') return false;
      const grid=nodesById.get(aliases.get(link.target)!)?.extensions?.gridDrawingV1 as import('./GridDrawing.js').GridDrawing|undefined;
      const key=link.path[1];
      return !!grid && (key==='rows'||key==='columns'||key==='padding'||key==='spacing') && grid.inputs[key]?.binding===link.binding;
    };
    this.curves=new PowerCurvePlan(animation,links.filter(link=>aliases.has(link.target) && link.path[0]==='powerCurve'),aliases,canonical);
    const ordinary = links.filter(link => aliases.has(link.target) && link.path[0]!=='powerCurve' && !variantLink(link) && !gridLink(link) && !(link.path.length===1 && (link.path[0]==='items'||link.path[0]==='itemCount')));
    for (const link of links.filter(l=>aliases.has(l.target) && variantLink(l))) {
      let host=nodesById.get(aliases.get(link.target)!);
      if (link.path.length===3) {
        const index=host?.extensions?.collectionTemplate;
        const template=typeof index==='number' && Array.isArray(library) ? library[index] : undefined;
        if (!Array.isArray(template) || !template.some(n=>n.id===link.path[1])) fail(link.binding,'unknown template variant host');
        host=nodesById.get(host!.id+'::'+link.path[1]);
      }
      const raw=host?.extensions?.collectionVariants;
      if (!host || !Array.isArray(raw) || !raw.length || raw.length>256) fail(link.binding,'missing collection variants');
      const branches=raw.map(entry=>{
        if (!entry || !Number.isSafeInteger(entry.value) || typeof entry.node!=='string') return fail(link.binding,'invalid variant');
        return {value:entry.value as number,channel:canonical(host.id+'::'+entry.node,'visibility',link.binding)};
      });
      if (new Set(branches.map(b=>b.value)).size!==branches.length || new Set(branches.map(b=>b.channel.id)).size!==branches.length)
        fail(link.binding,'ambiguous collection variant');
      this.variants.push({link,branches});
      for(const {channel,value} of branches) this.variantHosts.set(channel.target,{link,value});
    }
    for (const link of links.filter(link=>aliases.has(link.target) && link.path.length===1 && (link.path[0]==='items'||link.path[0]==='itemCount'))) {
      const host=nodesById.get(aliases.get(link.target)!);
      const descriptors=host?.extensions?.listSlots;
      if (!Array.isArray(descriptors)) fail(link.binding,'list binding requires authored slots');
      const seen=new Set<string>(), seenNodes=new Set<string>();
      const slots=descriptors.map(slot=>{
        const node=nodesById.get(slot?.node);
        if (!node || node.parent!==host?.id || typeof slot?.item!=='string' || seen.has(slot.item) || seenNodes.has(node.id))
          return fail(link.binding,'invalid list slot identity or parent');
        if (slot.alpha !== undefined && (typeof slot.alpha !== 'number' || !Number.isFinite(slot.alpha) || slot.alpha < 0 || slot.alpha > 1))
          return fail(link.binding,'invalid list slot opacity');
        seen.add(slot.item); seenNodes.add(node.id);
        return {id:slot.item,...(typeof slot.template==='string' && {template:slot.template}),...(host?.extensions?.positionalList!==true && {rank:canonical(node.id,'collection.rank',link.binding)}),position:canonical(node.id,'transform.position',link.binding),opacity:canonical(node.id,'opacity',link.binding),
          base:node.transform?.position??[0,0],alpha:slot.alpha??node.transform?.opacity??1};
      });
      const flow = host?.extensions?.listFlow;
      if (flow !== undefined) validateFlow(flow, slots.length, link.binding);
      const capacity=host?.extensions?.listCapacity;
      if(capacity!==undefined && (typeof capacity!=='number'||!Number.isSafeInteger(capacity)||capacity<1||capacity>slots.length)) fail(link.binding,'invalid mixed list capacity');
      this.lists.push({link,slots,positional:host?.extensions?.positionalList === true,...(typeof capacity==='number' && {capacity}),...(flow === undefined ? {} : {flow})});
    }
    const scalarAxes=ordinary.filter(link=>{
      const [group,property,component]=link.path;
      if(group!=='transform' || link.path.length!==3 || (property!=='position' && property!=='scale') ||
          (component!=='0' && component!=='1')) return true;
      const id=aliases.get(link.target)!, node=nodesById.get(id);
      const channel=canonical(id,'transform.'+property,link.binding);
      const axes=this.axes.get(channel.id)??{channel,base:node?.transform?.[property]??(property==='scale'?[1,1]:[0,0]),links:new Map<number,CoreDataLink>()};
      if(axes.links.has(+component)) fail(link.binding,'duplicate transform component');
      axes.links.set(+component,link);
      this.axes.set(channel.id,axes);
      return false;
    });
    this.data = Object.freeze(scalarAxes.map(link => {
      // Data paths are explicit segments. A dotted component/opaque target cannot smuggle a member path.
      const nested = link.path[0] === 'template';
      const segments = nested ? link.path.slice(2) : link.path;
      const path = segments.join('.');
      if (link.path.some(segment => !segment || segment.includes('.'))) fail(link.binding, 'core binding requires explicit path segments');
      let id = aliases.get(link.target)!;
      if (nested) {
        const host = nodesById.get(id);
        const index = host?.extensions?.collectionTemplate;
        const template = typeof index === 'number' && Array.isArray(library) ? library[index] : undefined;
        if (!Array.isArray(template) || !template.some(node => node.id === link.path[1]) ||
            (!['visibility','components.0.text.value'].includes(path) &&
             !/^components\.0\.text\.run\.(0|[1-9]\d*)\.value$/.test(path))) fail(link.binding,'unknown template binding target');
        id += '::' + link.path[1];
      }
      const byteOpacity = path === 'opacity' && nodesById.get(id)?.extensions?.rgba8PaintOpacity === true;
      return Object.freeze({link, channel: canonical(id,path,link.binding), byteOpacity});
    }));
    const dataProperties = new Set(this.curves.tracks.map(t=>t.channel.id));
    for(const id of this.axes.keys()) {
      if(dataProperties.has(id)) fail(id,'transform already driven by a curve');
      dataProperties.add(id);
    }
    for (const {link, channel} of this.data) {if (dataProperties.has(channel.id)) fail(link.binding, 'independent data bindings overlap one core property'); dataProperties.add(channel.id);}
    for (const source of sources) {
      const map = new Map<string, RuntimeChannel>();
      for (const channel of source.document.channels) {
        if (channel.valueKind === 'callback') continue; // The original effect owner handles callbacks; they are not visual properties.
        const target = aliases.get(channel.target); if (target === undefined) continue;
        if (!source.dependencies.includes(part)) fail(channel.id, 'state core target needs its explicit part dependency');
        const result = canonical(target, channel.path, channel.id, true);
        if (channel.family !== result.family || channel.valueKind !== result.valueKind || (channel.valueSize ?? 1) !== (result.valueSize ?? 1)
          || ![result.policy, ...(result.policy === 'override' ? ['additive'] : [])].includes(channel.policy)) fail(channel.id, 'state channel schema does not match its core target');
        // Validate original authored defaults before canonicalization drops them.
        if (result.path.endsWith('.vector.morph') && channel.defaultValue != null)
          value(channel.defaultValue instanceof Float32Array ? [...channel.defaultValue] : channel.defaultValue, result);
        validateProductionCoreChannels(animation, [{...channel, target}], nodesById); map.set(channel.id, result);
      }
      if (map.size) this.states.set(source.id, map);
    }
    for (const node of animation.nodes) {
      const owner=node.extensions?.verticalMotionFor;
      if (owner!==undefined) {
        if (typeof owner!=='string' || node.id!==owner+'-motion-y' || !nodesById.has(owner) ||
            nodesById.get(owner)?.parent!==node.parent || node.components?.length) fail(node.id,'invalid vertical motion driver');
        for(const path of ['transform.position','transform.scale']) {
          const vertical=properties.get(JSON.stringify([part,node.id,path]));
          if (!vertical) continue;
          const horizontal=properties.get(JSON.stringify([part,owner,path]));
          if(!horizontal) fail(node.id,'vertical motion needs matching horizontal channel');
          this.verticalMotion.push({horizontal,vertical});
        }
      }
      const fit = node.extensions?.paddingFit;
      if (fit !== undefined) {
        if (!Array.isArray(fit) || fit.length !== 8 || !fit.every((v,i) => Number.isFinite(v) &&
            (i < 4 ? v > 0 : v >= 0 && v <= 1))) fail(node.id,'invalid contained layout dimensions');
        const position = canonical(node.id,'transform.position',node.id);
        const count = properties.size;
        const scale = canonical(node.id,'transform.scale',node.id);
        if (properties.size === count || dataProperties.has(position.id)) fail(node.id,'layout transform already has an owner');
        this.fits.push({position, scale, dimensions:fit});
      }
      const selected=node.extensions?.visibleOnAnimationSeek;
      if (selected===undefined) continue;
      if (typeof selected!=='boolean') fail(node.id,'expected a boolean seek visibility');
      const channel=canonical(node.id,'visibility',node.id);
      if (dataProperties.has(channel.id)) fail(node.id,'seek visibility already has a data owner');
      const initial=node.extensions?.visibleOnEntry ?? !selected;
      if(typeof initial!=='boolean')fail(node.id,'expected a boolean entry visibility');
      this.seekBranches.push({channel,selected,initial});
      if (node.extensions?.sourceLayerTiming) this.timedBranches.add(channel.id);
    }
    this.channels = Object.freeze([...properties.values()]); validateProductionCoreChannels(animation, this.channels, nodesById);
  }
  get positionalLists() {
    return this.lists.filter(list => list.positional || list.capacity).map(({link,slots,capacity}) =>
      ({data:link.data, binding:link.binding, slots:slots.map(slot=>slot.id),...(capacity && {capacity,
        variants:slots.flatMap(slot=>slot.template?[{slot:slot.id,template:slot.template}]:[])})}));
  }
  timedBranchVisibility(channels: StateMachinePose['channels']): ReadonlyMap<string,boolean> | undefined {
    if (!this.timedBranches.size) return undefined;
    const visibility = new Map<string,boolean>();
    for (const {channel,value} of channels)
      if (this.timedBranches.has(channel.id) && typeof value === 'boolean') visibility.set(channel.target,value);
    return visibility;
  }
  resolve(states: Readonly<Record<string, readonly StateMachinePose[]>>, read: (part: string, binding: string) => unknown, absentSlots?: Set<string>, sampled=false, curves?: ReturnType<PowerCurvePlan['prepare']>): StateMachinePose['channels'] {
    const values = new Map<string, {channel: RuntimeChannel; value: RuntimeValue}>();
    if(curves) for(const entry of curves.entries) values.set(entry.channel.id,entry);
    for (const {channel,selected,initial} of this.seekBranches) {
      values.set(channel.id,{channel,value:sampled?selected:initial});
    }
    for(const {channel,base,links} of this.axes.values()){
      const pair=[...base];
      for(const [index,link] of links){
        const scalar=read(link.data,link.binding);
        if(typeof scalar!=='number' || !Number.isFinite(scalar)) fail(link.binding,'expected finite transform component');
        pair[index]=scalar;
      }
      values.set(channel.id,{channel,value:value(pair,channel)});
    }
    for (const {link, channel, byteOpacity} of this.data) {
      const resolved = value(read(link.data,link.binding),channel);
      values.set(channel.id,{channel,value:byteOpacity && typeof resolved === 'number'
        ? Math.round(Math.max(0,Math.min(1,resolved))*255)/255 : resolved});
    }
    for (const {link,branches} of this.variants) {
      const ordinal=read(link.data,link.binding);
      if (!Number.isSafeInteger(ordinal)) fail(link.binding,'expected an integral variant');
      for (const {value,channel} of branches) values.set(channel.id,{channel,value:value===ordinal});
    }
    for (const {link,slots,flow,positional} of this.lists) {
      let list=read(link.data,link.binding);
      if(link.path[0]==='itemCount') {
        if(typeof list!=='number'||!Number.isFinite(list)) fail(link.binding,'expected finite row count');
        const count=Math.max(0,Math.floor(list));
        if(count>slots.length) fail(link.binding,'row count exceeds available slots');
        list=slots.slice(0,count).map(slot=>slot.id);
      }
      if (!Array.isArray(list) || list.length>slots.length) fail(link.binding,'list exceeds its authored slots');
      const order=new Map(list.map((id,index)=>[id,index]));
      if (order.size!==list.length) fail(link.binding,'duplicate list item identity');
      if (positional) {
        // Keep paint and hit regions in authored position order as data identities move.
        for (const [i,slot] of slots.entries()) {
          if (i >= list.length) absentSlots?.add(slot.position.target);
          values.set(slot.position.id,{channel:slot.position,value:slot.base});
          values.set(slot.opacity.id,{channel:slot.opacity,value:i < list.length ? slot.alpha : 0});
        }
        continue;
      }
      const offsets = flow && listOffsets(flow,slots,order,link.binding);
      let visible=0;
      for (const slot of slots) {
        const index=order.get(slot.id);
        if (slot.rank) values.set(slot.rank.id,{channel:slot.rank,value:index??slots.length});
        if (index!==undefined) visible++;
        else absentSlots?.add(slot.position.target);
        const position = [...(index===undefined || flow ? slot.base : slots[index]!.base)];
        if (flow && offsets && index !== undefined) position[flow.axis] = offsets[index]!;
        values.set(slot.position.id,{channel:slot.position,value:position});
        values.set(slot.opacity.id,{channel:slot.opacity,value:index===undefined?0:slot.alpha});
      }
      if (visible!==order.size) fail(link.binding,'unknown list item identity');
    }
    const selected = new Set<string>();
    for (const [part, channels] of this.states) {
      const poses = states[part]; if (!poses) fail(part, 'upstream state pose is absent');
      for (const pose of poses) for (const entry of pose.channels) {
        const channel = channels.get(entry.channel.id); if (!channel || entry.value === null) continue;
        if (selected.has(channel.id)) fail(channel.id, 'independent active states overlap one core property'); selected.add(channel.id);
        values.set(channel.id, {channel, value: value(entry.value, channel)});
      }
    }
    for(const {horizontal,vertical} of this.verticalMotion) {
      const x=values.get(horizontal.id)?.value, y=values.get(vertical.id)?.value;
      if(y===undefined) continue;
      if(!Array.isArray(x)||!Array.isArray(y)) fail(vertical.id,'missing paired transform');
      values.set(horizontal.id,{channel:horizontal,value:[x[0],y[1]]});
      values.delete(vertical.id);
    }
    for (const {position,scale,dimensions:d} of this.fits) {
      const edges = values.get(position.id)?.value;
      if (!Array.isArray(edges)) continue;
      const w = Math.max(d[0]!,edges[0]), h = Math.max(d[1]!,edges[1]);
      const s = Math.min(w / d[2]!,h / d[3]!);
      const x = (w - d[2]! * s) * d[4]! + (d[0]! - w) * d[6]!;
      const y = (h - d[3]! * s) * d[5]! + (d[1]! - h) * d[7]!;
      values.set(position.id,{channel:position,value:[x,y]});
      values.set(scale.id,{channel:scale,value:[s,s]});
    }
    for (const {channel} of this.seekBranches)
      if (values.get(channel.id)?.value === false) absentSlots?.add(channel.target);
    return Object.freeze([...values.values()].map(entry => Object.freeze(entry)));
  }
}
interface ListFlow {
  readonly axis: 0 | 1;
  readonly gap: number;
  readonly align: 'start' | 'center' | 'end';
  readonly extents: readonly number[];
  readonly initialCount: number;
}

function validateFlow(raw: unknown, size: number, source: string): asserts raw is ListFlow {
  const flow = raw as ListFlow;
  if (!flow || (flow.axis !== 0 && flow.axis !== 1) || !Number.isFinite(flow.gap) || flow.gap < 0 ||
      !['start','center','end'].includes(flow.align) || !Number.isSafeInteger(flow.initialCount) ||
      flow.initialCount < 0 || flow.initialCount > size || !size || !Array.isArray(flow.extents) ||
      flow.extents.length !== size || flow.extents.some(n=>!Number.isFinite(n) || n <= 0))
    fail(source,'invalid list flow geometry');
}

// Start at the resolved, padded origin. Removing a row changes free space for center/end.
function listOffsets(flow: ListFlow, slots: readonly {id:string; base:readonly number[]}[],
  order: ReadonlyMap<unknown,number>, source: string): number[] {
  const sizes = new Array<number>(order.size);
  let initial = Math.max(0,flow.initialCount-1)*flow.gap;
  let current = Math.max(0,order.size-1)*flow.gap;
  for (const [i,slot] of slots.entries()) {
    const index = order.get(slot.id), extent = flow.extents[i]!;
    if (i < flow.initialCount) initial += extent;
    if (index !== undefined) { sizes[index] = extent; current += extent; }
  }
  const factor = flow.align==='center' ? 0.5 : flow.align==='end' ? 1 : 0;
  let cursor = slots[0]!.base[flow.axis]! + (initial-current)*factor;
  for (let i=0;i<sizes.length;i++) {
    if (!Number.isFinite(cursor) || sizes[i]===undefined) fail(source,'invalid list position or item identity');
    const next = cursor + sizes[i]! + flow.gap;
    sizes[i] = cursor;
    cursor = next;
  }
  return sizes;
}

function shape(path: string, source: string): Pick<RuntimeChannel, 'family' | 'valueKind' | 'valueSize' | 'policy'> {
  if (path === 'transform.position' || path === 'transform.scale') return {family: 'transform', valueKind: 'vector', valueSize: 2, policy: 'override'};
  if (path === 'transform.rotation') return {family: 'transform', valueKind: 'number', policy: 'override'};
  if (isFlowDimension(path)) return {family:'text-layout',valueKind:'number',policy:'override'};
  if (path === 'opacity') return {family: 'paint-path', valueKind: 'number', policy: 'override'};
  if (path === 'drawRules.target') return {family:'visibility-order',valueKind:'unsigned',policy:'discrete'};
  if (path === 'collection.rank') return {family:'visibility-order',valueKind:'number',policy:'override'};
  if (path === 'visibility') return {family: 'visibility-order', valueKind: 'boolean', policy: 'discrete'};
  const match = /^components\.(0|[1-9]\d*)\.(paint\.(?:(?:fill|stroke)\.gradient\.(?:(?:start|end)\.[01]|stop\.(?:0|[1-9]\d*)\.(?:color|offset))|fill\.color|stroke\.color|stroke\.(?:width|trim\.(?:start|end|offset)|dashOffset|dash\.(?:[0-9]|[12][0-9]|3[01]))|opacity)|text\.(?:value|fontSize|tracking|color|opacity|paragraphSpacing|run\.(?:0|[1-9]\d*)\.(?:fontSize|lineHeight|tracking|color|value)))$/u.exec(path);
  if (!match) fail(source, 'core composition target path is not admitted by this binding adapter');
  const property = match[2]!, text = property.startsWith('text.'), string = property.endsWith('.value'), color = property.endsWith('.color');
  return {family: text ? 'text-layout' : 'paint-path', valueKind: string ? 'string' : color ? 'color' : 'number', policy: string ? 'discrete' : 'override', ...(color ? {valueSize: 4} : {})};
}
function value(input: unknown, channel: RuntimeChannel): RuntimeValue {
  if (channel.valueKind === 'boolean' ? typeof input === 'boolean' : channel.valueKind === 'string' ? typeof input === 'string'
    : channel.valueSize ? Array.isArray(input) && input.length === channel.valueSize && input.every(value => typeof value === 'number' && Number.isFinite(value)) : typeof input === 'number' && Number.isFinite(input)) return input as RuntimeValue;
  return fail(channel.id, 'core binding value does not match its compiled kind or numeric width');
}
