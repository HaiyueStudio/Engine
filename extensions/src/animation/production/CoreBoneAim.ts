import type {Animation2DRuntimeNode} from '../Animation2DRuntime.js';
import {ProductionFrameError} from './FrameTransaction.js';

interface Aim {
  target: string;
  child?: string;
  chain?: {id:string;length:number}[];
  lengths?: [number,number];
  invert?: boolean;
  strength: number;
}

function mixed(base:number, goal:number, strength:number):number {
  if (strength===1) return goal;
  const angle=base%(2*Math.PI);
  let delta=goal%(2*Math.PI)-angle;
  if (delta>Math.PI) delta-=2*Math.PI;
  else if (delta< -Math.PI) delta+=2*Math.PI;
  return angle+strength*delta;
}

export function prepareCoreBoneAim(root:Animation2DRuntimeNode, nodes:ReadonlyMap<string,Animation2DRuntimeNode>):()=>void {
  const group=root.source.extensions?.boneAimProgramV1 as (Aim & {root:string})[] | undefined;
  const aims=group??[{...root.source.extensions?.boneAimV1 as Aim,root:root.source.id}];
  const rest=new Map<Animation2DRuntimeNode,number>();
  const solves=aims.map(aim=>{
    const owner=nodes.get(aim.root);
    if(!owner)throw new ProductionFrameError('E_HYA_RUNTIME_BINDING',root.source.id,'missing IK root');
    return prepareAim(owner,aim,nodes,rest);
  });
  return ()=>{
    for(const [node,angle] of rest)node.transform.rotation=angle;
    for(const solve of solves)solve();
  };
}

function prepareAim(root:Animation2DRuntimeNode, aim:Aim, nodes:ReadonlyMap<string,Animation2DRuntimeNode>,
                    rest:Map<Animation2DRuntimeNode,number>):()=>void {
  const target=nodes.get(aim.target);
  const child=aim?.child===undefined ? undefined : nodes.get(aim.child);
  if (!aim || !target || target===root ||
      !Number.isFinite(aim.strength) || aim.strength<0 || aim.strength>1 ||
      (aim.child!==undefined && (!child || child.source.parent!==root.source.id ||
        !Array.isArray(aim.lengths) || aim.lengths.length!==2 || !aim.lengths.every(n=>Number.isFinite(n)&&n>0))))
    throw new ProductionFrameError('E_HYA_RUNTIME_BINDING',root.source.id,'invalid bone aim chain');
  rest.set(root,-(root.source.transform?.rotation??0));
  if(child)rest.set(child,-(child.source.transform?.rotation??0));
  const long=aim.chain && prepareLongChain(root,aim,nodes,rest);
  const ancestors:Animation2DRuntimeNode[]=[];
  let parent=root.source.parent;
  while(parent!==target.source.parent){
    const node=parent && nodes.get(parent);
    if(!node||ancestors.includes(node))throw new ProductionFrameError('E_HYA_RUNTIME_BINDING',root.source.id,'invalid IK target space');
    ancestors.push(node);parent=node.source.parent;
  }
  const acos=(value:number)=>Math.acos(Math.min(1,Math.max(-1,value)));
  return ()=>{
    let x=target.transform.x,y=target.transform.y;
    for(let i=ancestors.length-1;i>=0;i--){
      const m=ancestors[i]!.transform.localMatrix;
      const dx=x-m[12]!,dy=y-m[13]!,det=m[0]!*m[5]!-m[1]!*m[4]!;
      if(Math.abs(det)<1e-12)return;
      x=(dx*m[5]!-dy*m[4]!)/det;y=(dy*m[0]!-dx*m[1]!)/det;
    }
    const dx=x-root.transform.x,dy=root.transform.y-y;
    if(long){long(dx,dy);return;}
    // Each constraint mixes its solution with its authored local FK angle.
    // Ancestor matrices already contain the preceding constraint's world pose.
    const base=root.source.transform?.rotation??0,elbowBase=child?.source.transform?.rotation??0;
    let angle=Math.atan2(dy,dx);
    if (child && aim.lengths) {
      const [upper,lower]=aim.lengths, distance=Math.hypot(dx,dy), sign=aim.invert?-1:1;
      // At coincident origins the native clamped cosine chooses +1 for a NaN.
      const shoulderCos=distance ? (upper*upper+distance*distance-lower*lower)/(2*upper*distance) : upper>=lower?1:-1;
      angle+=sign*acos(shoulderCos);
      const elbow=sign*(acos((upper*upper+lower*lower-distance*distance)/(2*upper*lower))-Math.PI);
      child.transform.rotation=-mixed(elbowBase,elbow,aim.strength);
    }
    root.transform.rotation=-mixed(base,angle,aim.strength);
  };
}

/** Successive two-link solves against the same tip. Positions are in the root
 * parent's Y-down space. Keep the cached parent transforms between pairs: a
 * distal link is recomposed only when the native solver visits it. */
function prepareLongChain(root:Animation2DRuntimeNode, aim:Aim,nodes:ReadonlyMap<string,Animation2DRuntimeNode>,
                          rest:Map<Animation2DRuntimeNode,number>) {
  const entries=aim.chain!;
  if(!Array.isArray(entries)||entries.length<3||entries[0]?.id!==root.source.id||aim.child!==undefined)
    throw new ProductionFrameError('E_HYA_RUNTIME_BINDING',root.source.id,'invalid multi-bone IK');
  const seen=new Set<string>();
  const links=entries.map(({id,length},i)=>{
    const node=nodes.get(id);
    if(!node||seen.has(id)||!Number.isFinite(length)||length<=0||i>0&&node.source.parent!==entries[i-1]!.id)
      throw new ProductionFrameError('E_HYA_RUNTIME_BINDING',root.source.id,'invalid multi-bone IK link');
    seen.add(id);
    const base=node.source.transform?.rotation??0;
    rest.set(node,-base);
    return {node,length,base,angle:base,world:new Float32Array(6),inverse:new Float32Array([1,0,0,1,0,0]),
      tx:0,ty:0,scaleX:1,scaleY:1,skew:0};
  });
  const tip=links.length-1, sign=aim.invert?-1:1;
  // Wasm evaluates the affine transforms and law of cosines in single precision.
  const f=Math.fround;
  const dot=(a:number,b:number,c:number,d:number)=>f(f(a*b)+f(c*d));
  const norm=(x:number,y:number)=>f(Math.sqrt(dot(x,x,y,y)));
  // Wasm atan2f rounds the ratio before atan and restores the quadrant in
  // float32. A one-ULP difference here can move the tip of an extended chain.
  const pi=f(Math.PI), piTail=f(Math.PI-pi);
  function angle(y:number,x:number){
    if(!x || !y)return f(Math.atan2(y,x));
    const a=f(Math.atan(Math.abs(f(y/x))));
    if(x>0)return y<0?-a:a;
    return y<0?f(f(a-piTail)-pi):f(pi-f(a-piTail));
  }
  const acos=(cos:number)=>f(Math.acos(Number.isNaN(cos)?1:Math.max(-1,Math.min(1,cos))));
  const translated=(m:Float32Array,row:number,x:number,y:number)=>f(dot(m[row]!,x,m[row+2]!,y)+m[row+4]!);
  function compose(i:number){
    const link=links[i]!, parent=links[i-1]?.world, world=link.world;
    const c=f(Math.cos(link.angle)),s=f(Math.sin(link.angle));
    const a=f(c*link.scaleX), b=f(s*link.scaleX);
    const u=f(f(a*link.skew)-f(s*link.scaleY)), v=f(f(b*link.skew)+f(c*link.scaleY));
    if(!parent){
      world.set([a,b,u,v,link.tx,link.ty]);return;
    }
    world[0]=dot(parent[0]!,a,parent[2]!,b);world[1]=dot(parent[1]!,a,parent[3]!,b);
    world[2]=dot(parent[0]!,u,parent[2]!,v);world[3]=dot(parent[1]!,u,parent[3]!,v);
    world[4]=translated(parent,0,link.tx,link.ty);world[5]=translated(parent,1,link.tx,link.ty);
  }
  function cacheParentInverse(i:number){
    const m=links[i-1]?.world, inv=links[i]!.inverse;
    if(!m)return;
    const det=f(1/dot(m[0]!,m[3]!,-m[1]!,m[2]!));
    inv[0]=f(m[3]!*det);inv[1]=f(-m[1]!*det);inv[2]=f(-m[2]!*det);inv[3]=f(m[0]!*det);
    inv[4]=f(dot(m[2]!,m[5]!,-m[3]!,m[4]!)*det);
    inv[5]=f(dot(m[1]!,m[4]!,-m[0]!,m[5]!)*det);
  }
  return (dx:number,dy:number)=>{
    const x=f(root.transform.x+dx),y=f(dy-root.transform.y);
    for(let i=0;i<links.length;i++){
      const link=links[i]!;
      link.angle=link.base;link.tx=i?links[i-1]!.length:root.transform.x;link.ty=i?0:-root.transform.y;
      link.scaleX=1;link.scaleY=1;link.skew=0;compose(i);cacheParentInverse(i);
    }
    // Recover the local FK components from the same composed transforms as the
    // reference. Even rigid bones can lose a few ULPs in the inverse product.
    for(const link of links){
      const m=link.world, inv=link.inverse;
      const a=dot(inv[0]!,m[0]!,inv[2]!,m[1]!),b=dot(inv[1]!,m[0]!,inv[3]!,m[1]!);
      const c=dot(inv[0]!,m[2]!,inv[2]!,m[3]!),d=dot(inv[1]!,m[2]!,inv[3]!,m[3]!);
      link.tx=translated(inv,0,m[4]!,m[5]!);link.ty=translated(inv,1,m[4]!,m[5]!);
      link.scaleX=norm(a,b);link.scaleY=f(dot(a,d,-c,b)/link.scaleX);
      link.skew=angle(dot(a,c,b,d),dot(a,a,b,b));
    }
    for(let i=0;i<links.length;i++){cacheParentInverse(i);compose(i);}
    for(let i=0;i<tip;i++){
      const shoulder=links[i]!,elbow=links[i+1]!,end=links[tip]!,inv=shoulder.inverse;
      const endX=translated(end.world,0,end.length,0),endY=translated(end.world,1,end.length,0);
      const sx=translated(inv,0,shoulder.world[4]!,shoulder.world[5]!);
      const sy=translated(inv,1,shoulder.world[4]!,shoulder.world[5]!);
      const ex=translated(inv,0,elbow.world[4]!,elbow.world[5]!);
      const ey=translated(inv,1,elbow.world[4]!,elbow.world[5]!);
      const tx=f(translated(inv,0,x,y)-sx),ty=f(translated(inv,1,x,y)-sy);
      const a=norm(f(translated(inv,0,endX,endY)-ex),f(translated(inv,1,endX,endY)-ey));
      const b=norm(f(ex-sx),f(ey-sy)),c=norm(tx,ty);
      const aa=f(a*a),bb=f(b*b),cc=f(c*c);
      const A=acos(f(f(f(bb-aa)+cc)/f(2*b*c)));
      const C=acos(f(f(f(aa+bb)-cc)/f(2*a*b)));
      let correction=0;
      if(i+1<tip){
        const next=links[i+2]!.inverse,vx=f(endX-elbow.world[4]!),vy=f(endY-elbow.world[5]!);
        correction=-angle(dot(next[1]!,vx,next[3]!,vy),dot(next[0]!,vx,next[2]!,vy));
      }
      shoulder.angle=f(angle(ty,tx)+sign*A);
      elbow.angle=f(sign*f(C-f(Math.PI))+correction);
      compose(i);compose(i+1);
      if(i+1<tip)compose(tip);
      // Only these two parents changed. The terminal inverse stays at its FK value.
      if(i+1<tip)cacheParentInverse(i+1);
      if(i+2<tip)cacheParentInverse(i+2);
    }
    for(const link of links)link.node.transform.rotation=-mixed(link.base,link.angle,aim.strength);
  };
}
