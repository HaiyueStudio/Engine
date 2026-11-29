import {AnimationFormatError} from './errors';
import type {AnimationProceduralRasterComponent} from './types';

/** Source-neutral, closed WASM32 RGBA ABI. The module stores algorithms, not image frames. */
export function parseProceduralRaster(value:Readonly<Record<string,unknown>>,path:string):AnimationProceduralRasterComponent {
  function fail(message:string,suffix=''):never{throw new AnimationFormatError('E_ANIMATION_INVALID_FORMAT',message,path+suffix);}
  if(value.abi!=='wasm32-rgba-v1')fail('Unsupported procedural raster ABI.','.abi');
  const module=value.module;
  if(typeof module!=='string'||module.length<12||module.length>699052||module.length%4!==0||!/^AGFzbQEAAA[A-Za-z0-9+/]*={0,2}$/.test(module))fail('Expected a base64 WebAssembly v1 module within 512 KiB.','.module');
  const size=value.size;
  if(!Array.isArray(size)||size.length!==2||size.some(v=>!Number.isSafeInteger(v)||v<1||v>1024)||size[0]*size[1]>262144)fail('Raster size exceeds the 262144 pixel budget.','.size');
  const parameters=value.parameters;
  if(!Array.isArray(parameters)||parameters.length>128||parameters.some(v=>typeof v!=='number'||!Number.isFinite(v)))fail('Expected at most 128 finite Float64 parameters.','.parameters');
  const frameRate=value.frameRate;
  if(typeof frameRate!=='number'||!Number.isFinite(frameRate)||frameRate<1||frameRate>60)fail('Procedural frameRate must be within 1–60.','.frameRate');
  const position=value.position??[0,0];
  if(!Array.isArray(position)||position.length!==2||position.some(v=>typeof v!=='number'||!Number.isFinite(v)))fail('Expected finite raster position.','.position');
  return Object.freeze({type:'org.haiyue.procedural-raster@1',abi:'wasm32-rgba-v1',module:module as string,size:Object.freeze([size[0],size[1]]) as readonly [number,number],position:Object.freeze([position[0],position[1]]) as readonly [number,number],parameters:Object.freeze([...parameters]),frameRate:frameRate as number});
}
