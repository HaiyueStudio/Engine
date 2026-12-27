import type {AnimationVectorShapeComponent} from '@haiyue/animation-spec';
import {ProductionFrameError} from './FrameTransaction.js';

type Input = {initial:number; binding?:string};
export interface GridDrawing {
  size:readonly [number,number];
  inputs:Record<'rows'|'columns'|'padding'|'spacing',Input>;
}
export type ReadGridNumber = (binding:string)=>unknown;
export function gridParameters(grid:GridDrawing, size:readonly [number,number], read?:ReadGridNumber) {
  const values = (['rows','columns','padding','spacing'] as const).map(name=>{
    const input=grid.inputs?.[name];
    const value=input?.binding===undefined ? input?.initial : read?.(input.binding);
    if (typeof value!=='number' || !Number.isFinite(value)) throw new ProductionFrameError('E_HYA_RUNTIME_BINDING',name,'expected a finite grid input');
    return value;
  });
  const rows=Math.max(1,Math.floor(values[0]!)),columns=Math.max(1,Math.floor(values[1]!));
  if (rows*columns>4096 || !Array.isArray(size) || size.length!==2 || !size.every(n=>Number.isFinite(n) && n>=0))
    throw new ProductionFrameError('E_HYA_RUNTIME_LIMIT','gridDrawingV1','invalid grid size or cell count');
  return {rows,columns,padding:values[2]!,spacing:values[3]!,width:size[0],height:size[1]};
}

export function gridPaths({width,height,rows,columns,padding,spacing}:ReturnType<typeof gridParameters>) {
  const cellWidth=(width-2*padding-(columns-1)*spacing)/columns;
  const cellHeight=(height-2*padding-(rows-1)*spacing)/rows;
  const paths:number[][]=[[],[],[]];
  for(let row=0;row<rows;row++) for(let col=0;col<columns;col++) {
    const x=padding+col*(cellWidth+spacing), y=padding+row*(cellHeight+spacing);
    const rect=[x,y,x+cellWidth,y,x+cellWidth,y+cellHeight,x,y+cellHeight];
    paths[(row+col)%2]!.push(...rect);
    paths[2]!.push(...rect);
  }
  return paths.map(values=>({commands:'MLLLZ'.repeat(values.length/8),values:new Float32Array(values)} satisfies Pick<AnimationVectorShapeComponent,'commands'|'values'>));
}
