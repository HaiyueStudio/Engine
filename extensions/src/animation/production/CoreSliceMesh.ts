import type {Animation2DRuntimeNode} from '../Animation2DRuntime.js';
import {ProductionFrameError} from './FrameTransaction.js';

interface Slice {
  size: [number,number];
  origin: [number,number];
  cuts: [0|1,number,boolean,string?][];
  modes: [number,number][];
}
type Span = {start:number; end:number; u:number; v:number; tile:number};

export function prepareSlicePose(node:Animation2DRuntimeNode,nodes:ReadonlyMap<string,Animation2DRuntimeNode>,raw:unknown):()=>void {
  const fail=():never=>{throw new ProductionFrameError('E_HYA_RUNTIME_BINDING',node.source.id,'invalid image slice or tile budget');};
  const spec=raw as Slice;
  if(!Array.isArray(spec?.size)||spec.size.length!==2||!spec.size.every(v=>Number.isFinite(v)&&v>0)||
     !Array.isArray(spec.origin)||spec.origin.length!==2||!spec.origin.every(Number.isFinite)||
     !Array.isArray(spec.cuts)||spec.cuts.length>512||!Array.isArray(spec.modes)||spec.modes.length>66049)fail();
  const modes=new Map<number,number>();
  for(const pair of spec.modes){
    if(!Array.isArray(pair)||pair.length!==2||!Number.isSafeInteger(pair[0])||pair[0]<0||![0,1,2].includes(pair[1]))fail();
    modes.set(pair[0],pair[1]);
  }
  const cuts=spec.cuts.map(c=>{
    if(!Array.isArray(c)||(c.length!==3&&c.length!==4)||![0,1].includes(c[0])||!Number.isFinite(c[1])||typeof c[2]!=='boolean')fail();
    const driver=c[3]===undefined?undefined:nodes.get(c[3])??fail();
    return {axis:c[0],offset:c[1],factor:c[2]?spec.size[c[0]]:1,driver};
  });
  function axis(a:0|1,scale:number,offsets:number[]):Span[]{
    if(!scale)return [];
    const size=spec.size[a], origin=spec.origin[a]*size;
    const stops=[0,size];
    cuts.forEach((cut,i)=>{if(cut.axis===a)stops.push(Math.max(0,Math.min(size,offsets[i]!*cut.factor)));});
    if(stops.length>258)fail();
    stops.sort((x,y)=>x-y);
    let fixed=0;
    for(let i=1;i<stops.length;i+=2)fixed+=stops[i]!-stops[i-1]!;
    const stretch=size===fixed?0:(size*scale-fixed)/(size-fixed);
    let at=0;
    const local=(v:number)=>Math.max(0,Math.min(size,v/scale))-origin;
    return stops.slice(1).map((right,i)=>{
      const left=stops[i]!,start=local(at);
      at+=(right-left)*(stops.length===2?scale:i%2?stretch:1);
      return {start,end:local(at),u:left/size,v:right/size,tile:(right-left)/scale};
    });
  }
  function* spans(s:Span,repeat:boolean){
    const step=repeat?s.tile:s.end-s.start;
    if(step<=0)return;
    const count=Math.ceil((s.end-s.start)/step);
    if(count>16384)fail();
    if(repeat && step<1)return;
    for(let i=0;i<count;i++){
      const a=s.start+step*i,b=Math.min(s.end,a+step);
      if(b>a)yield [a,b,s.u,s.u+(s.v-s.u)*((b-a)/step)] as const;
    }
  }
  let previous:number[]|undefined;
  return ()=>{
    const m=node.transform.localMatrix;
    const sx=Math.hypot(m[0]!,m[1]!),sy=Math.hypot(m[4]!,m[5]!);
    const offsets=cuts.map(c=>c.driver?.transform.x??c.offset), signature=[sx,sy,...offsets];
    if(previous && signature.every((v,i)=>v===previous![i]))return;
    if(!signature.every(Number.isFinite))fail();
    const xs=axis(0,sx,offsets),ys=axis(1,sy,offsets);
    const xy:number[]=[],uv:number[]=[],indices:number[]=[];
    for(const [j,y] of ys.entries())for(const [i,x] of xs.entries()){
      const mode=modes.get(j*xs.length+i)??0;
      if(mode===2||x.end<=x.start||y.end<=y.start)continue;
      for(const [t,b,v,w] of spans(y,mode===1))for(const [l,r,u,z] of spans(x,mode===1)){
        const n=xy.length/2;
        if(n+4>65536)fail();
        xy.push(l,-t,r,-t,r,-b,l,-b);uv.push(u,v,z,v,z,w,u,w);
        indices.push(n,n+1,n+2,n,n+2,n+3);
      }
    }
    if(!indices.length){xy.push(0,0,0,0,0,0);uv.push(...xy);indices.push(0,1,2);}
    const positions=Float32Array.from(xy),tex=Float32Array.from(uv),triangles=Uint16Array.from(indices);
    if(!positions.every(Number.isFinite)||!tex.every(Number.isFinite))fail();
    for(const {component} of node.visuals)component.replaceSlice(positions,triangles,tex);
    previous=signature;
  };
}
