import type { HyaCompositionDocument } from '@haiyue/animation-spec/hya-production';
import type { HyaResourcePort } from '@haiyue/extensions/hya-player';

export interface HyaDelivery {
  readonly gpuCanvas?:{readonly kind:'grid'|'sample'; readonly shader:Uint8Array; readonly image?:Uint8Array};
  readonly composition: HyaCompositionDocument;
  readonly core: {
    readonly canvas: { readonly width: number; readonly height: number };
    readonly resources: readonly {readonly id:string; readonly type:string; readonly uri:string; readonly mimeType?:string; readonly integrity?:string}[];
  };
  readonly resources: {
    readonly port: HyaResourcePort;
    readonly dataPort: {acquire(kind:'image'|'font'|'blob'|'artboard', id:string, signal:AbortSignal):Promise<{value:Uint8Array|HyaDelivery;release():void}>};
    readonly cacheEntries: number;
    readonly stats: { readonly leases: number; readonly reads: number; readonly requests: readonly string[] };
  };
  readonly diagnostics: readonly { severity: 'warning' | 'error'; code: string; path: string; message: string }[];
  readonly dataOptions: {
    readonly resourceCatalogue: readonly {readonly kind:'image'|'font'|'blob'|'artboard'; readonly id:string; readonly integrity:string}[];
    readonly resources:HyaResourcePort;
  };
  readManifest(id:string,signal:AbortSignal):Promise<{names:Map<number,string>;paths:Map<number,number[]>;watermark?:{enabled:boolean;artboard:number}}>;
  createShaderModule(id:string,device:GPUDevice,signal:AbortSignal):Promise<{module:GPUShaderModule;entries:{stage:'vertex'|'fragment'|'compute';logical:string;physical:string}[];pairs:{textureGroup:number;textureBinding:number;samplerGroup:number;samplerBinding:number}[]}>;
  readonly manifest: {
    readonly input: { rivSha256: string; neutralIrSha256: string };
    readonly assets: readonly { id: string; path: string; sha256: string; byteLength: number; mimeType: string; licenseId: string }[];
  };
}
export function openHyaDelivery(bytes: Uint8Array,options?:{artboards?:ReadonlyMap<string,{bytes:Uint8Array;sha256:string}>}): Promise<HyaDelivery>;
export function openLiveDelivery(runtime:unknown,canvas:HTMLCanvasElement,bytes:Uint8Array):Promise<import('./live-script.mjs').LiveScriptSession>;
/** Omit sourceSelection for a verified archive. Pass {} to select the first artboard and machine in raw Rive bytes. */
export function openLiveTexture(runtime:unknown,device:GPUDevice,bytes:Uint8Array,width:number,height:number,
  sourceSelection?:{artboard?:string;stateMachine?:string}):
  Promise<import('./live-script.mjs').LiveScriptSession & {readonly texture:GPUTexture}>;
