import {AnimationFormatError} from './errors.js';
import type {AnimationParseOptions} from './types.js';
import {decodeAnimationBinary} from './binary.js';
import {HyaBlobPool,mapHyaBlobReferences,readHyaResourceEnvelope,writeHyaResourceEnvelope} from './binary-resources.js';
const MAGIC=0x50415948; // HYAP, with an explicit independent major version.
export interface HyaResourcePackEntry {readonly id:string;readonly data:ArrayBuffer;}
export interface HyaResourcePack {readonly entries:readonly string[];readonly blobCount:number;readonly embeddedBytes:number;read(id:string):ArrayBuffer;}
function fail(message:string):never{throw new AnimationFormatError('E_ANIMATION_INVALID_BINARY',message,'$pack');}
function validId(id:unknown):id is string{return typeof id==='string'&&id.length>0&&id.length<=512&&/^[A-Za-z0-9_.\/-]+$/.test(id)&&!id.startsWith('/')&&!id.split('/').some(s=>!s||s==='.'||s==='..');}
/** Self-contained library. Logical IDs are independent of content-addressed physical byte blobs. */
export function encodeHyaResourcePack(entries:readonly HyaResourcePackEntry[],options:AnimationParseOptions={}):ArrayBuffer{
 if(entries.length>(options.maxResources??10000))fail('Too many pack entries');const pool=new HyaBlobPool(options.maxInputBytes??64*1024*1024),rows:unknown[]=[],floats:Float32Array[]=[],ids=new Set<string>();let count=0;
 for(const entry of entries){if(!validId(entry.id)||ids.has(entry.id))fail('Invalid or duplicate logical pack ID');ids.add(entry.id);decodeAnimationBinary(entry.data,options);const source=readHyaResourceEnvelope(entry.data,options),metadata=mapHyaBlobReferences(source.metadata,i=>pool.add(source.blobs[i]!));rows.push([entry.id,metadata,[count,source.floats.length]]);floats.push(source.floats);count+=source.floats.length;if(count*4>(options.maxInputBytes??64*1024*1024))fail('Pack float pool exceeds budget');}
 const all=new Float32Array(count);let offset=0;for(const values of floats){all.set(values,offset);offset+=values.length;}return writeHyaResourceEnvelope(rows,all,pool.blobs,options,MAGIC,1);
}
export function isHyaResourcePack(buffer:ArrayBuffer):boolean{return buffer.byteLength>=4&&new DataView(buffer).getUint32(0,true)===MAGIC;}
/** Retains one bounded immutable snapshot; reading an entry reconstructs a standalone v3 HYA. */
export function decodeHyaResourcePack(input:ArrayBuffer,options:AnimationParseOptions={}):HyaResourcePack{
 if(input.byteLength>(options.maxInputBytes??64*1024*1024))fail('Pack exceeds byte budget');const envelope=readHyaResourceEnvelope(input.slice(0),options,MAGIC,1),rows=envelope.metadata;if(!Array.isArray(rows)||rows.length>(options.maxResources??10000))fail('Invalid pack directory');const index=new Map<string,{metadata:unknown;offset:number;length:number}>();let cursor=0;
 for(const row of rows as unknown[]){if(!Array.isArray(row)||row.length!==3||!validId(row[0])||index.has(row[0])||!Array.isArray(row[2])||row[2].length!==2||!row[2].every(n=>Number.isSafeInteger(n)&&n>=0))fail('Invalid pack entry');const [offset,length]=row[2] as [number,number];if(offset!==cursor||length>envelope.floats.length-offset)fail('Invalid pack float range');index.set(row[0] as string,{metadata:row[1],offset,length});cursor+=length;}
 if(cursor!==envelope.floats.length)fail('Unreferenced pack floats');
 return Object.freeze({entries:Object.freeze([...index.keys()]),blobCount:envelope.blobs.length,embeddedBytes:envelope.blobs.reduce((n,b)=>n+b.length,0),read(id:string){const entry=index.get(id);if(!entry)fail('Unknown pack entry');const pool=new HyaBlobPool(options.maxInputBytes??64*1024*1024),metadata=mapHyaBlobReferences(entry!.metadata,i=>pool.add(envelope.blobs[i]!)),bytes=writeHyaResourceEnvelope(metadata,envelope.floats.subarray(entry!.offset,entry!.offset+entry!.length),pool.blobs,options);decodeAnimationBinary(bytes,options);return bytes;}});
}
