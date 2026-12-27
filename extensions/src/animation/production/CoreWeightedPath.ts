import type {Animation2DRuntimeNode} from '../Animation2DRuntime.js';
import {ProductionFrameError} from './FrameTransaction.js';

type Influence = [number,number,number,number];
interface Skin {localSpace?:boolean;bones:string[];vertices:Influence[][];deltas?:number[][]}
export interface MeshPose {positions:number[];positionNodes?:[number,string,string?][];skin?:Skin}
export function prepareMeshPose(owner:Animation2DRuntimeNode,nodes:ReadonlyMap<string,Animation2DRuntimeNode>,mesh:MeshPose):()=>Float32Array {
  const positions=Float32Array.from(mesh.positions);
  const driven=(mesh.positionNodes??[]).map(([index,id,yId])=>{
    const vertex=nodes.get(id);
    const vertical=yId===undefined?vertex:nodes.get(yId);
    if(!vertex||!vertical||!Number.isInteger(index)||index<0||2*index>=positions.length)
      throw new ProductionFrameError('E_HYA_RUNTIME_BINDING',owner.source.id,'invalid mesh position channel');
    return {offset:2*index,vertex,vertical};
  });
  const deform=mesh.skin && prepareCoreWeightedPath(owner,nodes,{positions:mesh.positions,skin:mesh.skin});
  return ()=>{
    for(const {offset,vertex,vertical} of driven){
      positions[offset]=vertex.transform.x;
      positions[offset+1]=-vertical.transform.y;
    }
    return deform?deform(driven.length?positions:undefined):positions;
  };
}

export function prepareCoreWeightedPath(node:Animation2DRuntimeNode,nodes:ReadonlyMap<string,Animation2DRuntimeNode>,mesh?:{positions:number[];skin:Skin}):(positions?:Float32Array)=>Float32Array {
  const bad=():never=>{throw new ProductionFrameError('E_HYA_RUNTIME_BINDING',node.source.id,'invalid weighted path');};
  const skin=mesh?.skin??node.source.extensions?.weightedPathV1 as Skin;
  if(!skin || !Array.isArray(skin.bones) || skin.bones.length>255 || !Array.isArray(skin.vertices) ||
     !skin.vertices.length || skin.vertices.length>65536 ||
     (mesh ? mesh.positions.length!==skin.vertices.length*2 : !node.source.components?.length || node.source.components.some(c=>c.type!=='org.haiyue.vector-shape@1' ||
       !(Array.isArray(c.values) || c.values instanceof Float32Array) || c.values.length!==skin.vertices.length*2))) bad();
  // Stop at the closest shared ancestor. Its transform (which may be singular)
  // cancels out, so only the mesh-side branch needs to be inverted.
  const parents:Animation2DRuntimeNode[]=skin.localSpace?[node]:[];
  const depth=new Map<string|undefined,number>();
  let parentId=node.source.parent;
  while(true){
    if(depth.has(parentId)||parentId===node.source.id)bad();
    depth.set(parentId,parents.length);
    const parent=parentId ? nodes.get(parentId) : undefined;
    if(!parent)break;
    parents.push(parent);
    parentId=parent.source.parent;
  }
  const bones=skin.bones.map(id=>{
    const chain:Animation2DRuntimeNode[]=[];
    const seen=new Set<Animation2DRuntimeNode>();
    let bone=nodes.get(id);
    while(bone && bone!==node && !seen.has(bone)){
      seen.add(bone);
      chain.push(bone);
      const count=depth.get(bone.source.parent);
      if(count!==undefined)return {chain,relative:parents.slice(0,count),matrix:new Float64Array(6)};
      bone=bone.source.parent ? nodes.get(bone.source.parent) : undefined;
    }
    return bad();
  });
  for(const row of skin.vertices) {
    if(!Array.isArray(row) || !row.length || row.length>4) bad();
    let total=0;
    for(const entry of row){
      if(!Array.isArray(entry)||entry.length!==4||!entry.every(Number.isFinite)) bad();
      const [index,,,weight]=entry;
      if(!Number.isInteger(index)||index<0||index>bones.length||!Number.isInteger(weight)||weight<=0) bad();
      total+=weight;
    }
    if(total!==255) bad();
  }
  const deltas=skin.deltas;
  if(deltas && (deltas.length!==bones.length+1 || deltas.some(m=>m.length!==4||!m.every(Number.isFinite))))bad();
  const output=new Float32Array(2*skin.vertices.length);
  return (positions)=>{
    // Compose from tendon to the path's parent, including animated parent bones.
    for(const {chain,relative,matrix} of bones){
      let a=1,b=0,c=0,d=1,tx=0,ty=0;
      for(const bone of chain){
        const m=bone.transform.localMatrix;
        const xx=m[0]!, xy=-m[1]!, yx=-m[4]!, yy=m[5]!;
        [a,b,c,d,tx,ty]=[xx*a+yx*b,xy*a+yy*b,xx*c+yx*d,xy*c+yy*d,
          xx*tx+yx*ty+m[12]!,xy*tx+yy*ty-m[13]!];
      }
      for(let j=relative.length-1;j>=0;j--){
        const m=relative[j]!.transform.localMatrix;
        const xx=m[0]!,xy=-m[1]!,yx=-m[4]!,yy=m[5]!;
        const det=xx*yy-xy*yx;
        if(!Number.isFinite(det)||Math.abs(det)<1e-12)bad();
        const x=tx-m[12]!,y=ty+m[13]!;
        [a,b,c,d,tx,ty]=[(yy*a-yx*b)/det,(xx*b-xy*a)/det,(yy*c-yx*d)/det,
          (xx*d-xy*c)/det,(yy*x-yx*y)/det,(xx*y-xy*x)/det];
      }
      matrix.set([a,b,c,d,tx,ty]);
    }
    let i=0;
    for(const row of skin.vertices){
      let px=0,py=0;
      const dx=positions?positions[i]!-mesh!.positions[i]!:0,dy=positions?positions[i+1]!-mesh!.positions[i+1]!:0;
      for(const [index,baseX,baseY,weight] of row){
        const d=deltas?.[index];
        const x=baseX+(d?d[0]!*dx+d[2]!*dy:0),y=baseY+(d?d[1]!*dx+d[3]!*dy:0);
        const m=bones[index-1]?.matrix;
        px+=(m ? m[0]!*x+m[2]!*y+m[4]! : x)*weight;
        py+=(m ? m[1]!*x+m[3]!*y+m[5]! : y)*weight;
      }
      output[i++]=px/255;output[i++]=py/255;
    }
    return output;
  };
}
