import type {ParsedAnimation} from '@haiyue/animation-spec';
import type {ProductionCompositionCore} from './CoreCompositionVisual.js';
import type {ProductionDataCommand, ProductionDataOwner} from './DataOwner.js';
import {ProductionFrameError} from './FrameTransaction.js';

interface Output {axis:number; instance:string; path:string[]; immediate?:boolean}
interface Geometry {size:[number,number]; origin:[number,number]; outputs:Output[]}
function invalid(id:string):never {throw new ProductionFrameError('E_HYA_RUNTIME_BINDING',id,'invalid geometry output');}
function pair(value:unknown):value is [number,number] {
  return Array.isArray(value) && value.length===2 && value.every(Number.isFinite);
}

/** Text sinks consume the solved layout immediately. Feedback stays behind the frame barrier. */
export class CoreGeometryOutputs {
  private readonly nodes:{id:string;descriptor:Geometry}[]=[];
  private previous=new Map<Output,number>();
  private pending:ProductionDataCommand[]=[];
  constructor(animation:ParsedAnimation) {
    for (const node of animation.nodes) {
      const g=node.extensions?.geometryOutputsV1 as Geometry|undefined;
      if (g===undefined) continue;
      if (!g || !pair(g.size) || g.size.some(n=>n<0) || !pair(g.origin) ||
          !Array.isArray(g.outputs) || !g.outputs.length || g.outputs.length>16 ||
          g.outputs.some(o=>!o || !Number.isInteger(o.axis) || o.axis<0 || o.axis>3 ||
            (o.immediate!==undefined && typeof o.immediate!=='boolean') || typeof o.instance!=='string' || !o.instance || !Array.isArray(o.path) || !o.path.length ||
            !o.path.every(p=>typeof p==='string' && p.length))) invalid(node.id);
      this.nodes.push({id:node.id,descriptor:g});
    }
  }
  // A pending font can retry the same uncommitted frame. Reapplying the pre-layout
  // strings on every retry would evict the very glyphs we are waiting for.
  private measured:{key:string;sample:ReturnType<CoreGeometryOutputs['sample']>}|undefined;
  measure(core:ProductionCompositionCore,time:number,channels:Parameters<ProductionCompositionCore['prepare']>[1],absent:ReadonlySet<string>){
    const key=JSON.stringify([time,channels,[...absent]]);
    if(this.measured?.key===key)return this.measured.sample;
    core.measureGeometry!(time,channels);
    const sample=this.sample(core,absent);
    this.measured={key,sample};
    return sample;
  }
  get immediate(){return this.nodes.some(n=>n.descriptor.outputs.some(o=>o.immediate));}
  get active() {return this.nodes.length>0;}
  flush(data:ProductionDataOwner) {
    const writes=this.pending.filter(c=>c.op==='set' && data.readDuringFrame(c.instance,c.path)!==c.value);
    if (writes.length) data.prepareCommands(writes).commit();
  }
  sample(core:ProductionCompositionCore,absent:ReadonlySet<string>) {
    const previous=this.previous, pending=this.pending;
    const immediate:{instance:string;path:string[];value:number}[]=[];
    const next=new Map<Output,number>(), writes:ProductionDataCommand[]=[];
    for (const {id,descriptor} of this.nodes) {
      const pose=core.hitPose?.(id,absent);
      if (!pose) invalid(id);
      if (!pose.visible) continue;
      const [w,h]=core.layoutSize?.(id) ?? descriptor.size;
      const [a,b,c,d,x,y]=pose.matrix;
      const dx=w*descriptor.origin[0], dy=h*descriptor.origin[1];
      const values=[x+a*dx+c*dy,y+b*dx+d*dy,w,h];
      for (const output of descriptor.outputs) {
        const value=Math.fround(values[output.axis]!);
        if (!Number.isFinite(value)) invalid(id);
        next.set(output,value);
        if (output.immediate) immediate.push({instance:output.instance,path:output.path,value});
        else if (previous.get(output)!==value)
          writes.push({op:'set',instance:output.instance,path:output.path,value});
      }
    }
    return {immediate,commit:()=>{this.measured=undefined;this.previous=next;this.pending=writes;},
      rollback:()=>{this.previous=previous;this.pending=pending;}};
  }
}
