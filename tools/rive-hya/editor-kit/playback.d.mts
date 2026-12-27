export function playHyaDelivery(canvas:HTMLCanvasElement,bytes:Uint8Array,signal:AbortSignal,onError?:(message:string)=>void,liveRuntime?:unknown):Promise<()=>void>;
import type {HyaDelivery} from './delivery.mjs';
import type {HyaPlayer,HyaPlayerOptions} from '@haiyue/extensions/hya-player';
import type {Scene} from '@haiyue/engine/scene';

export function createArtboardSlot(delivery:HyaDelivery,options:HyaPlayerOptions): {
  readonly player:HyaPlayer|undefined;
  readonly id:string|undefined;
  replace(id:string,mode?:'compatible'|'stateful'|'fresh'):Promise<HyaPlayer>;
  /** Resolve a committed root artboard property. An empty key releases the mounted player. */
  sync(host:HyaPlayer,property:string):Promise<HyaPlayer|undefined>;
  setRate(rate:number):void;
  dispose():void;
};
export interface ShaderSchedule {record(pass:GPURenderPassEncoder):void}
export function createShaderSchedule(delivery:HyaDelivery,device:GPUDevice,draws:readonly {
  readonly asset:string;
  readonly vertex?:string;
  readonly fragment?:string;
  readonly vertexCount:number;
  readonly firstVertex?:number;
  readonly vertexBuffers?:readonly {readonly buffer:GPUBuffer; readonly layout:GPUVertexBufferLayout}[];
  readonly bindings?:readonly {readonly group:number; readonly binding:number; readonly resource:GPUBindingResource}[];
}[],target:{readonly format:GPUTextureFormat; readonly sampleCount?:number},signal:AbortSignal):Promise<ShaderSchedule>;
export function attachShaderSchedule(scene:Scene,schedule:ShaderSchedule,order:number,signal:AbortSignal):()=>void;
export function createGpuCanvas(delivery:HyaDelivery,device:GPUDevice,signal:AbortSignal):Promise<{
  readonly texture:GPUTexture;
  advance(deltaSeconds:number):void;
  dispose():void;
}>;
