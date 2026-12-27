import type {ParsedAnimation} from '@haiyue/animation-spec';
import type {AnimationVisual2D} from '../AnimationVisual2D.js';
import type {RuntimeChannel} from '../../hya-state-machine/v2/runtime-types.js';

interface DrawStack {
  draws: {id:string; rule:string}[];
  targets: {id:number; anchor:string; before:boolean}[];
  rules: {id:string; initial:number}[];
}
function isStack(value:unknown): value is DrawStack {
  if (!value || typeof value !== 'object') return false;
  const v=value as Partial<DrawStack>;
  return Array.isArray(v.draws) && v.draws.every(d=>d && typeof d.id==='string' && typeof d.rule==='string') &&
    Array.isArray(v.targets) && v.targets.every(t=>t && Number.isSafeInteger(t.id) && typeof t.anchor==='string' && typeof t.before==='boolean') &&
    Array.isArray(v.rules) && v.rules.every(r=>r && typeof r.id==='string' && Number.isSafeInteger(r.initial));
}
interface LiveStack {depth:number; stack:DrawStack; members:Map<string,string>; selection?:number[]; ranks?:ReadonlyMap<string,number>}
function drawRanks(stack:DrawStack, values:ReadonlyMap<string,number>) {
  const rules = new Map(stack.rules.map(r=>[r.id,values.get(r.id) ?? r.initial]));
  const batches = new Map(stack.targets.map(t=>[t.id,[] as string[]]));
  const result:string[]=[];
  for (const draw of stack.draws) (batches.get(rules.get(draw.rule)!) ?? result).push(draw.id);
  for (const target of stack.targets) {
    const group=batches.get(target.id)!;
    if (!group.length) continue;
    const index=result.indexOf(target.anchor);
    if (index<0) throw Error('Unresolved draw rule anchor');
    result.splice(index+(target.before?0:1),0,...group);
  }
  return new Map(result.map((id,index)=>[id,index]));
}

/** Only permute paint slots belonging to the same collection. Masks and unrelated siblings keep their slots. */
export class CoreCollectionPaintOrder {
  private readonly groups: Map<string,string>[] = [];
  private readonly stacks: LiveStack[]=[];
  constructor(animation: ParsedAnimation, channels: readonly RuntimeChannel[]) {
    const roots = new Set(channels.filter(c=>c.path==='collection.rank').map(c=>c.target));
    const ruleIds = new Set(channels.filter(c=>c.path==='drawRules.target').map(c=>c.target));
    if (!roots.size && !ruleIds.size) return;
    const nodes = new Map(animation.nodes.map(n=>[n.id,n]));
    const byBoard = new Map<string,{stack:DrawStack; ids:Set<string>; members:Map<string,string>}>();
    for (const node of animation.nodes) {
      const stack=node.extensions?.riveDrawOrder;
      if (isStack(stack) && stack.rules.some(r=>ruleIds.has(r.id)))
        byBoard.set(node.id,{stack,ids:new Set(stack.draws.map(d=>d.id)),members:new Map()});
    }
    const groups = new Map<string,{depth:number;members:Map<string,string>}>();
    for (const node of animation.nodes) {
      let current: typeof node | undefined=node;
      const chain: (typeof node)[]=[];
      while (current) {
        chain.push(current);
        current=current.parent ? nodes.get(current.parent) : undefined;
      }
      for (const [index,ancestor] of chain.entries()) {
        const board=byBoard.get(ancestor.id);
        if (board) {
          const draw=chain.slice(0,index).find(n=>board.ids.has(n.id));
          if (draw) board.members.set(node.id,draw.id);
          if (node===ancestor) this.stacks.push({depth:chain.length,stack:board.stack,members:board.members});
        }
        if (!roots.has(ancestor.id)) continue;
        const name=String(ancestor.extensions?.collectionPaintGroup??ancestor.parent??'');
        let group=groups.get(name);
        if (!group) groups.set(name,group={depth:chain.length-index,members:new Map()});
        group.members.set(node.id,ancestor.id);
      }
    }
    this.stacks.sort((a,b)=>b.depth-a.depth);
    this.groups=[...groups.values()].sort((a,b)=>b.depth-a.depth).map(g=>g.members);
  }
  apply(visuals: AnimationVisual2D[], ranks: ReadonlyMap<string,number>, targets: ReadonlyMap<string,number> = new Map()): void {
    const reorder=(group:Map<string,string>,order:ReadonlyMap<string,number>)=>{
      const entries=visuals.filter(v=>!v.sourceOnly && group.has(v.nodeId)).sort((a,b)=>a.order-b.order);
      const slots=entries.map(v=>v.order);
      const rank=(v:AnimationVisual2D)=>order.get(group.get(v.nodeId)!)??Infinity;
      entries.sort((a,b)=>rank(a)-rank(b));
      entries.forEach((v,i)=>{v.order=slots[i]!;});
    };
    for (const group of this.groups) reorder(group,ranks);
    for (const live of this.stacks) {
      const values=live.stack.rules.map(r=>targets.get(r.id)??r.initial);
      if (!live.ranks || !live.selection?.every((v,i)=>v===values[i])) {
        live.ranks=drawRanks(live.stack,targets);
        live.selection=values;
      }
      reorder(live.members,live.ranks);
    }
  }
}
