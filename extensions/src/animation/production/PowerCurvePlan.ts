import type {ParsedAnimation} from '@haiyue/animation-spec';
import type {RuntimeChannel, RuntimeValue} from '../../hya-state-machine/v2/runtime-types.js';
import type {CoreDataLink} from './CoreBindingPlan.js';
import type {ProductionDataOwner} from './DataOwner.js';
import {ProductionFrameError} from './FrameTransaction.js';

interface Expression {
  power?: number;
  duration?: number;
  range?: readonly number[];
  resize?: true;
  component?: string;
  binding?: string;
  parameter?: string;
  axis?: 0 | 1;
}
interface Track {
  source: CoreDataLink;
  channel: RuntimeChannel;
  expression: Expression;
  position: readonly number[];
}
interface Sample {
  instance: string;
  power: number;
  timed: number;
  target: number;
  start: number;
  current: number;
  elapsed: number;
  pending: boolean;
}
function invalid(path:string):never {
  throw new ProductionFrameError('E_HYA_RUNTIME_BINDING',path,'invalid power interpolation or input');
}
function numeric(value:unknown,path:string) {
  return typeof value==='number' && Number.isFinite(value) ? value : invalid(path);
}

// Inputs are captured at bind time. State belongs to one projected property
// in one composition, never to a shared asset or to a global converter id.
export class PowerCurvePlan {
  readonly tracks:Track[]=[];
  private samples:Sample[]=[];
  constructor(animation:ParsedAnimation, links:CoreDataLink[], aliases:Map<string,string>,
    channel:(target:string,path:string,source:string)=>RuntimeChannel) {
    const inputs=new Map<string, Map<string,CoreDataLink>>();
    for(const link of links) {
      const id=aliases.get(link.target)!;
      const group=inputs.get(id)??new Map<string,CoreDataLink>();
      if(link.path.length!==2 || group.has(link.path[1]!)) invalid(link.binding);
      group.set(link.path[1]!,link);
      inputs.set(id,group);
    }
    for(const node of animation.nodes) {
      const id=node.id, group=inputs.get(id);
      const expr=node.extensions?.powerCurveV1 as Expression|undefined;
      if(expr===undefined && !group) continue;
      if(!group || !expr || typeof expr!=='object' || Array.isArray(expr)) invalid(id);
      const range=expr.range;
      if(range!==undefined) {
        if(!Array.isArray(range) || range.length!==4 || !range.every(Number.isFinite) ||
           range[0]>=range[1] || expr.duration!==undefined || expr.resize) invalid(id);
      } else if(numeric(expr.duration,id)<0) invalid(id);
      if(expr.parameter===undefined && numeric(expr.power,id)<=0) invalid(id);
      const position=node.transform?.position??[0,0];
      if(expr.resize===true) {
        if(!node.extensions?.flowBoxV1 || group.size!==2 || expr.parameter!==undefined) invalid(id);
        for(const axis of ['width','height']) {
          const source=group.get(axis);
          if(!source) invalid(id);
          this.tracks.push({source,expression:expr,position,channel:channel(id,'layout.'+axis,source.binding)});
        }
      } else {
        const source=group.get('value'), parameter=group.get('power');
        if(!source || source.binding!==expr.binding || !expr.component || typeof expr.component!=='string' ||
          (expr.axis!==0 && expr.axis!==1) || group.size!==(parameter?2:1) ||
          expr.parameter!==parameter?.binding || (parameter && (parameter.data!==source.data || expr.power!==undefined))) invalid(id);
        this.tracks.push({source,expression:expr,position,channel:channel(id,'transform.position',source.binding)});
      }
    }
  }

  prepare(owners:ReadonlyMap<string,ProductionDataOwner>,delta:number) {
    if(!this.tracks.length) return;
    const previous=this.samples, next:Sample[]=[];
    const entries:{channel:RuntimeChannel;value:RuntimeValue}[]=[];
    let moving=false;
    for(const [i,{source,expression:e,position,channel}] of this.tracks.entries()) {
      const owner=owners.get(source.data)!;
      const selected=e.component && owner.componentInstance(e.component);
      const context=selected?[selected]:[];
      const instance=owner.bindingInstance(source.binding,context);
      const target=numeric(owner.readBindingPrepared(source.binding,context),source.binding);
      const old=previous[i];
      let sample:Sample;
      if(!old || old.instance!==instance || (e.component && owner.reboundInFrame(e.component))) {
        if(e.parameter && owner.bindingInstance(e.parameter,context)!==instance) invalid(e.parameter);
        const power=e.parameter ? numeric(owner.readBindingPrepared(e.parameter,context),e.parameter) : e.power!;
        if(power<=0) invalid(source.binding);
        sample={instance,power,timed:0,start:target,target,current:target,elapsed:0,pending:false};
      } else sample={...old};
      if(e.range) {
        const [lo,hi,from,to]=e.range as readonly [number,number,number,number];
        const t=(target-lo)/(hi-lo);
        sample.current=from+(to-from)*(t>0 && t<1 ? t**sample.power : t);
      } else if(sample.target!==target) {
        // New targets present the previous pose once. Layout first commits
        // the size request, then starts the inherited transition next frame.
        sample.start=sample.current;
        sample.target=target;
        sample.elapsed=0;
        sample.pending=!!e.resize;
        if(!e.duration || (!e.resize && sample.timed<2)) sample.current=target;
      } else if(sample.pending) sample.pending=false;
      else if(sample.current!==target) {
        sample.elapsed=Math.min(e.duration!,sample.elapsed+delta);
        sample.current=sample.elapsed>=e.duration! ? target :
          sample.start+(target-sample.start)*(sample.elapsed/e.duration!)**sample.power;
      }
      if(delta>0) sample.timed=Math.min(2,sample.timed+1);
      moving ||= !e.range && sample.current!==target;
      next.push(sample);
      const result=numeric(sample.current,source.binding);
      if(e.resize && target<0) invalid(source.binding);
      entries.push({channel,value:e.resize ? result : e.axis===0 ? [result,position[1]!] : [position[0]!,result]});
    }
    return {entries,moving,commit:()=>{this.samples=next;},rollback:()=>{this.samples=previous;}};
  }
}
