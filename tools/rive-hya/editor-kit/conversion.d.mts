export const importLimits: Readonly<{rivBytes:number; oneAssetBytes:number; totalResolvedAssetBytes:number}>;
export interface RiveSelection { artboard?: string; artboardOccurrence?: number; animation?: string; stateMachine?: string }
export interface RiveCatalog { boards: {name:string; animations:string[]; stateMachines:string[]}[]; resources:{id:number; name:string; embedded:boolean}[]; sha256:string }
export interface LocalAttachment { id:number; bytes:Uint8Array; mimeType:string; licenseId:string }
export function inspectRive(bytes:Uint8Array):Promise<RiveCatalog>;
export interface ScriptDelivery {
  version:1; scope:'source-file'; coverage:'none'|'metadata'|'native'|'unmapped'|'partial';
  lowered:number; unresolved:number; partial:number; liveSourceIncluded:boolean; externalRuntime:string|null;
  fixedSequenceOnly:false; fidelity:'unverified';
  records:{id:string;type:string;status:'asset'|'lowered'|'unresolved';reason?:string}[];
}
export function convertRive(bytes:Uint8Array,selection:RiveSelection,attachments?:LocalAttachment[],options?:{
  sdkTarget?:'0.3.0'|'candidate'; includeLiveSource?:boolean; listCapacity?:number;
  scriptPolicy?:'report'|'native-only'; onScriptDelivery?:(report:ScriptDelivery)=>void;
}):Promise<Uint8Array>;
